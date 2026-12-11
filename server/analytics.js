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
