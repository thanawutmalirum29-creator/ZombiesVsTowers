import { ApiError, requireValue } from './errors.js';
import { STATE_SCHEMA_VERSION } from './config.js';
import { accountExportState } from './statePrivacy.js';
import { battleReleaseEligibility, battleReleaseChanged } from './battleReleasePolicy.js';

const DAY = 86400000;
export const dayOf = now => new Date(now).toISOString().slice(0, 10);
export const activeSessionSql = `EXISTS(SELECT 1 FROM sessions s JOIN players p ON p.id=s.player_id
  WHERE s.token_hash=? AND s.player_id=? AND s.revoked_at IS NULL AND s.expires_at>? AND p.status='active')`;
export const activeSessionArgs = (auth, now) => [auth.tokenHash, auth.player_id, now];

/** D1 is the only persistence dependency. All SQL arguments are bound. */
export class Repository {
  constructor(database, observe = () => {}) { this.db = database; this.observe = observe; }
  statement(sql, ...args) { return this.db.prepare(sql).bind(...args); }
  async first(sql, ...args) {
    const result = await this.statement(sql, ...args).all();
    this.observe(result.meta || {});
    return result.results?.[0] || null;
  }
  async all(sql, ...args) {
    const result = await this.statement(sql, ...args).all();
    this.observe(result.meta || {});
    return result.results || [];
  }
  async run(sql, ...args) {
    const result = await this.statement(sql, ...args).run();
    this.observe(result.meta || {}); return result;
  }
  async batch(statements) {
    const results = await this.db.batch(statements);
    for (const result of results) this.observe(result.meta || {});
    return results;
  }
  async settings() {
    const row = await this.first('SELECT revision, value_json, updated_at FROM game_configuration WHERE id=1');
    requireValue(row, 'MIGRATION_REQUIRED', 'ยังไม่ได้ติดตั้งโครงสร้างฐานข้อมูล', 503);
    return { ...JSON.parse(row.value_json), revision: row.revision, updatedAt: row.updated_at };
  }
  async createNonce({ nonceHash, csrfHash, addressKey, now, oauth }) {
    const key = 'login:' + dayOf(now);
    const current = await this.first('SELECT count FROM quota_counters WHERE key=?', key);
    if ((current?.count || 0) >= 2000) throw new ApiError('LOGIN_BUDGET', 'จำนวนคำขอเข้าสู่ระบบประจำวันถึงขีดจำกัด กรุณากลับมาใหม่', 429);
    // The global cap reads one indexed row, never all of today's challenges.
    // The event marker binds the counter increment and nonce insertion inside
    // one batch; concurrent requests cannot exceed the cap or share a marker.
    const results = await this.batch([
      this.statement(`INSERT INTO quota_counters(key,count,last_event,expires_at)
        SELECT ?,1,?,? WHERE (SELECT COUNT(*) FROM auth_nonces WHERE address_key=? AND created_at>?) < 10
        ON CONFLICT(key) DO UPDATE SET count=count+1,last_event=excluded.last_event WHERE count<2000`,
      key, nonceHash, now + 2 * DAY, addressKey, now - 60000),
      this.statement(`INSERT INTO auth_nonces(nonce_hash,csrf_hash,address_key,created_at,expires_at)
        SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM quota_counters WHERE key=? AND last_event=?)`,
      nonceHash, csrfHash, addressKey, now, now + 300000, key, nonceHash),
      ...(oauth ? [this.statement(`INSERT INTO oauth_requests(state_hash,binding_hash,code_verifier,redirect_uri,expires_at)
        SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM auth_nonces WHERE nonce_hash=?)`,
      nonceHash, csrfHash, oauth.codeVerifier, oauth.redirectUri, now + 300000, nonceHash)] : []),
    ]);
    if (!results[1].meta.changes) throw new ApiError('RATE_LIMITED', 'เข้าสู่ระบบถี่เกินไป กรุณารอสักครู่', 429);
  }
  readNonce(hash) { return this.first('SELECT csrf_hash, expires_at, consumed_by FROM auth_nonces WHERE nonce_hash=?', hash); }

