import { ApiError, requireValue, json } from './errors.js';
import { onlyKeys } from './security.js';
import { overview } from './analytics.js';
import { BUILD_VERSION } from './config.js';
import { PLACEMENTS } from './advertisements.js';
import { activeSessionSql, activeSessionArgs } from './repository.js';

export async function adminRoute(request, path, body, { repository, auth, config, now }) {
  requireValue(auth.isAdmin, 'ADMIN_REQUIRED', 'บัญชีนี้ไม่มีสิทธิ์ดูแลเกม', 403);
  const url = new URL(request.url);
  if (request.method === 'GET' && path === '/api/admin/overview') {
    return json({ ...await overview(repository, now), settings: await repository.settings(), version: BUILD_VERSION });
  }
  if (request.method === 'GET' && path === '/api/admin/players') {
    const q = (url.searchParams.get('q') || '').trim(), cursor = url.searchParams.get('cursor') || '';
    requireValue(q.length <= 64 && cursor.length <= 64, 'INVALID_SEARCH', 'ข้อความค้นหายาวเกินกำหนด');
    const prefix = q.replace(/[\\%_]/g, value => '\\' + value) + '%';
    requireValue(new TextEncoder().encode(prefix).length <= 50, 'INVALID_SEARCH', 'กรุณาใช้รหัสบัญชีหรือชื่อที่สั้นกว่านี้');
    const players = await repository.all(`SELECT id,display_name,created_at,status FROM players
      WHERE id>? AND (?='' OR id=? OR display_name LIKE ? ESCAPE '\\') ORDER BY id LIMIT 26`, cursor, q, q, prefix);
    return json({ players: players.slice(0, 25), nextCursor: players.length > 25 ? players[24].id : null });
  }
  const targetMatch = /^\/api\/admin\/players\/([a-f0-9-]{36})$/.exec(path);
  if (request.method === 'GET' && targetMatch) {
    const id = targetMatch[1], player = await repository.first('SELECT id,display_name,created_at,status FROM players WHERE id=?', id);
    requireValue(player, 'PLAYER_NOT_FOUND', 'ไม่พบบัญชีนี้', 404);
    const record = await repository.state(id);
    const transactions = await repository.all('SELECT id,command,base_revision,result_revision,created_at FROM transactions WHERE player_id=? ORDER BY created_at DESC LIMIT 50', id);
    const row = record.state.campaign;
    return json({ player, state: { revision: record.revision, money: row.money, diamonds: row.diamonds, wave: row.wave, level: row.level,
      prestige: row.prestige_level, inventory: row.tower_inventory, teams: row.saved_teams, modules: row.modules }, transactions,
      flags: ['battle_verification_unavailable'], note: 'ข้อมูลนี้ไม่ตัดสินว่าผู้เล่นโกงโดยอัตโนมัติ' });
  }
  if (request.method === 'POST' && path === '/api/admin/settings') {
    onlyKeys(body, ['expectedRevision', 'changes', 'confirmation']);
    requireValue(body.confirmation === 'APPLY_SETTINGS' && Number.isSafeInteger(body.expectedRevision) && body.expectedRevision >= 0,
      'CONFIRMATION_REQUIRED', 'กรุณาตรวจสอบและยืนยันการตั้งค่า');
    const changes = body.changes;
    requireValue(changes && typeof changes === 'object' && !Array.isArray(changes), 'INVALID_SETTINGS', 'รูปแบบการตั้งค่าไม่ถูกต้อง');
    onlyKeys(changes, ['maintenance', 'registrationOpen', 'budgetLevel', 'adsMode', 'adDailyLimit', 'placements', 'battlesEnabled', 'leaderboardEnabled']);
    for (const key of ['maintenance', 'registrationOpen', 'battlesEnabled', 'leaderboardEnabled']) if (key in changes) requireValue(typeof changes[key] === 'boolean', 'INVALID_SETTINGS', 'ค่าการตั้งค่าไม่ถูกต้อง');
    if ('budgetLevel' in changes) requireValue(['normal', 'warn', 'degraded', 'reserve', 'maintenance'].includes(changes.budgetLevel), 'INVALID_SETTINGS', 'ระดับโควตาไม่ถูกต้อง');
    if ('adsMode' in changes) {
      requireValue(['OFF', 'TEST', 'LIVE'].includes(changes.adsMode), 'INVALID_SETTINGS', 'โหมดโฆษณาไม่ถูกต้อง');
      requireValue(changes.adsMode !== 'TEST' || config.environment !== 'production', 'AD_TEST_ISOLATION', 'Production ใช้โฆษณาจำลองไม่ได้');
      requireValue(changes.adsMode !== 'LIVE' || (config.adsApproved && config.adsProvider === 'google-h5' && /^ca-pub-\d{16}$/.test(config.publisherId)),
        'AD_NOT_APPROVED', 'ต้องตั้งค่าบัญชีและยืนยันการอนุมัติโฆษณาก่อน');
    }
    if ('adDailyLimit' in changes) requireValue(Number.isSafeInteger(changes.adDailyLimit) && changes.adDailyLimit >= 0 && changes.adDailyLimit <= 3, 'INVALID_SETTINGS', 'กำหนดได้ไม่เกิน 3 ครั้งต่อวัน');
    if ('placements' in changes) {
      requireValue(changes.placements && typeof changes.placements === 'object' && !Array.isArray(changes.placements), 'INVALID_SETTINGS', 'ตำแหน่งโฆษณาไม่ถูกต้อง');
      onlyKeys(changes.placements, PLACEMENTS);
      requireValue(Object.values(changes.placements).every(value => typeof value === 'boolean'), 'INVALID_SETTINGS', 'ค่าตำแหน่งโฆษณาไม่ถูกต้อง');
    }
    const current = await repository.settings();
    const { revision: _revision, updatedAt: _updated, ...prior } = current;
    const next = { ...prior, ...changes, placements: { ...prior.placements, ...changes.placements } };
    const id = crypto.randomUUID();
    const result = await repository.batch([
      repository.statement(`INSERT INTO admin_audit_logs(id,actor_id,action,details_json,created_at)
        SELECT ?,?,'settings',?,? FROM game_configuration WHERE id=1 AND revision=? AND ${activeSessionSql}`, id, auth.player_id,
      JSON.stringify({ before: prior, after: next }), now, body.expectedRevision, ...activeSessionArgs(auth, now)),
      repository.statement(`UPDATE game_configuration SET value_json=?,revision=revision+1,updated_at=? WHERE id=1 AND revision=?
        AND EXISTS(SELECT 1 FROM admin_audit_logs WHERE id=?)`, JSON.stringify(next), now, body.expectedRevision, id),
    ]);
    requireValue(result[1].meta.changes === 1, 'REVISION_CONFLICT', 'การตั้งค่าเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุด', 409);
    return json({ settings: await repository.settings(), auditId: id });
  }
  const statusMatch = /^\/api\/admin\/players\/([a-f0-9-]{36})\/status$/.exec(path);
  if (request.method === 'POST' && statusMatch) {
    onlyKeys(body, ['status', 'confirmation']);
    const target = statusMatch[1];
    requireValue(['active', 'suspended'].includes(body.status) && body.confirmation === target, 'CONFIRMATION_REQUIRED', 'กรุณายืนยันบัญชีและสถานะที่จะเปลี่ยน');
    requireValue(target !== auth.player_id, 'SELF_SUSPENSION_REJECTED', 'ใช้ผู้ดูแลอีกบัญชีเพื่อเปลี่ยนสถานะผู้ดูแลตนเอง');
    const player = await repository.first('SELECT status FROM players WHERE id=?', target);
    requireValue(player, 'PLAYER_NOT_FOUND', 'ไม่พบบัญชีนี้', 404);
    const id = crypto.randomUUID();
    const changed = await repository.batch([
      repository.statement(`INSERT INTO admin_audit_logs(id,actor_id,action,target_id,details_json,created_at)
        SELECT ?,?,'player_status',?,?,? WHERE EXISTS(SELECT 1 FROM players WHERE id=? AND status=?) AND ${activeSessionSql}`,
        id, auth.player_id, target, JSON.stringify({ before: player.status, after: body.status }), now, target, player.status, ...activeSessionArgs(auth, now)),
      repository.statement('UPDATE players SET status=? WHERE id=? AND EXISTS(SELECT 1 FROM admin_audit_logs WHERE id=?)', body.status, target, id),
      ...(body.status === 'suspended' ? [repository.statement('UPDATE sessions SET revoked_at=? WHERE player_id=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM admin_audit_logs WHERE id=?)', now, target, id)] : []),
    ]);
    requireValue(changed[0].meta.changes === 1, 'REVISION_CONFLICT', 'บัญชีหรือสิทธิ์เปลี่ยนก่อนบันทึก กรุณาโหลดข้อมูลล่าสุด', 409);
    return json({ ok: true, status: body.status, auditId: id });
  }
  if (request.method === 'GET' && path === '/api/admin/export') {
    const days = Number(url.searchParams.get('days') || 7);
    requireValue(Number.isSafeInteger(days) && days >= 1 && days <= 30, 'INVALID_RANGE', 'ส่งออกได้ 1–30 วัน');
    const rows = await repository.all(`SELECT day,COUNT(*) AS active,SUM(commands) AS commands,SUM(waves) AS waves,
      SUM(money_earned) AS money_earned,SUM(money_spent) AS money_spent,SUM(client_batches) AS client_batches
      FROM analytics_daily WHERE day>=? GROUP BY day ORDER BY day`, new Date(now - (days - 1) * 86400000).toISOString().slice(0, 10));
    const keys = ['day', 'active', 'commands', 'waves', 'money_earned', 'money_spent', 'client_batches'];
    return new Response([keys.join(','), ...rows.map(row => keys.map(key => row[key] ?? 0).join(','))].join('\n'),
      { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="zvt-statistics.csv"' } });
  }
  throw new ApiError('NOT_FOUND', 'ไม่พบคำสั่งผู้ดูแลนี้', 404);
}
