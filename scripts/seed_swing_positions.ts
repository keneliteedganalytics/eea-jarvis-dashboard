// One-shot seed: insert the week of 2026-07-06 initial 6 swing positions.
//
// Idempotent: skips inserts if a row already exists for the same ticker+opened_at.
// Run with: `npx tsx scripts/seed_swing_positions.ts`
//
// Fills (per Ken's confirmation on 2026-07-06):
//   Placeholder — using planned entry prices from the scanner card.
//   If actual fills differ, update via PATCH /api/swing/positions/:id or edit here.

import Database from "better-sqlite3";
import { resolveDbPath } from "../server/db";

const db = new Database(resolveDbPath());

interface SeedPosition {
  ticker: string;
  setup: string;
  status: "open";
  openedAt: string;
  entryPrice: number;
  plannedEntry: number;
  stop: number;
  target: number;
  shares: number;
  riskDollars: number;
  earningsDate: string | null;
  hardExitBy: string | null;
  notes: string;
}

// Bankroll $150K · 0.75% risk · 20% position cap · Week of 2026-07-06
const OPEN_DATE = "2026-07-06";

const positions: SeedPosition[] = [
  {
    ticker: "AAPL", setup: "A", status: "open", openedAt: OPEN_DATE,
    entryPrice: 308.63, plannedEntry: 308.63,
    stop: 272.38, target: 381.13,
    shares: 31, riskDollars: 1124,
    earningsDate: "2026-07-30", hardExitBy: "2026-07-28",
    notes: "Setup A breakout fired 7/2 on 1.33x ADV50. Exit before 7/30 earnings.",
  },
  {
    ticker: "LIN", setup: "A", status: "open", openedAt: OPEN_DATE,
    entryPrice: 546.64, plannedEntry: 546.64,
    stop: 504.25, target: 592.16,
    shares: 26, riskDollars: 1102,
    earningsDate: "2026-07-31", hardExitBy: "2026-07-28",
    notes: "Setup A 52wH breakout fired 7/1. Tight risk. Exit before 7/31 earnings.",
  },
  {
    ticker: "MU", setup: "A-cusp", status: "open", openedAt: OPEN_DATE,
    entryPrice: 975.56, plannedEntry: 975.56,
    stop: 945.53, target: 1035.62,
    shares: 30, riskDollars: 901,
    earningsDate: "2026-09-22", hardExitBy: null,
    notes: "Capped at 20% of bankroll. Tightest cusp in universe. Full earnings runway.",
  },
  {
    ticker: "CSCO", setup: "A-cusp", status: "open", openedAt: OPEN_DATE,
    entryPrice: 112.69, plannedEntry: 112.69,
    stop: 111.34, target: 115.39,
    shares: 266, riskDollars: 359,
    earningsDate: "2026-08-12", hardExitBy: null,
    notes: "Capped at 20%. Low ATR, quick trade. Target 2.4% away.",
  },
  {
    ticker: "CAT", setup: "A-cusp", status: "open", openedAt: OPEN_DATE,
    entryPrice: 963.53, plannedEntry: 963.53,
    stop: 944.04, target: 1002.52,
    shares: 31, riskDollars: 604,
    earningsDate: "2026-08-04", hardExitBy: "2026-08-01",
    notes: "Capped at 20%. Non-tech diversifier. Hard exit before 8/4 earnings.",
  },
  {
    ticker: "MRVL", setup: "A-cusp", status: "open", openedAt: OPEN_DATE,
    entryPrice: 245.29, plannedEntry: 245.29,
    stop: 236.01, target: 263.84,
    shares: 121, riskDollars: 1123,
    earningsDate: "2026-08-27", hardExitBy: null,
    notes: "Higher-beta swing. Full runway to earnings.",
  },
];

const existing = db.prepare(
  "SELECT ticker FROM swing_positions WHERE opened_at = ?"
).all(OPEN_DATE) as { ticker: string }[];
const existingSet = new Set(existing.map(r => r.ticker));

const insert = db.prepare(`
  INSERT INTO swing_positions (
    ticker, setup, status, opened_at,
    entry_price, planned_entry, stop, target, shares, risk_dollars,
    earnings_date, hard_exit_by, notes
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

let inserted = 0;
for (const p of positions) {
  if (existingSet.has(p.ticker)) {
    console.log(`[seed] skip ${p.ticker} (already exists for ${OPEN_DATE})`);
    continue;
  }
  insert.run(
    p.ticker, p.setup, p.status, p.openedAt,
    p.entryPrice, p.plannedEntry, p.stop, p.target, p.shares, p.riskDollars,
    p.earningsDate, p.hardExitBy, p.notes,
  );
  inserted++;
  console.log(`[seed] +${p.ticker} shares=${p.shares} entry=${p.entryPrice}`);
}
console.log(`[seed] inserted ${inserted}/${positions.length} positions.`);
