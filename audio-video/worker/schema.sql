PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  view TEXT NOT NULL CHECK (view IN ('physical', 'logical', 'device', 'general')),
  target_type TEXT NOT NULL CHECK (target_type IN ('placement', 'device', 'software', 'connection', 'zone', 'passive', 'spot', 'general')),
  target_id TEXT,
  fallback_device_id TEXT,
  zone_id TEXT,
  x REAL,
  y REAL,
  snapshot TEXT NOT NULL,
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  commit_sha TEXT,
  config_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT
);

CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_threads_status_created ON threads(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_replies_thread_id ON replies(thread_id, id ASC);
CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON rate_limits(reset_at);
