import { createBattleKernel, KERNEL_SOURCE_HASH, BATTLE_RULESET_VERSION, BATTLE_MATH_VERSION,
  isCurrentKernelSnapshot } from '../shared/battleKernel.generated.js';
import { OnlineError } from './onlineTransport.js';

const PREFIX = 'tvz_online_battle_pending:';
const recoverableConflict = new Set(['REVISION_CONFLICT', 'BATTLE_CHECKPOINT_CONFLICT', 'STALE_BATTLE_CHECKPOINT',
  'BATTLE_OTHER_DEVICE', 'BATTLE_CONFLICT', 'BATTLE_CHECKPOINT_ALREADY_APPLIED', 'BATTLE_CLOSED', 'BATTLE_EXPIRED']);
const inputRejection = new Set(['INVALID_JSON', 'INVALID_FIELD', 'UNKNOWN_FIELD', 'BODY_TOO_COMPLEX', 'REVISION_REQUIRED',
  'IDEMPOTENCY_REQUIRED', 'INVALID_BATTLE_ID', 'INVALID_BATTLE_CHECKPOINT', 'INVALID_BATTLE_OPTIONS', 'INVALID_CHALLENGE']);
const abandonConflict = new Set(['REVISION_CONFLICT', 'BATTLE_CLOSED', 'BATTLE_CONFLICT', 'BATTLE_ACCOUNT_CONFLICT']);
const pendingActions = new Set(['start', 'checkpoint', 'resume', 'abandon', 'challenge-start', 'challenge-exit']);
const samePending = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const pendingBattleId = pending => pending?.body?.battleId || pending?.body?.checkpoint?.battleId;
const knownClosure = error => (error.status === 403 && error.code === 'BATTLE_CANARY_CLOSED') ||
  (error.status === 429 && ['BATTLE_BUDGET', 'PLAYER_REPLAY_BUDGET'].includes(error.code)) ||
  (error.status === 409 && (['BATTLE_RULESET_CHANGED', 'BATTLE_RELEASE_CHANGED', 'BATTLE_RELEASE_CLOSED'].includes(error.code)
    || recoverableConflict.has(error.code)));
const closedReceipt = (pending, data) => pending.action === 'checkpoint' ? data : { ...data, result: null };
const currentVersion = battle => battle?.kernelHash === KERNEL_SOURCE_HASH &&
  battle.rulesetVersion === BATTLE_RULESET_VERSION && battle.mathVersion === BATTLE_MATH_VERSION;
const versionError = () => new OnlineError('กติกาการต่อสู้เปลี่ยนแล้ว กรุณาถอนกำลังเพื่อเก็บผลที่เซิร์ฟเวอร์ยืนยันแล้ว', 'BATTLE_VERSION_MISMATCH', 409);
export { currentVersion as isCurrentBattleVersion, versionError as createBattleVersionError };
export function negotiatedCheckpointTicks(config = {}) {
  const maximum = config.battleVerification?.maxTicksPerCheckpoint;
  const desired = config.battleVerification?.checkpointTicks;
  // An older server advertises 120 (or no hint). Never send a new larger
  // payload to it; a malformed hint cannot remove the client hard bound.
  if (!Number.isSafeInteger(maximum) || maximum < 1) return 120;
  return Math.min(600, maximum, Number.isSafeInteger(desired) && desired >= 1 ? desired : 120);
}
/** Network/replay adapter without DOM or local-save access. All persisted
 * browser data are pending commands, never trusted state or rewards. */
