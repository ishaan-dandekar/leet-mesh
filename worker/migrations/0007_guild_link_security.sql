-- Outstanding codes from the old scheme can be regenerated from the Discord panel.
DROP TABLE link_codes;

CREATE TABLE link_codes (
  code_hash TEXT PRIMARY KEY NOT NULL,
  discord_user_id TEXT NOT NULL UNIQUE,
  guild_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  claim_id TEXT
);

CREATE INDEX idx_link_codes_expires_at ON link_codes(expires_at);
CREATE INDEX idx_users_leetcode_username_nocase ON users(leetcode_username COLLATE NOCASE);

CREATE TABLE link_credentials (
  discord_user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(discord_user_id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,
  heartbeat_token_hash TEXT NOT NULL UNIQUE,
  heartbeat_expires_at INTEGER NOT NULL,
  unlink_token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- Existing link_tokens rows are consumed during legacy unlink or credential upgrade.
CREATE TRIGGER delete_link_state AFTER DELETE ON users
BEGIN
  DELETE FROM link_tokens WHERE discord_user_id = OLD.discord_user_id;
  DELETE FROM link_codes WHERE discord_user_id = OLD.discord_user_id;
  DELETE FROM activity WHERE discord_user_id = OLD.discord_user_id;
END;

CREATE TABLE discord_interactions (
  id TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  nonce TEXT NOT NULL
);

CREATE INDEX idx_discord_interactions_expires_at ON discord_interactions(expires_at);

CREATE TABLE link_claim_rate_limits (
  window_start INTEGER NOT NULL,
  bucket TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY (window_start, bucket)
);
