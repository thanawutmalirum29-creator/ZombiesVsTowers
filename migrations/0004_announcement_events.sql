-- Presentation-only announcements. No balance, rewards, account saves or
-- battle gates are stored here. Cancelled and expired records are retained.
CREATE TABLE game_events (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK(revision >= 1),
  type TEXT NOT NULL DEFAULT 'announcement' CHECK(type = 'announcement'),
  status TEXT NOT NULL CHECK(status IN ('draft','published','cancelled')),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 1500),
  severity TEXT NOT NULL CHECK(severity IN ('info','warning')),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL CHECK(ends_at > starts_at),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX game_events_public ON game_events(status,ends_at,id);
CREATE INDEX game_events_created ON game_events(created_at DESC,id DESC);
