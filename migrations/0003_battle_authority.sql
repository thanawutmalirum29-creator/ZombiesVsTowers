-- Authoritative replay rows are distinguishable from the original lifecycle
-- prototypes. Existing rows are not upgraded into verified battles or scores.
ALTER TABLE battle_sessions ADD COLUMN authority_version TEXT NOT NULL DEFAULT 'unverified';
ALTER TABLE battle_sessions ADD COLUMN account_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE battle_sessions ADD COLUMN ownership_epoch INTEGER NOT NULL DEFAULT 1;
-- Keep the verified result's identifier and compact proof after bulky replay
-- snapshots expire. A snapshot purge must not erase a legitimate ranking.
ALTER TABLE leaderboard ADD COLUMN battle_id TEXT;
ALTER TABLE leaderboard ADD COLUMN detail_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(detail_json));
CREATE INDEX battles_session_active ON battle_sessions(owner_session_hash, status);
CREATE INDEX battles_transaction ON battle_sessions(transaction_id);
UPDATE game_configuration SET value_json=json_set(value_json,'$.battlesEnabled',json('false'),'$.leaderboardEnabled',json('false')) WHERE id=1;
-- Staging-only measurements have no account/reward/leaderboard foreign state.
CREATE TABLE battle_verification_runs (
  id TEXT PRIMARY KEY,
  owner_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  scenario TEXT NOT NULL,
  sequence INTEGER NOT NULL DEFAULT 0,
  state_json TEXT NOT NULL CHECK(json_valid(state_json) AND length(state_json)<=786432),
  last_key TEXT NOT NULL,
  last_intent TEXT NOT NULL,
  last_result_json TEXT NOT NULL CHECK(json_valid(last_result_json)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX battle_verification_owner ON battle_verification_runs(owner_player_id,created_at);
CREATE INDEX battle_verification_expiry ON battle_verification_runs(expires_at);