  readOAuthState(hash) {
    return this.first(`SELECT o.state_hash,o.binding_hash,o.code_verifier,o.redirect_uri,n.expires_at,n.consumed_by
      FROM oauth_requests o JOIN auth_nonces n ON n.nonce_hash=o.state_hash WHERE o.state_hash=?`, hash);
  }
  async consumeOAuthState({ stateHash, bindingHash, tokenHash, now }) {
    const result = await this.batch([
      this.statement(`UPDATE auth_nonces SET consumed_by=? WHERE nonce_hash=? AND csrf_hash=?
        AND consumed_by IS NULL AND expires_at>?`, tokenHash, stateHash, bindingHash, now),
      // The winner keeps the verifier in its request-local memory. Retained
      // database rows and backups no longer contain it after callback claim.
      this.statement(`UPDATE oauth_requests SET code_verifier=NULL WHERE state_hash=?
        AND EXISTS(SELECT 1 FROM auth_nonces WHERE nonce_hash=? AND consumed_by=?)`, stateHash, stateHash, tokenHash),
    ]);
    return result[0].meta.changes === 1;
  }
  completeOAuthResult(stateHash, tokenHash, result, now) {
    return this.run(`UPDATE oauth_requests SET result_json=?,expires_at=? WHERE state_hash=?
      AND EXISTS(SELECT 1 FROM auth_nonces WHERE nonce_hash=? AND consumed_by=?)`,
    JSON.stringify(result), now + 300000, stateHash, stateHash, tokenHash);
  }
  async takeOAuthResult(bindingHash, now) {
    const row = await this.first(`DELETE FROM oauth_requests WHERE binding_hash=? AND result_json IS NOT NULL
      AND expires_at>? RETURNING result_json`, bindingHash, now);
    return row ? JSON.parse(row.result_json) : null;
  }

  async signIn({ nonceHash, tokenHash, provider = 'google', subject, playerId, now, expiresAt, registrationAllowed, initialState, maxPlayers = 250 }) {
    requireValue(['google', 'github'].includes(provider), 'INVALID_PROVIDER', 'ผู้ให้บริการบัญชีไม่ถูกต้อง', 400);
    const stateJson = JSON.stringify(initialState);
    const consumed = 'EXISTS(SELECT 1 FROM auth_nonces WHERE nonce_hash=? AND consumed_by=?)';
    const signupKey = 'signup:' + dayOf(now);
    await this.batch([
      this.statement('UPDATE auth_nonces SET consumed_by=? WHERE nonce_hash=? AND consumed_by IS NULL AND expires_at>?', tokenHash, nonceHash, now),
      this.statement(`INSERT INTO quota_counters(key,count,last_event,expires_at)
        SELECT ?,1,?,? WHERE ${consumed} AND NOT EXISTS(SELECT 1 FROM auth_identities WHERE provider=? AND subject=?)
        AND ?=1 AND (SELECT COUNT(*) FROM players)<?
        ON CONFLICT(key) DO UPDATE SET count=count+1,last_event=excluded.last_event WHERE count<100`,
      signupKey, tokenHash, now + 90 * DAY, nonceHash, tokenHash, provider, subject, registrationAllowed ? 1 : 0, maxPlayers),
      this.statement(`INSERT INTO players(id,display_name,created_at)
        SELECT ?,'Player',? WHERE ${consumed}
        AND NOT EXISTS(SELECT 1 FROM auth_identities WHERE provider=? AND subject=?)
        AND EXISTS(SELECT 1 FROM quota_counters WHERE key=? AND last_event=?)`,
      playerId, now, nonceHash, tokenHash, provider, subject, signupKey, tokenHash),
      this.statement(`INSERT INTO auth_identities(provider,subject,player_id,created_at)
        SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM players WHERE id=?) AND ${consumed}`,
      provider, subject, playerId, now, playerId, nonceHash, tokenHash),
      this.statement(`INSERT INTO player_state(player_id,state_json,updated_at)
        SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM players WHERE id=?) AND ${consumed}`, playerId, stateJson, now, playerId, nonceHash, tokenHash),
      this.statement(`INSERT INTO sessions(token_hash,player_id,issued_at,expires_at)
        SELECT ?,p.id,?,? FROM auth_identities i JOIN players p ON p.id=i.player_id
        WHERE i.provider=? AND i.subject=? AND p.status='active' AND ${consumed}`,
      tokenHash, now, expiresAt, provider, subject, nonceHash, tokenHash),
      this.statement(`UPDATE sessions SET revoked_at=? WHERE token_hash IN (
        SELECT token_hash FROM sessions WHERE player_id=(SELECT player_id FROM sessions WHERE token_hash=?)
        AND token_hash!=? AND revoked_at IS NULL ORDER BY issued_at DESC, token_hash DESC LIMIT -1 OFFSET 4)`, now, tokenHash, tokenHash),
      this.statement(`INSERT INTO analytics_daily(day,player_id,last_active_at)
        SELECT ?,player_id,? FROM sessions WHERE token_hash=?
        ON CONFLICT(day,player_id) DO UPDATE SET last_active_at=excluded.last_active_at`, dayOf(now), now, tokenHash),
    ]);
    return this.readSession(tokenHash, now);
  }

