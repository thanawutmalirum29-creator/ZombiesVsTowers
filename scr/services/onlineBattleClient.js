import { createBattleKernel, KERNEL_SOURCE_HASH, BATTLE_RULESET_VERSION, BATTLE_MATH_VERSION,
  isCurrentKernelSnapshot } from '../shared/battleKernel.generated.js';
import { OnlineError } from './onlineTransport.js';

const PREFIX = 'tvz_online_battle_pending:';
const recoverableConflict = new Set(['REVISION_CONFLICT', 'BATTLE_CHECKPOINT_CONFLICT', 'STALE_BATTLE_CHECKPOINT',
  'BATTLE_OTHER_DEVICE', 'BATTLE_CONFLICT', 'BATTLE_CHECKPOINT_ALREADY_APPLIED']);
const currentVersion = battle => battle?.kernelHash === KERNEL_SOURCE_HASH &&
  battle.rulesetVersion === BATTLE_RULESET_VERSION && battle.mathVersion === BATTLE_MATH_VERSION;
const versionError = () => new OnlineError('กติกาการต่อสู้เปลี่ยนแล้ว กรุณาถอนกำลังเพื่อเก็บผลที่เซิร์ฟเวอร์ยืนยันแล้ว', 'BATTLE_VERSION_MISMATCH', 409);
export { currentVersion as isCurrentBattleVersion, versionError as createBattleVersionError };
/** Network/replay adapter without DOM or local-save access. All persisted
 * browser data are pending commands, never trusted state or rewards. */
export class OnlineBattleClient {
  constructor(transport, { onError = () => {}, onSnapshot = () => {} } = {}) {
    this.transport = transport; this.onError = onError; this.onSnapshot = onSnapshot;
    this.battle = null; this.kernel = null; this.commands = []; this.pending = null;
    this.blocked = false; this.inFlight = null; this.result = null;
  }
  get active() { return Boolean(this.kernel && this.battle?.status === 'active' && this.playerId === this.transport.session?.player?.id); }
  key() { this.transport.requireSession(); return PREFIX + this.transport.session.player.id; }
  async readPending() {
    const raw = await this.transport.journal.getItem(this.key()); if (!raw) return null;
    let pending; try { pending = JSON.parse(raw); } catch { /* fail closed below */ }
    if (!pending || pending.playerId !== this.transport.session.player.id ||
      !['start', 'checkpoint', 'resume', 'abandon', 'challenge-start', 'challenge-exit'].includes(pending.action) ||
      typeof pending.body?.idempotencyKey !== 'string') throw new OnlineError('รายการต่อสู้ที่รอยืนยันอ่านไม่ได้ กรุณาอย่าล้างข้อมูล', 'INVALID_PENDING_BATTLE');
    return pending;
  }
  async send(pending) {
    this.transport.requireSession();
    if (pending.playerId !== this.transport.session.player.id) throw new OnlineError('บัญชีเปลี่ยนแล้ว กรุณาเปิดเกมใหม่', 'ACCOUNT_CHANGED', 409);
    const key = PREFIX + pending.playerId;
    try {
      const data = await this.transport.request('/api/battles/' + pending.action, { body: pending.body });
      this.transport.acceptState(data);
      await this.transport.journal.removeItem(key);
      return data;
    } catch (error) {
      if (error.status === 400 || (error.status === 409 && error.code !== 'ACCOUNT_CHANGED') || recoverableConflict.has(error.code))
        await this.transport.journal.removeItem(key);
      throw error;
    }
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
    if (result.tick - this.battle.checkpoint.tick >= 120 || result.outcome !== 'ongoing') this.flush().catch(() => {});
    return result;
  }
  flush() {
    if (this.inFlight) return this.inFlight;
    if (!this.active) return Promise.resolve({ result: this.result, battle: this.battle });
    const summary = this.kernel.summary();
    if (summary.tick === this.battle.checkpoint.tick && summary.outcome === 'ongoing') return Promise.resolve(null);
    const toTick = Math.max(summary.tick, this.battle.checkpoint.tick + 1);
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
    const pending = await this.readPending();
    if (pending) {
      const data = await this.transport.serial(() => this.send(pending));
      if (data.battle?.status !== 'active') { this.result = data.result; this.battle = data.battle; this.blocked = false; return data; }
      this.battle = { ...this.battle, ...data.battle };
    }
    return this.resume();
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
    const pending = await this.readPending();
    if (pending) {
      try {
        const data = await this.transport.serial(() => this.send(pending));
        if (data.battle?.status === 'completed') {
          this.result = data.result; this.battle = data.battle; this.kernel = null; this.blocked = false; return data;
        }
        if (data.battle?.status === 'active') this.battle = data.battle;
      } catch (error) {
        // Only a definite server rejection permits proceeding. Uncertain
        // network responses keep the original key and cannot be skipped.
        if (error.code !== 'BATTLE_RULESET_CHANGED' || error.status !== 409 || await this.readPending()) throw error;
      }
    }
    if (!this.battle?.battleId) {
      const current = await this.transport.request('/api/battles/active');
      if (!current.battle?.battleId) throw new OnlineError('ไม่พบรอบการต่อสู้ที่ต้องถอนกำลัง', 'BATTLE_NOT_FOUND', 404);
      this.battle = current.battle;
    }
    await this.transport.fetchState();
    const data = await this.mutation('abandon', { battleId: this.battle.battleId });
    this.result = data.result; this.battle = data.battle; this.kernel = null; this.blocked = false; return data;
  }
}
