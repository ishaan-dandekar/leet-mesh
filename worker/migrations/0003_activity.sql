CREATE TABLE IF NOT EXISTS activity (
  discord_user_id TEXT PRIMARY KEY,
  leetcode_username TEXT NOT NULL,
  problem_slug TEXT NOT NULL,
  problem_title TEXT NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_last_seen
  ON activity(last_seen);