  async readSession(hash, now) {
    const session = await this.first(`SELECT s.player_id,s.expires_at,p.display_name,
      (SELECT json_group_array(json_object('provider',provider,'subject',subject)) FROM auth_identities WHERE player_id=p.id) AS identities_json
      FROM sessions s JOIN players p ON p.id=s.player_id
      WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND p.status='active'`, hash, now);
    if (!session) return null;
    const identities = JSON.parse(session.identities_json);
    delete session.identities_json;
    return { ...session, identities };
  }
  revokeSession(auth, now, all = false) {
    return this.run(`UPDATE sessions SET revoked_at=? WHERE ${all ? 'player_id' : 'token_hash'}=? AND revoked_at IS NULL`, now, all ? auth.player_id : auth.tokenHash);
  }
  async state(playerId) {
    const row = await this.first('SELECT schema_version,revision,state_json,updated_at FROM player_state WHERE player_id=?', playerId);
    requireValue(row, 'STATE_UNAVAILABLE', 'ไม่พบสถานะบัญชีที่บันทึกไว้', 503);
    requireValue(row.schema_version === STATE_SCHEMA_VERSION, 'STATE_VERSION_UNSUPPORTED', 'บัญชีใช้เวอร์ชันที่ยังไม่รองรับ กรุณารอการอัปเดต', 503);
    return { state: JSON.parse(row.state_json), revision: row.revision, updatedAt: row.updated_at };
  }
  receipt(playerId, key) {
    return this.first('SELECT id,intent_hash,command,result_json,result_revision,created_at FROM transactions WHERE player_id=? AND idempotency_key=?', playerId, key);
  }
  async commit({ auth, expectedRevision, key, intentHash, command, result, nextState, beforeState, now, extra = [], battlePolicy = null }) {
    const id = crypto.randomUUID(), nextJson = JSON.stringify(nextState), resultJson = JSON.stringify(result);
    requireValue(new TextEncoder().encode(nextJson).length <= 262144, 'STATE_LIMIT', 'ข้อมูลบัญชีถึงขีดจำกัด กรุณาติดต่อผู้ดูแล', 409);
    requireValue(new TextEncoder().encode(resultJson).length <= 32768, 'RESULT_LIMIT', 'ผลรายการใหญ่เกินกำหนด', 409);
    const before = beforeState.campaign, after = nextState.campaign;
    const deltaMoney = (after.money || 0) - (before.money || 0), deltaDiamonds = (after.diamonds || 0) - (before.diamonds || 0);
    const committed = 'EXISTS(SELECT 1 FROM transactions WHERE id=?)';
    const release = battleReleaseEligibility(battlePolicy);
    let results;
    try {
      results = await this.batch([
        this.statement(`INSERT INTO transactions(id,player_id,idempotency_key,intent_hash,command,base_revision,result_revision,result_json,created_at)
          SELECT ?,player_id,?,?,?,?,revision+1,?,? FROM player_state WHERE player_id=? AND revision=?
          AND NOT EXISTS(SELECT 1 FROM battle_sessions WHERE player_id=player_state.player_id AND status='active')
          AND EXISTS(SELECT 1 FROM sessions s JOIN players p ON p.id=s.player_id
            WHERE s.token_hash=? AND s.player_id=? AND s.revoked_at IS NULL AND s.expires_at>? AND p.status='active')
          AND ${release.sql} AND (SELECT COUNT(*) FROM transactions WHERE player_id=? AND created_at>?) < 60`,
        id, key, intentHash, command, expectedRevision, resultJson, now, auth.player_id, expectedRevision,
        auth.tokenHash, auth.player_id, now, ...release.args, auth.player_id, now - 60000),
        this.statement(`UPDATE player_state SET state_json=?,revision=revision+1,schema_version=?,updated_at=?
          WHERE player_id=? AND revision=? AND ${committed}`,
        nextJson, STATE_SCHEMA_VERSION, now, auth.player_id, expectedRevision, id),
        this.statement(`UPDATE players SET display_name=? WHERE id=? AND ${committed}`, after.name, auth.player_id, id),
        this.statement(`INSERT INTO analytics_daily(day,player_id,commands,waves,money_earned,money_spent,diamonds_earned,diamonds_spent,last_active_at)
          SELECT ?,?,1,0,?,?,?,?,? WHERE ${committed}
          ON CONFLICT(day,player_id) DO UPDATE SET commands=commands+1,
            money_earned=money_earned+excluded.money_earned,money_spent=money_spent+excluded.money_spent,
            diamonds_earned=diamonds_earned+excluded.diamonds_earned,diamonds_spent=diamonds_spent+excluded.diamonds_spent,
            last_active_at=excluded.last_active_at`, dayOf(now), auth.player_id, Math.max(0, deltaMoney), Math.max(0, -deltaMoney),
        Math.max(0, deltaDiamonds), Math.max(0, -deltaDiamonds), now, id),
        ...extra.map(make => make(id)),
        // Retain at most the last 512 receipts/account, in addition to age
        // cleanup. Old retries still carry an old revision and cannot pay twice.
        this.statement(`DELETE FROM transactions WHERE player_id=? AND result_revision<=? AND ${committed}`,
          auth.player_id, expectedRevision + 1 - 512, id),
      ]);
    } catch (error) {
      // A concurrent identical request may have committed before this batch.
      const prior = await this.receipt(auth.player_id, key);
      if (prior) return { receipt: prior, replayed: true };
      throw error;
    }
    if (!results[0].meta.changes) {
      const prior = await this.receipt(auth.player_id, key);
      if (prior) return { receipt: prior, replayed: true };
      const current = await this.state(auth.player_id);
      if (current.revision !== expectedRevision) throw new ApiError('REVISION_CONFLICT', 'บัญชีเปลี่ยนจากอีกหน้าจอ กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่', 409, { revision: current.revision });
      if (!(await this.readSession(auth.tokenHash, now))) throw new ApiError('SESSION_EXPIRED', 'เซสชันถูกเพิกถอนแล้ว', 401);
      if (battlePolicy && !await this.first(`SELECT 1 AS permitted WHERE ${release.sql}`, ...release.args)) throw battleReleaseChanged();
      if (await this.first("SELECT id FROM battle_sessions WHERE player_id=? AND status='active'", auth.player_id))
        throw new ApiError('BATTLE_ACTIVE', 'มีการต่อสู้ที่ยังไม่จบ กรุณากลับไปเล่นต่อหรือยุติก่อนจัดการบัญชี', 409);
      throw new ApiError('RATE_LIMITED', 'ทำรายการถี่เกินไป กรุณารอสักครู่', 429);
    }
    return { receipt: { id, intent_hash: intentHash, command, result_json: resultJson, result_revision: expectedRevision + 1, created_at: now }, replayed: false };
  }

