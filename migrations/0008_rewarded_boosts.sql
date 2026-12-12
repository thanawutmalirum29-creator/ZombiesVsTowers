-- Additive preparation. No account, wallet or existing reward is changed.
-- There is deliberately no foreign key from claim_id to short-lived ad claims:
-- the bounded claim cleanup must not erase a granted, still usable benefit.
CREATE TABLE rewarded_boosts (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  claim_id TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  offer_id TEXT NOT NULL CHECK(offer_id IN ('speed_x3_5m','attack_10_1wave','shield_10_1wave')),
  status TEXT NOT NULL CHECK(status IN ('ready','reserved','consumed','expired','revoked')),
  remaining_units INTEGER NOT NULL CHECK(remaining_units BETWEEN 0 AND 108000),
  remaining_waves INTEGER NOT NULL CHECK(remaining_waves BETWEEN 0 AND 1),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  battle_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(provider, provider_event_id),
  CHECK((offer_id='speed_x3_5m' AND remaining_waves=0) OR
        (offer_id!='speed_x3_5m' AND remaining_units=0))
);
CREATE UNIQUE INDEX one_active_rewarded_boost ON rewarded_boosts(player_id) WHERE status IN ('ready','reserved');
CREATE INDEX rewarded_boosts_player ON rewarded_boosts(player_id, created_at DESC);
CREATE INDEX rewarded_boosts_expiry ON rewarded_boosts(expires_at);
