import { ApiError, requireValue } from './errors.js';
import { dayOf, activeSessionSql, activeSessionArgs } from './repository.js';
import { onlyKeys } from './security.js';

export const CLIENT_EVENTS = new Set(['tutorial_started', 'tutorial_completed', 'session_seconds', 'base_opened', 'wave_preview',
  'ad_opportunity', 'ad_opt_in', 'ad_no_fill', 'ad_impression', 'ad_completed', 'ad_error']);

export async function recordClientEvents(body, { repository, auth, now }) {
  onlyKeys(body, ['events']);
  requireValue(Array.isArray(body.events) && body.events.length > 0 && body.events.length <= 20, 'INVALID_ANALYTICS', 'ข้อมูลสถิติไม่ถูกต้อง');
  const additions = {};
  for (const event of body.events) {
    requireValue(event && typeof event === 'object' && !Array.isArray(event), 'INVALID_ANALYTICS', 'ข้อมูลสถิติไม่ถูกต้อง');
    onlyKeys(event, ['name', 'count']);
    requireValue(CLIENT_EVENTS.has(event.name) && Number.isSafeInteger(event.count) && event.count >= 1 && event.count <= (event.name === 'session_seconds' ? 300 : 20),
      'INVALID_ANALYTICS', 'ชนิดหรือจำนวนสถิติไม่ถูกต้อง');
    additions[event.name] = Math.min(event.name === 'session_seconds' ? 300 : 20, (additions[event.name] || 0) + event.count);
  }
  // One batch per minute/account. Updates sum counters in SQL, not an unsafe
  // JavaScript read-modify-write. Client data never changes player progression.
  const columns = [...CLIENT_EVENTS];
  const expression = 'json_object(' + columns.map(name => `'${name}',MIN(100000,COALESCE(json_extract(client_events_json,'$.${name}'),0)+?)`).join(',') + ')';
  const day = dayOf(now);
  await repository.batch([
    repository.statement(`INSERT INTO analytics_daily(day,player_id,last_active_at) SELECT ?,?,0 WHERE ${activeSessionSql} ON CONFLICT(day,player_id) DO NOTHING`, day, auth.player_id, ...activeSessionArgs(auth, now)),
    repository.statement(`UPDATE analytics_daily SET client_events_json=${expression},client_batches=client_batches+1,last_active_at=?,last_client_batch_at=?
      WHERE day=? AND player_id=? AND (client_batches=0 OR last_client_batch_at<=?) AND client_batches<240 AND ${activeSessionSql}`,
    ...columns.map(name => additions[name] || 0), now, now, day, auth.player_id, now - 60000, ...activeSessionArgs(auth, now)),
  ]).then(results => {
    if (!results[1].meta.changes) throw new ApiError('ANALYTICS_THROTTLED', 'รวบรวมสถิติไว้ส่งในชุดถัดไป', 429);
  });
  return { accepted: true, trust: 'client_reported', economicEffect: false };
}

export async function overview(repository, now) {
  const day = dayOf(now), week = dayOf(now - 6 * 86400000), month = dayOf(now - 29 * 86400000);
  const [activity, newPlayers, today, cohortRows, backup] = await Promise.all([
    repository.first(`SELECT COUNT(DISTINCT CASE WHEN a.day=? THEN a.player_id END) AS dau,
      COUNT(DISTINCT CASE WHEN a.day>=? THEN a.player_id END) AS wau,COUNT(DISTINCT a.player_id) AS mau,
      COUNT(DISTINCT CASE WHEN a.day=? AND p.created_at<? THEN a.player_id END) AS returningPlayers
      FROM analytics_daily a JOIN players p ON p.id=a.player_id WHERE a.day>=?`, day, week, day, Date.parse(day + 'T00:00:00Z'), month),
    repository.first("SELECT COALESCE((SELECT count FROM quota_counters WHERE key=?),0) AS count", 'signup:' + day),
    repository.first(`SELECT COUNT(*) AS active,SUM(commands) AS commands,SUM(waves) AS waves,SUM(money_earned) AS moneyEarned,
      SUM(money_spent) AS moneySpent,SUM(diamonds_earned) AS diamondsEarned,SUM(diamonds_spent) AS diamondsSpent,
      SUM(client_batches) AS clientBatches FROM analytics_daily WHERE day=?`, day),
    Promise.all([1, 7, 30].map(async offset => {
      const cohortDay = dayOf(now - offset * 86400000), start = Date.parse(cohortDay + 'T00:00:00Z');
      const row = await repository.first(`SELECT COUNT(*) AS cohort,SUM(CASE WHEN EXISTS(SELECT 1 FROM analytics_daily a WHERE a.player_id=p.id AND a.day=?) THEN 1 ELSE 0 END) AS returned
        FROM players p WHERE p.created_at>=? AND p.created_at<?`, day, start, start + 86400000);
      return { day: offset, cohortDay, cohort: row.cohort, returned: row.returned || 0, rate: row.cohort ? (row.returned || 0) / row.cohort : null };
    })),
    repository.first("SELECT value_json,updated_at FROM operations_state WHERE key='last_backup'"),
  ]);
  const adCounts = await repository.all(`SELECT mode,status,provider_verification,COUNT(*) AS count FROM advertisement_claims WHERE day=? GROUP BY mode,status,provider_verification`, day);
  return { asOf: now, source: 'server_database', day, activity, newPlayers: newPlayers.count,
    returningPlayers: activity.returningPlayers || 0, economy: today, retention: cohortRows,
    advertisements: { claims: adCounts, confirmedRevenue: null, currency: null, note: 'ยังไม่ได้เชื่อมรายงานรายได้ของผู้ให้บริการ' },
    platform: { workerRequests: null, rowsRead: null, rowsWritten: null, cpu: null, latency: null, errors: null,
      note: 'ยังไม่ได้เชื่อม Metrics API ดูค่าจริงใน Cloudflare Dashboard ข้อมูลอาจล่าช้า' },
    backup: backup ? { ...JSON.parse(backup.value_json), asOf: backup.updated_at } : { verified: false, note: 'ยังไม่มีหลักฐานการสำรองและกู้คืนบน Cloudflare' },
    clientMetrics: { trust: 'client_reported', note: 'สถิติจากเบราว์เซอร์ไม่ใช้ยืนยันผลต่อสู้หรือรายได้' } };
}
