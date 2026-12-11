import { ApiError, requireValue } from './errors.js';
import { STATE_SCHEMA_VERSION } from './config.js';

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
  async createNonce({ nonceHash, csrfHash, addressKey, now }) {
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
    ]);
    if (!results[1].meta.changes) throw new ApiError('RATE_LIMITED', 'เข้าสู่ระบบถี่เกินไป กรุณารอสักครู่', 429);
  }
  readNonce(hash) { return this.first('SELECT csrf_hash, expires_at, consumed_by FROM auth_nonces WHERE nonce_hash=?', hash); }

  async signIn({ nonceHash, tokenHash, subject, playerId, role, now, expiresAt, registrationAllowed, initialState, maxPlayers = 250 }) {
    const stateJson = JSON.stringify(initialState);
    const consumed = 'EXISTS(SELECT 1 FROM auth_nonces WHERE nonce_hash=? AND consumed_by=?)';
    const signupKey = 'signup:' + dayOf(now);
    await this.batch([
      this.statement('UPDATE auth_nonces SET consumed_by=? WHERE nonce_hash=? AND consumed_by IS NULL AND expires_at>?', tokenHash, nonceHash, now),
      this.statement(`INSERT INTO quota_counters(key,count,last_event,expires_at)
        SELECT ?,1,?,? WHERE ${consumed} AND NOT EXISTS(SELECT 1 FROM auth_identities WHERE provider='google' AND subject=?)
        AND (?=1 OR ?='admin') AND (?='admin' OR (SELECT COUNT(*) FROM players)<?)
        ON CONFLICT(key) DO UPDATE SET count=count+1,last_event=excluded.last_event WHERE count<100 OR ?='admin'`,
      signupKey, tokenHash, now + 90 * DAY, nonceHash, tokenHash, subject, registrationAllowed ? 1 : 0, role, role, maxPlayers, role),
      this.statement(`INSERT INTO players(id,display_name,created_at,role)
        SELECT ?,'Player',?,? WHERE ${consumed}
        AND NOT EXISTS(SELECT 1 FROM auth_identities WHERE provider='google' AND subject=?)
        AND EXISTS(SELECT 1 FROM quota_counters WHERE key=? AND last_event=?)`,
      playerId, now, role, nonceHash, tokenHash, subject, signupKey, tokenHash),
      this.statement(`INSERT INTO auth_identities(provider,subject,player_id,created_at)
        SELECT 'google',?,?,? WHERE EXISTS(SELECT 1 FROM players WHERE id=?) AND ${consumed}`,
      subject, playerId, now, playerId, nonceHash, tokenHash),
      this.statement(`INSERT INTO player_state(player_id,state_json,updated_at)
        SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM players WHERE id=?) AND ${consumed}`, playerId, stateJson, now, playerId, nonceHash, tokenHash),
      this.statement(`INSERT INTO sessions(token_hash,player_id,issued_at,expires_at)
        SELECT ?,p.id,?,? FROM auth_identities i JOIN players p ON p.id=i.player_id
        WHERE i.provider='google' AND i.subject=? AND p.status='active' AND ${consumed}`,
      tokenHash, now, expiresAt, subject, nonceHash, tokenHash),
      this.statement(`UPDATE sessions SET revoked_at=? WHERE token_hash IN (
        SELECT token_hash FROM sessions WHERE player_id=(SELECT player_id FROM sessions WHERE token_hash=?)
        AND token_hash!=? AND revoked_at IS NULL ORDER BY issued_at DESC, token_hash DESC LIMIT -1 OFFSET 4)`, now, tokenHash, tokenHash),
      this.statement(`INSERT INTO analytics_daily(day,player_id,last_active_at)
        SELECT ?,player_id,? FROM sessions WHERE token_hash=?
        ON CONFLICT(day,player_id) DO UPDATE SET last_active_at=excluded.last_active_at`, dayOf(now), now, tokenHash),
    ]);
    return this.readSession(tokenHash, now);
  }

  readSession(hash, now) {
    return this.first(`SELECT s.player_id,s.expires_at,p.display_name,p.role,
      (SELECT subject FROM auth_identities WHERE player_id=p.id AND provider='google' LIMIT 1) AS google_subject
      FROM sessions s JOIN players p ON p.id=s.player_id
      WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND p.status='active'`, hash, now);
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
  async commit({ auth, expectedRevision, key, intentHash, command, result, nextState, beforeState, now, extra = [] }) {
    const id = crypto.randomUUID(), nextJson = JSON.stringify(nextState), resultJson = JSON.stringify(result);
    requireValue(new TextEncoder().encode(nextJson).length <= 262144, 'STATE_LIMIT', 'ข้อมูลบัญชีถึงขีดจำกัด กรุณาติดต่อผู้ดูแล', 409);
    requireValue(new TextEncoder().encode(resultJson).length <= 32768, 'RESULT_LIMIT', 'ผลรายการใหญ่เกินกำหนด', 409);
    const before = beforeState.campaign, after = nextState.campaign;
    const deltaMoney = (after.money || 0) - (before.money || 0), deltaDiamonds = (after.diamonds || 0) - (before.diamonds || 0);
    const committed = 'EXISTS(SELECT 1 FROM transactions WHERE id=?)';
    let results;
    try {
      results = await this.batch([
        this.statement(`INSERT INTO transactions(id,player_id,idempotency_key,intent_hash,command,base_revision,result_revision,result_json,created_at)
          SELECT ?,player_id,?,?,?,?,revision+1,?,? FROM player_state WHERE player_id=? AND revision=?
          AND EXISTS(SELECT 1 FROM sessions s JOIN players p ON p.id=s.player_id
            WHERE s.token_hash=? AND s.player_id=? AND s.revoked_at IS NULL AND s.expires_at>? AND p.status='active')
          AND (SELECT COUNT(*) FROM transactions WHERE player_id=? AND created_at>?) < 60`,
        id, key, intentHash, command, expectedRevision, resultJson, now, auth.player_id, expectedRevision,
        auth.tokenHash, auth.player_id, now, auth.player_id, now - 60000),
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
      throw new ApiError('RATE_LIMITED', 'ทำรายการถี่เกินไป กรุณารอสักครู่', 429);
    }
    return { receipt: { id, intent_hash: intentHash, command, result_json: resultJson, result_revision: expectedRevision + 1, created_at: now }, replayed: false };
  }

  async exportAccount(playerId) {
    const [player, identities, state, transactions, entitlements] = await Promise.all([
      this.first('SELECT id,display_name,created_at,status FROM players WHERE id=?', playerId),
      this.all('SELECT provider,subject,created_at FROM auth_identities WHERE player_id=?', playerId),
      this.state(playerId),
      this.all('SELECT id,command,result_revision,result_json,created_at FROM transactions WHERE player_id=? ORDER BY created_at DESC LIMIT 1000', playerId),
      this.all('SELECT product_id,provider,provider_transaction_id,status,granted_at FROM purchase_entitlements WHERE player_id=?', playerId),
    ]);
    return { format: 'zvt-account-export-v1', player, identities, ...state, transactions, entitlements,
      note: 'Personal export is not an import authorization. Full database backups use D1 export/Time Travel.' };
  }
  async deleteAccount(auth, now) {
    // No active purchases exist in this release. Add legal retention handling
    // before enabling money; do not silently retain deleted authentication IDs.
    const operation = crypto.randomUUID();
    const guard = 'EXISTS(SELECT 1 FROM admin_audit_logs WHERE id=?)';
    const results = await this.batch([
      this.statement(`INSERT INTO admin_audit_logs(id,action,details_json,created_at) SELECT ?,'account_deleted','{}',? WHERE ${activeSessionSql}`,
        operation, now, ...activeSessionArgs(auth, now)),
      this.statement(`UPDATE admin_audit_logs SET actor_id=NULL,target_id=NULL,details_json='{"redacted":true}' WHERE (actor_id=? OR target_id=?) AND ${guard}`, auth.player_id, auth.player_id, operation),
      this.statement(`DELETE FROM players WHERE id=? AND ${guard}`, auth.player_id, operation),
    ]);
    requireValue(results[0].meta.changes === 1, 'SESSION_EXPIRED', 'เซสชันถูกเพิกถอนก่อนบันทึกคำขอลบ', 401);
  }

  async purgeExpired(now) {
    // Bounded maintenance: avoid full scans and unbounded daily write spikes.
    const plans = [
      ['auth_nonces', 'nonce_hash', 'expires_at', now - DAY],
      ['sessions', 'token_hash', 'expires_at', now - DAY],
      ['transactions', 'id', 'created_at', now - 30 * DAY],
      ['advertisement_claims', 'id', 'expires_at', now - 30 * DAY],
      ['quota_counters', 'key', 'expires_at', now],
    ];
    for (const [table, key, column, cutoff] of plans) await this.run(`DELETE FROM ${table} WHERE ${key} IN (SELECT ${key} FROM ${table} WHERE ${column}<? LIMIT 250)`, cutoff);
    await this.run('DELETE FROM analytics_daily WHERE rowid IN (SELECT rowid FROM analytics_daily WHERE day<? LIMIT 250)', dayOf(now - 90 * DAY));
    await this.run("DELETE FROM battle_sessions WHERE id IN (SELECT id FROM battle_sessions WHERE expires_at<? AND status!='active' LIMIT 100)", now - 7 * DAY);
  }
}
