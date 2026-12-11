-- Additive foundation. D1 applies migration files transactionally. Never reset
-- this database when deploying game code or changing balance versions.
PRAGMA foreign_keys = ON;

CREATE TABLE players (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 16),
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
  role TEXT NOT NULL DEFAULT 'player' CHECK(role IN ('player','admin'))
);
CREATE INDEX players_created ON players(created_at, id);
CREATE INDEX players_name ON players(display_name, id);

CREATE TABLE auth_identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(provider, subject)
);
CREATE INDEX identities_player ON auth_identities(player_id);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX sessions_player ON sessions(player_id, expires_at);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE auth_nonces (
  nonce_hash TEXT PRIMARY KEY,
  csrf_hash TEXT NOT NULL,
  address_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_by TEXT UNIQUE
);
CREATE INDEX auth_nonces_address ON auth_nonces(address_key, created_at);
CREATE INDEX auth_nonces_expiry ON auth_nonces(expires_at);
CREATE INDEX auth_nonces_created ON auth_nonces(created_at);

CREATE TABLE quota_counters (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  last_event TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX quota_counters_expiry ON quota_counters(expires_at);

-- Wallet, inventory, modules, teams, blueprints, dailies, achievements,
-- prestige and challenge progress are one atomic, versioned aggregate.
CREATE TABLE player_state (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version >= 1),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  state_json TEXT NOT NULL CHECK(json_valid(state_json) AND length(state_json) <= 262144),
  updated_at INTEGER NOT NULL
);

CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  intent_hash TEXT NOT NULL,
  command TEXT NOT NULL,
  base_revision INTEGER NOT NULL,
  result_revision INTEGER NOT NULL,
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  created_at INTEGER NOT NULL,
  UNIQUE(player_id, idempotency_key),
  UNIQUE(player_id, result_revision)
);
CREATE INDEX transactions_history ON transactions(player_id, created_at DESC, id);
CREATE INDEX transactions_expiry ON transactions(created_at);

CREATE TABLE battle_sessions (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  owner_session_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','completed','abandoned','expired')),
  ruleset_version TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
  checkpoint_json TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  completed_at INTEGER,
  transaction_id TEXT REFERENCES transactions(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX one_active_battle ON battle_sessions(player_id) WHERE status = 'active';
CREATE INDEX battles_history ON battle_sessions(player_id, created_at DESC);
CREATE INDEX battles_expiry ON battle_sessions(expires_at);

CREATE TABLE advertisement_claims (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  placement_id TEXT NOT NULL,
  reward_json TEXT NOT NULL CHECK(json_valid(reward_json)),
  day TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 3),
  mode TEXT NOT NULL CHECK(mode IN ('TEST','LIVE')),
  status TEXT NOT NULL CHECK(status IN ('pending','completed','expired','rejected')),
  provider_verification TEXT NOT NULL DEFAULT 'unverified',
  provider_event_id TEXT UNIQUE,
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE(player_id, day, ordinal),
  UNIQUE(player_id, idempotency_key)
);
CREATE INDEX ad_claims_expiry ON advertisement_claims(expires_at);

CREATE TABLE leaderboard (
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  score INTEGER NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(category, player_id)
);
CREATE INDEX leaderboard_rank ON leaderboard(category, verified, score DESC, player_id);

CREATE TABLE analytics_daily (
  day TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  commands INTEGER NOT NULL DEFAULT 0,
  waves INTEGER NOT NULL DEFAULT 0,
  money_earned INTEGER NOT NULL DEFAULT 0,
  money_spent INTEGER NOT NULL DEFAULT 0,
  diamonds_earned INTEGER NOT NULL DEFAULT 0,
  diamonds_spent INTEGER NOT NULL DEFAULT 0,
  client_batches INTEGER NOT NULL DEFAULT 0,
  last_client_batch_at INTEGER NOT NULL DEFAULT 0,
  client_events_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(client_events_json)),
  last_active_at INTEGER NOT NULL,
  PRIMARY KEY(day, player_id)
);
CREATE INDEX analytics_player ON analytics_daily(player_id, day);

CREATE TABLE game_configuration (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  revision INTEGER NOT NULL DEFAULT 0,
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  updated_at INTEGER NOT NULL
);
INSERT INTO game_configuration(id, value_json, updated_at) VALUES (1, '{"maintenance":false,"registrationOpen":true,"budgetLevel":"normal","adsMode":"OFF","adDailyLimit":3,"placements":{"daily_reward_bonus":false,"wave_reward_bonus":false,"shop_free_reward":false,"return_to_base":false}}', 0);

CREATE TABLE admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  target_id TEXT,
  details_json TEXT NOT NULL CHECK(json_valid(details_json)),
  created_at INTEGER NOT NULL
);
CREATE INDEX admin_audit_time ON admin_audit_logs(created_at DESC);

CREATE TABLE purchase_entitlements (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_transaction_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','revoked')),
  granted_at INTEGER NOT NULL,
  UNIQUE(provider, provider_transaction_id)
);
CREATE INDEX entitlements_player ON purchase_entitlements(player_id);

CREATE TABLE payment_transactions (
  id TEXT PRIMARY KEY,
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  provider_transaction_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  status TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK(amount_minor >= 0),
  created_at INTEGER NOT NULL,
  UNIQUE(provider, provider_transaction_id)
);

CREATE TABLE operations_state (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  updated_at INTEGER NOT NULL
);