  async exportAccount(playerId) {
    const [player, identities, state, transactions, entitlements, rewardedBoosts] = await Promise.all([
      this.first('SELECT id,display_name,created_at,status FROM players WHERE id=?', playerId),
      this.all('SELECT provider,subject,created_at FROM auth_identities WHERE player_id=?', playerId),
      this.state(playerId),
      this.all('SELECT id,command,result_revision,result_json,created_at FROM transactions WHERE player_id=? ORDER BY created_at DESC LIMIT 1000', playerId),
      this.all('SELECT product_id,provider,provider_transaction_id,status,granted_at FROM purchase_entitlements WHERE player_id=?', playerId),
      this.all('SELECT id,offer_id,status,remaining_units,remaining_waves,created_at,expires_at FROM rewarded_boosts WHERE player_id=? ORDER BY created_at DESC LIMIT 100', playerId),
    ]);
    return { format: 'zvt-account-export-v1', player, identities, ...state, state: accountExportState(state.state), transactions, entitlements, rewardedBoosts,
      note: 'Personal export is not an import authorization. Unclaimed battle reward rolls are omitted; earned rewards and progress are retained. Full database backups use D1 export/Time Travel.' };
  }
  async deleteAccount(auth, now) {
    // No active purchases exist in this release. Add legal retention handling
    // before enabling money; do not silently retain deleted authentication IDs.
    const result = await this.first(`DELETE FROM players WHERE id=? AND ${activeSessionSql} RETURNING id`,
      auth.player_id, ...activeSessionArgs(auth, now));
    requireValue(result?.id === auth.player_id, 'SESSION_EXPIRED', 'เซสชันถูกเพิกถอนก่อนบันทึกคำขอลบ', 401);
  }

  async purgeExpired(now) {
    // Bounded maintenance: avoid full scans and unbounded daily write spikes.
    const plans = [
      ['oauth_requests', 'state_hash', 'expires_at', now],
      ['auth_nonces', 'nonce_hash', 'expires_at', now - DAY],
      ['sessions', 'token_hash', 'expires_at', now - DAY],
      ['transactions', 'id', 'created_at', now - 30 * DAY],
      ['advertisement_claims', 'id', 'expires_at', now - 30 * DAY],
      ['quota_counters', 'key', 'expires_at', now],
    ];
    for (const [table, key, column, cutoff] of plans) await this.run(`DELETE FROM ${table} WHERE ${key} IN (SELECT ${key} FROM ${table} WHERE ${column}<? LIMIT 250)`, cutoff);
    await this.run('DELETE FROM analytics_daily WHERE rowid IN (SELECT rowid FROM analytics_daily WHERE day<? LIMIT 250)', dayOf(now - 90 * DAY));
    await this.run("DELETE FROM battle_sessions WHERE id IN (SELECT id FROM battle_sessions WHERE expires_at<? AND status!='active' LIMIT 100)", now - 7 * DAY);
    await this.run("DELETE FROM rewarded_boosts WHERE id IN (SELECT id FROM rewarded_boosts WHERE expires_at<? AND status!='reserved' LIMIT 100)", now - 30 * DAY);
  }
}
