-- Additive cosmetic commerce ledger. No player balances or existing rows change.
CREATE TABLE IF NOT EXISTS purchase_intents (
  id TEXT PRIMARY KEY,
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  product_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  provider TEXT NOT NULL CHECK(provider='stripe'),
  mode TEXT NOT NULL CHECK(mode IN ('TEST','LIVE')),
  price_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
  status TEXT NOT NULL CHECK(status IN ('pending','ready','fulfilled','revoked','expired','review')),
  provider_session_id TEXT UNIQUE,
  provider_payment_intent_id TEXT UNIQUE,
  checkout_url TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(player_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS purchase_intents_player ON purchase_intents(player_id,created_at);
CREATE INDEX IF NOT EXISTS purchase_intents_expiry ON purchase_intents(status,expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_intents_active_product ON purchase_intents(player_id,product_id) WHERE status IN ('pending','ready');
CREATE TABLE IF NOT EXISTS commerce_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK(provider='stripe'),
  intent_id TEXT REFERENCES purchase_intents(id),
  event_type TEXT NOT NULL,
  outcome TEXT NOT NULL,
  processed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS commerce_personalization (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  frame_product_id TEXT,
  badge_product_id TEXT,
  updated_at INTEGER NOT NULL
);
