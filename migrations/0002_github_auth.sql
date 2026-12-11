-- Additive GitHub OAuth state. Existing Google identities and player IDs stay
-- unchanged. No provider access token, refresh token or email is persisted.
CREATE TABLE oauth_requests (
  state_hash TEXT PRIMARY KEY REFERENCES auth_nonces(nonce_hash) ON DELETE CASCADE,
  binding_hash TEXT NOT NULL UNIQUE,
  code_verifier TEXT CHECK(code_verifier IS NULL OR length(code_verifier) BETWEEN 43 AND 128),
  redirect_uri TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND length(result_json) <= 4096))
);
CREATE INDEX oauth_requests_expiry ON oauth_requests(expires_at);