export class OnlineBattleClient {
  constructor(transport, { onError = () => {}, onSnapshot = () => {} } = {}) {
    this.transport = transport; this.onError = onError; this.onSnapshot = onSnapshot;
    this.battle = null; this.kernel = null; this.commands = []; this.pending = null;
    this.blocked = false; this.inFlight = null; this.result = null;
    this.rankingsCache = new Map(); this.rankingsOwner = null; this.rankingsRevision = null;
  }
  get active() { return Boolean(this.kernel && this.battle?.status === 'active' && this.playerId === this.transport.session?.player?.id); }
  key() { this.transport.requireSession(); return PREFIX + this.transport.session.player.id; }
  requireOwner(playerId) {
    this.transport.requireSession();
    if (playerId !== this.transport.session.player.id)
      throw new OnlineError('บัญชีเปลี่ยนแล้ว กรุณาเปิดเกมใหม่', 'ACCOUNT_CHANGED', 409);
  }
  async readPending() {
    const raw = await this.transport.journal.getItem(this.key()); if (!raw) return null;
    let pending; try { pending = JSON.parse(raw); } catch { /* fail closed below */ }
    const valid = value => value && value.playerId === this.transport.session.player.id &&
      pendingActions.has(value.action) && typeof value.body?.idempotencyKey === 'string';
    const original = pending?.recoveryOf;
    if (!valid(pending) || (Object.hasOwn(pending, 'recoveryOf') &&
      (pending.action !== 'abandon' || !valid(original) || original.action === 'abandon' ||
        Object.hasOwn(original, 'recoveryOf') || typeof pending.body.battleId !== 'string' ||
        pending.body.idempotencyKey === original.body.idempotencyKey ||
        (pendingBattleId(original) && pendingBattleId(original) !== pending.body.battleId))))
      throw new OnlineError('รายการต่อสู้ที่รอยืนยันอ่านไม่ได้ กรุณาอย่าล้างข้อมูล', 'INVALID_PENDING_BATTLE');
    return pending;
  }
  async replacePending(previous, next) {
    this.requireOwner((next || previous).playerId);
    const current = await this.readPending();
    if (!samePending(current, previous))
      throw new OnlineError('รายการต่อสู้เปลี่ยนแล้ว กรุณากู้คืนรายการล่าสุด', 'PENDING_BATTLE_CHANGED', 409);
    this.requireOwner((next || previous).playerId);
    const key = PREFIX + (next || previous).playerId;
    if (next) await this.transport.journal.setItem(key, JSON.stringify(next));
    else await this.transport.journal.removeItem(key);
  }
  async send(pending, { preserve = false } = {}) {
    if (pending.action === 'abandon' && !preserve) return this.sendAbandon(pending);
    this.requireOwner(pending.playerId);
    try {
      const data = await this.transport.request('/api/battles/' + pending.action, { body: pending.body });
      this.requireOwner(pending.playerId);
      if (data?.playerId !== pending.playerId)
        throw new OnlineError('บัญชีเปลี่ยนแล้ว กรุณาเปิดเกมใหม่', 'ACCOUNT_CHANGED', 409);
      this.transport.acceptState(data);
      if (!preserve) await this.replacePending(pending, null);
      return data;
    } catch (error) {
      // Only explicit input rejections or named revision/lease/ownership
      // fences can discard an ordinary intent. Unknown responses and a new
      // ruleset are not evidence that an older invocation failed to commit.
      if (!preserve && ((error.status === 400 && inputRejection.has(error.code)) ||
        (error.status === 409 && recoverableConflict.has(error.code))))
        await this.replacePending(pending, null);
      throw error;
    }
  }
  async sendAbandon(pending, allowRebase = true) {
    try {
      const data = await this.send(pending, { preserve: true });
      if (data.battle?.battleId !== pending.body.battleId || data.battle.status !== 'completed' || !data.result)
        throw new OnlineError('เซิร์ฟเวอร์ยังไม่ยืนยันการถอนกำลัง กรุณากู้คืนรายการเดิม', 'INVALID_RESPONSE');
      // An acknowledged abandon closes the owned round in the same D1 commit.
      // Any earlier invocation still waiting for its helper must lose that CAS.
      await this.replacePending(pending, null);
      return data;
    } catch (error) {
      if (error.status !== 409 || !abandonConflict.has(error.code)) throw error;
      let recovered, originalRejected = false;
      if (pending.recoveryOf) {
        // A launch-scope rejection is not a fence: an invocation authorized by
        // an older deployment can still win. Keep both exact intents until a
        // receipt or an acknowledged abandon resolves the ordering.
        try { recovered = await this.send(pending.recoveryOf, { preserve: true }); }
        catch (originalError) {
          if (!knownClosure(originalError)) throw originalError;
          if (error.code === 'BATTLE_CLOSED') return this.acceptClosedAbandon(pending);
          // A named revision conflict fences A's old revision. A closed K
          // with no receipt does not prove this round ended, so retain K and
          // only rebase the same explicit abandon at a fresh account revision.
          if (error.code !== 'REVISION_CONFLICT' || !allowRebase) throw originalError;
          await this.transport.fetchState(); this.requireOwner(pending.playerId);
          originalRejected = true; recovered = { revision: this.transport.revision };
        }
        if (!originalRejected) {
          if (recovered.battle?.battleId !== pending.body.battleId)
            throw new OnlineError('ข้อมูลรอบที่กู้คืนไม่ตรงกับรายการเดิม', 'INVALID_RESPONSE');
          if (recovered.battle.status === 'completed' && (recovered.result || recovered.result === null)) {
            await this.replacePending(pending, null);
            return closedReceipt(pending.recoveryOf, recovered);
          }
        }
      } else if (error.code === 'BATTLE_CLOSED') return this.acceptClosedAbandon(pending);
      else if (error.code === 'REVISION_CONFLICT' && allowRebase) {
        // Without an earlier pending checkpoint, only a fresh owner-scoped
        // active round plus a strictly advanced revision can fence this key.
        await this.transport.fetchState(); this.requireOwner(pending.playerId);
        const current = await this.transport.request('/api/battles/active'); this.requireOwner(pending.playerId);
        recovered = { ...current, revision: this.transport.revision };
      }
      if (allowRebase && error.code === 'REVISION_CONFLICT' && recovered?.revision > pending.body.expectedRevision &&
        (originalRejected || (recovered.battle?.status === 'active' && recovered.battle.battleId === pending.body.battleId))) {
        // The failed intent cannot commit at its old revision. A recovered
        // ongoing receipt carries CURRENT account revision, not its historical
        // transactionRevision. Persist the new key before one bounded retry.
        const next = { ...pending, body: { ...pending.body, expectedRevision: recovered.revision,
          idempotencyKey: this.transport.makeId() } };
        await this.replacePending(pending, next);
        return this.sendAbandon(next, false);
      }
      throw error;
    }
  }
  async acceptClosedAbandon(pending) {
    // This is a local classification of the exact authenticated A response
    // BATTLE_CLOSED, not a fabricated server battle or settlement. K, if any,
    // has also returned a recognized rejection rather than an unknown result.
    this.requireOwner(pending.playerId);
    await this.transport.fetchState(); this.requireOwner(pending.playerId);
    const data = { playerId: pending.playerId, revision: this.transport.revision, state: this.transport.state,
      result: null, recovery: { kind: 'owned-closed-round', battleId: pending.body.battleId } };
    await this.replacePending(pending, null);
    return data;
  }
  mutation(action, body) {
    const owner = this.transport.session?.player?.id;
    return this.transport.serial(async () => {
      if (!owner || owner !== this.transport.session?.player?.id) throw new OnlineError('บัญชีเปลี่ยนแล้ว กรุณาเปิดเกมใหม่', 'ACCOUNT_CHANGED', 409);
      const pending = await this.readPending();
      if (pending) {
        if (pending.action !== action) throw new OnlineError('มีคำสั่งต่อสู้ก่อนหน้ารอยืนยัน กรุณากู้คืนก่อน', 'PENDING_BATTLE');
        return this.send(pending);
      }
      if (this.transport.revision === null) await this.transport.fetchState();
      const next = { playerId: this.transport.session.player.id, action,
        body: { ...body, expectedRevision: this.transport.revision, idempotencyKey: this.transport.makeId() } };
      await this.transport.journal.setItem(this.key(), JSON.stringify(next));
      return this.send(next);
    });
  }
  async hydrate(data) {
    this.transport.requireSession();
    const owner = this.transport.session.player.id;
    if (data?.playerId !== owner) throw new OnlineError('บัญชีเปลี่ยนแล้ว กรุณาเปิดเกมใหม่', 'ACCOUNT_CHANGED', 409);
    const battle = data.battle;
    if (!battle?.setup || !currentVersion(battle) || !isCurrentKernelSnapshot(battle.kernel)) {
      // A fresh client still needs the acknowledged owner-scoped ID in order
      // to abandon after an incompatible start/resume response. Do not replace
      // an existing prediction or accept an identity from another account.
      if (!this.battle && battle?.status === 'active' && typeof battle.battleId === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(battle.battleId))
        this.battle = battle;
      this.blocked = true;
      throw versionError();
    }
    const kernel = await createBattleKernel(battle.seed); kernel.start(battle.setup); kernel.restore(battle.kernel);
    if (this.transport.session?.player?.id !== owner) throw new OnlineError('บัญชีเปลี่ยนแล้ว กรุณาเปิดเกมใหม่', 'ACCOUNT_CHANGED', 409);
    this.kernel = kernel; this.battle = battle; this.playerId = data.playerId; this.commands = []; this.blocked = false; this.result = data.result;
    this.onSnapshot(kernel.view(), kernel.summary()); return data;
  }
  async start(options) {
    const pending = await this.readPending();
    if (pending) {
      const data = await this.transport.serial(() => this.send(pending));
      if (data.battle?.status === 'active') {
        this.battle = data.battle;
        return this.resume(data.battle.battleId);
      }
    }
    const current = await this.transport.request('/api/battles/active');
    if (current.battle) { this.battle = current.battle; return this.resume(current.battle.battleId); }
    return this.hydrate(await this.mutation('start', { options }));
  }
  async resume(battleId = this.battle?.battleId) {
    if (!battleId) throw new OnlineError('ไม่พบรอบการต่อสู้ที่ต้องกู้คืน', 'BATTLE_NOT_FOUND');
    if (this.battle?.battleId === battleId && !currentVersion(this.battle)) { this.blocked = true; throw versionError(); }
    // The explicit start/resume action transfers ownership, including between
    // tabs sharing one HttpOnly session. Previous epochs stop at their CAS.
    await this.transport.fetchState();
    return this.hydrate(await this.mutation('resume', { battleId }));
  }
  queue(command) {
    if (!this.active || this.blocked) return false;
    if (this.commands.length >= 32) throw new OnlineError('คำสั่งเปลี่ยนเป้าหมายถี่เกินไป กรุณารอรอบยืนยัน', 'BATTLE_INPUT_LIMIT');
    this.commands.push({ ...command, tick: this.kernel.summary().tick + 1 }); return true;
  }
  step() {
    if (!this.active || this.blocked || this.inFlight) return null;
    const tick = this.kernel.summary().tick + 1;
    const result = this.kernel.step(1, this.commands.filter(command => command.tick === tick));
    if (result.tick - this.battle.checkpoint.tick >= negotiatedCheckpointTicks(this.transport.config)
      || this.commands.length >= 28 || result.outcome !== 'ongoing') this.flush().catch(() => {});
    return result;
  }
  flush() {
    if (this.inFlight) return this.inFlight;
    if (!this.active) return Promise.resolve({ result: this.result, battle: this.battle });
    const summary = this.kernel.summary();
    if (summary.tick === this.battle.checkpoint.tick && summary.outcome === 'ongoing') return Promise.resolve(null);
    // Retreat is an input at the next tick and ends the kernel before that
    // tick advances. Include the executed command in a partial batch too;
    // otherwise the server replays an ongoing round and cannot match it.
    const toTick = Math.max(summary.tick + (summary.outcome === 'retreated' ? 1 : 0), this.battle.checkpoint.tick + 1);
    const checkpoint = { battleId: this.battle.battleId, rulesetVersion: this.battle.rulesetVersion,
      ownershipEpoch: this.battle.ownershipEpoch, sequence: this.battle.checkpoint.sequence + 1,
      fromTick: this.battle.checkpoint.tick, toTick,
      commands: this.commands.filter(command => command.tick <= toTick) };
    this.inFlight = this.mutation('checkpoint', { checkpoint }).then(data => {
      if (!currentVersion(data.battle))
        throw versionError();
      this.battle = { ...this.battle, ...data.battle };
      this.result = data.result || this.result;
      if (data.battle.status === 'active' && JSON.stringify(data.battle.summary) !== JSON.stringify(summary))
        throw new OnlineError('ผลจำลองไม่ตรงกับเซิร์ฟเวอร์ กรุณากู้คืนรอบล่าสุด', 'BATTLE_REPLAY_MISMATCH');
      this.commands = this.commands.filter(command => command.tick > toTick);
      this.blocked = false;
      return data;
    }).catch(error => { this.blocked = true; this.onError(error); throw error; }).finally(() => { this.inFlight = null; });
    return this.inFlight;
  }
  async retry() {
    if (this.inFlight) return this.inFlight;
    const data = await this.transport.serial(async () => {
      const pending = await this.readPending();
      return pending ? this.send(pending) : null;
    });
    if (data) {
      if (data.battle?.status !== 'active') {
        this.result = data.result; this.battle = data.battle; this.blocked = false;
        if (data.result === null) { this.kernel = null; this.commands = []; }
        return data;
      }
      this.battle = { ...this.battle, ...data.battle };
    }
    return this.resume();
  }
  async rankings(category) {
    this.transport.requireSession();
    const owner = this.transport.session.player.id, revision = this.transport.revision;
    if (this.rankingsOwner !== owner || this.rankingsRevision !== revision) {
      this.rankingsCache.clear(); this.rankingsOwner = owner; this.rankingsRevision = revision;
    }
    const now = Date.now(), prior = this.rankingsCache.get(category);
    if (prior && (prior.pending || prior.expiresAt > now)) return prior.pending || prior.value;
    // Only ephemeral account-scoped memory: never HTTP-cache a personalized
    // response, persist it in a service worker, or reuse it after account switch.
    const seconds = this.transport.config?.resourcePolicy?.leaderboardRefreshSeconds;
    const ttl = (Number.isSafeInteger(seconds) && seconds >= 30 && seconds <= 300 ? seconds : 60) * 1000;
    const entry = { pending: null, expiresAt: 0, value: null };
    entry.pending = this.transport.request('/api/leaderboard?category=' + encodeURIComponent(category)).then(value => {
      this.requireOwner(owner);
      if (this.transport.revision === revision && this.rankingsCache.get(category) === entry) {
        entry.value = value; entry.expiresAt = Date.now() + ttl; entry.pending = null;
      } else if (this.rankingsCache.get(category) === entry) this.rankingsCache.delete(category);
      return value;
    }).catch(error => {
      if (this.rankingsCache.get(category) === entry) this.rankingsCache.delete(category);
      throw error;
    });
    this.rankingsCache.set(category, entry);
    if (this.rankingsCache.size > 8) this.rankingsCache.delete(this.rankingsCache.keys().next().value);
    return entry.pending;
  }
  async settle({ retreat = false } = {}) {
    if (this.blocked) await this.retry();
    if (retreat && this.active && this.kernel.summary().outcome === 'ongoing') {
      if (this.inFlight) await this.inFlight;
      this.queue({ kind: 'retreat' }); this.step();
    }
    await this.flush();
    if (!this.result || this.battle?.status === 'active') throw new OnlineError('เซิร์ฟเวอร์ยังไม่ยืนยันผลการต่อสู้', 'BATTLE_NOT_SETTLED');
    const result = { ...this.result, state: this.transport.state };
    this.kernel = null; this.commands = []; return result;
  }
  async abandon() {
    const owner = this.transport.session?.player?.id;
    this.blocked = true;
    const data = await this.transport.serial(async () => {
      this.requireOwner(owner);
      this.blocked = true;
      const pending = await this.readPending();
      if (pending?.action === 'abandon') return this.sendAbandon(pending);
      if (pending) {
        try {
          const recovered = await this.send(pending, { preserve: true });
          if (pendingBattleId(pending) && recovered.battle?.battleId !== pendingBattleId(pending))
            throw new OnlineError('ข้อมูลรอบที่กู้คืนไม่ตรงกับรายการเดิม', 'INVALID_RESPONSE');
          if (recovered.battle?.status === 'completed' && (recovered.result || recovered.result === null)) {
            await this.replacePending(pending, null); return closedReceipt(pending, recovered);
          }
          if (recovered.battle?.status === 'active') this.battle = recovered.battle;
        } catch (error) {
          // Neither a closed launch scope nor a version rejection settles an
          // older invocation. They only permit the user's separate abandon
          // intent; network, provider and auth uncertainty cannot be skipped.
          if (!knownClosure(error)) throw error;
        }
      }
      this.requireOwner(owner);
      const battleId = pendingBattleId(pending) || this.battle?.battleId;
      if (!battleId) {
        const current = await this.transport.request('/api/battles/active'); this.requireOwner(owner);
        if (!current.battle?.battleId) throw new OnlineError('ไม่พบรอบการต่อสู้ที่ต้องถอนกำลัง', 'BATTLE_NOT_FOUND', 404);
        this.battle = current.battle;
      }
      await this.transport.fetchState(); this.requireOwner(owner);
      const next = { playerId: owner, action: 'abandon', body: { battleId: battleId || this.battle.battleId,
        expectedRevision: this.transport.revision, idempotencyKey: this.transport.makeId() },
        ...(pending ? { recoveryOf: pending } : {}) };
      // One journal write makes the abandon durable without ever deleting K.
      await this.replacePending(pending, next);
      return this.sendAbandon(next);
    });
    this.result = data.result; this.battle = data.battle; this.kernel = null; this.blocked = false; return data;
  }
}
