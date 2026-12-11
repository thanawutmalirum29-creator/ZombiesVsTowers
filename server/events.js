// Public, presentation-only announcement feed. Scheduling and mutations belong
// exclusively to the separate owner control Worker.
export async function publicEvents(repository, now) {
  if (!repository) return { events: [], serverTime: now };
  const rows = await repository.all(`SELECT id,revision,title,body,severity,starts_at,ends_at FROM game_events
    WHERE status='published' AND ends_at>? AND starts_at<=? ORDER BY ends_at,id LIMIT 5`, now, now);
  return { events: rows.map(row => ({ id: row.id, revision: row.revision, type: 'announcement', title: row.title,
    body: row.body, severity: row.severity, startsAt: row.starts_at, endsAt: row.ends_at })), serverTime: now };
}
