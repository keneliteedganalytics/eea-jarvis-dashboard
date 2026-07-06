-- Swing Scout module — new tables for stock swing-trading positions,
-- daily scanner briefings, and the historical scan output.
--
-- Isolated from the horse-racing tables; no foreign keys back to cards/races.
-- Server bootstrap creates these idempotently (server/db.ts). This file
-- documents the shape.

CREATE TABLE IF NOT EXISTS swing_positions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ticker        TEXT NOT NULL,
  setup         TEXT NOT NULL,                    -- "A" | "B" | "A-cusp"
  status        TEXT NOT NULL DEFAULT 'open',     -- "open" | "closed" | "cancelled" | "watch"
  opened_at     TEXT NOT NULL,                    -- ISO date the position was entered
  closed_at     TEXT,                             -- ISO date exited (null if open)
  entry_price   REAL NOT NULL,                    -- actual fill
  planned_entry REAL,                             -- what the scanner suggested
  stop          REAL NOT NULL,
  target        REAL NOT NULL,
  shares        INTEGER NOT NULL,
  risk_dollars  REAL NOT NULL,
  earnings_date TEXT,                             -- YYYY-MM-DD, null if none upcoming
  hard_exit_by  TEXT,                             -- YYYY-MM-DD; the day before earnings we must exit
  exit_price    REAL,                             -- fill on close
  exit_reason   TEXT,                             -- "target" | "stop" | "earnings" | "manual"
  pnl_dollars   REAL,                             -- shares * (exit_price - entry_price)
  pnl_pct       REAL,
  notes         TEXT,
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_swing_positions_status ON swing_positions(status);
CREATE INDEX IF NOT EXISTS idx_swing_positions_ticker ON swing_positions(ticker);

-- One row per daily briefing run. Payload is the full JSON snapshot
-- (open positions + new signals + cusps) so we can replay any past day.
CREATE TABLE IF NOT EXISTS swing_briefings (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  date         TEXT NOT NULL UNIQUE,              -- YYYY-MM-DD (ET calendar day)
  generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  payload_json TEXT NOT NULL,                     -- structured JSON snapshot
  summary_md   TEXT NOT NULL                      -- markdown body ready for email
);

CREATE INDEX IF NOT EXISTS idx_swing_briefings_date ON swing_briefings(date DESC);

-- One row per scanner candidate per scan run. Lets us track how a cusp
-- evolved day-over-day (RSI drift, distance from stop, etc.).
CREATE TABLE IF NOT EXISTS swing_scan_candidates (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  briefing_id           INTEGER NOT NULL REFERENCES swing_briefings(id) ON DELETE CASCADE,
  ticker                TEXT NOT NULL,
  setup                 TEXT NOT NULL,            -- "A" | "B" | "A-cusp"
  scan_date             TEXT NOT NULL,            -- YYYY-MM-DD (bar the scanner evaluated)
  close                 REAL NOT NULL,
  suggested_entry       REAL NOT NULL,
  suggested_stop        REAL NOT NULL,
  suggested_target      REAL NOT NULL,
  rsi14                 REAL,
  atr14                 REAL,
  ema20                 REAL,
  dist_from_52wh_pct    REAL,
  vol_surge_x           REAL,
  dollar_vol_m          REAL,
  tightness             REAL,
  earnings_date         TEXT,
  waiting_for           TEXT
);

CREATE INDEX IF NOT EXISTS idx_swing_scan_candidates_briefing ON swing_scan_candidates(briefing_id);
CREATE INDEX IF NOT EXISTS idx_swing_scan_candidates_ticker ON swing_scan_candidates(ticker);
