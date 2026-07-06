// Swing Scout storage helpers. Uses better-sqlite3 directly (same pattern as
// the rest of storage.ts) rather than Drizzle for hot-path parity.
//
// This module is deliberately self-contained so the swing feature can be
// pulled out of Jarvis without cross-cutting cleanup.

import Database from "better-sqlite3";
import { resolveDbPath } from "../db";
import type {
  SwingPosition,
  InsertSwingPosition,
  UpdateSwingPosition,
  SwingBriefing,
  SwingBriefingPayload,
  SwingScanCandidate,
} from "@shared/schema";

const db = new Database(resolveDbPath());
db.pragma("journal_mode = WAL");

// ── Row mapping ──────────────────────────────────────────────────────────
// SQLite returns snake_case; the app uses camelCase.
type PositionRow = {
  id: number; ticker: string; setup: string; status: string;
  opened_at: string; closed_at: string | null;
  entry_price: number; planned_entry: number | null;
  stop: number; target: number; shares: number; risk_dollars: number;
  earnings_date: string | null; hard_exit_by: string | null;
  exit_price: number | null; exit_reason: string | null;
  pnl_dollars: number | null; pnl_pct: number | null;
  notes: string | null; created_at: string; updated_at: string;
};

function mapPositionRow(r: PositionRow): SwingPosition {
  return {
    id: r.id,
    ticker: r.ticker,
    setup: r.setup,
    status: r.status as SwingPosition["status"],
    openedAt: r.opened_at,
    closedAt: r.closed_at,
    entryPrice: r.entry_price,
    plannedEntry: r.planned_entry,
    stop: r.stop,
    target: r.target,
    shares: r.shares,
    riskDollars: r.risk_dollars,
    earningsDate: r.earnings_date,
    hardExitBy: r.hard_exit_by,
    exitPrice: r.exit_price,
    exitReason: r.exit_reason as SwingPosition["exitReason"],
    pnlDollars: r.pnl_dollars,
    pnlPct: r.pnl_pct,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ── Positions ────────────────────────────────────────────────────────────

export function listPositions(status?: string): SwingPosition[] {
  const sql = status
    ? "SELECT * FROM swing_positions WHERE status = ? ORDER BY opened_at DESC, id DESC"
    : "SELECT * FROM swing_positions ORDER BY opened_at DESC, id DESC";
  const rows = status
    ? (db.prepare(sql).all(status) as PositionRow[])
    : (db.prepare(sql).all() as PositionRow[]);
  return rows.map(mapPositionRow);
}

export function getPosition(id: number): SwingPosition | null {
  const row = db.prepare("SELECT * FROM swing_positions WHERE id = ?").get(id) as PositionRow | undefined;
  return row ? mapPositionRow(row) : null;
}

export function insertPosition(p: InsertSwingPosition): SwingPosition {
  const stmt = db.prepare(`
    INSERT INTO swing_positions (
      ticker, setup, status, opened_at, closed_at,
      entry_price, planned_entry, stop, target, shares, risk_dollars,
      earnings_date, hard_exit_by, exit_price, exit_reason,
      pnl_dollars, pnl_pct, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    p.ticker, p.setup, p.status ?? "open", p.openedAt, p.closedAt ?? null,
    p.entryPrice, p.plannedEntry ?? null, p.stop, p.target, p.shares, p.riskDollars,
    p.earningsDate ?? null, p.hardExitBy ?? null, p.exitPrice ?? null, p.exitReason ?? null,
    p.pnlDollars ?? null, p.pnlPct ?? null, p.notes ?? null,
  );
  return getPosition(Number(info.lastInsertRowid))!;
}

export function updatePosition(id: number, patch: UpdateSwingPosition): SwingPosition | null {
  const existing = getPosition(id);
  if (!existing) return null;

  const fieldMap: Record<string, string> = {
    status: "status",
    entryPrice: "entry_price",
    stop: "stop",
    target: "target",
    shares: "shares",
    closedAt: "closed_at",
    exitPrice: "exit_price",
    exitReason: "exit_reason",
    pnlDollars: "pnl_dollars",
    pnlPct: "pnl_pct",
    notes: "notes",
    earningsDate: "earnings_date",
    hardExitBy: "hard_exit_by",
  };

  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const [k, col] of Object.entries(fieldMap)) {
    if (k in patch) {
      sets.push(`${col} = ?`);
      vals.push((patch as Record<string, unknown>)[k]);
    }
  }
  if (sets.length === 0) return existing;
  sets.push("updated_at = CURRENT_TIMESTAMP");
  vals.push(id);
  db.prepare(`UPDATE swing_positions SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
  return getPosition(id);
}

export function deletePosition(id: number): boolean {
  const info = db.prepare("DELETE FROM swing_positions WHERE id = ?").run(id);
  return info.changes > 0;
}

// ── Briefings ────────────────────────────────────────────────────────────

type BriefingRow = {
  id: number; date: string; generated_at: string;
  payload_json: string; summary_md: string;
};

function mapBriefingRow(r: BriefingRow): SwingBriefing {
  return {
    id: r.id,
    date: r.date,
    generatedAt: r.generated_at,
    payloadJson: r.payload_json,
    summaryMd: r.summary_md,
  };
}

export function listBriefings(limit = 30): SwingBriefing[] {
  const rows = db
    .prepare("SELECT * FROM swing_briefings ORDER BY date DESC LIMIT ?")
    .all(limit) as BriefingRow[];
  return rows.map(mapBriefingRow);
}

export function getBriefing(id: number): SwingBriefing | null {
  const row = db.prepare("SELECT * FROM swing_briefings WHERE id = ?").get(id) as BriefingRow | undefined;
  return row ? mapBriefingRow(row) : null;
}

export function getBriefingByDate(date: string): SwingBriefing | null {
  const row = db.prepare("SELECT * FROM swing_briefings WHERE date = ?").get(date) as BriefingRow | undefined;
  return row ? mapBriefingRow(row) : null;
}

export function upsertBriefing(
  date: string,
  payload: SwingBriefingPayload,
  summaryMd: string,
  candidates: Omit<SwingScanCandidate, "id" | "briefingId">[],
): SwingBriefing {
  const payloadJson = JSON.stringify(payload);
  const tx = db.transaction(() => {
    const existing = getBriefingByDate(date);
    let briefingId: number;
    if (existing) {
      db.prepare(
        "UPDATE swing_briefings SET payload_json = ?, summary_md = ?, generated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(payloadJson, summaryMd, existing.id);
      briefingId = existing.id;
      db.prepare("DELETE FROM swing_scan_candidates WHERE briefing_id = ?").run(briefingId);
    } else {
      const info = db.prepare(
        "INSERT INTO swing_briefings (date, payload_json, summary_md) VALUES (?, ?, ?)"
      ).run(date, payloadJson, summaryMd);
      briefingId = Number(info.lastInsertRowid);
    }
    if (candidates.length > 0) {
      const insertCand = db.prepare(`
        INSERT INTO swing_scan_candidates (
          briefing_id, ticker, setup, scan_date, close,
          suggested_entry, suggested_stop, suggested_target,
          rsi14, atr14, ema20, dist_from_52wh_pct,
          vol_surge_x, dollar_vol_m, tightness,
          earnings_date, waiting_for
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const c of candidates) {
        insertCand.run(
          briefingId, c.ticker, c.setup, c.scanDate, c.close,
          c.suggestedEntry, c.suggestedStop, c.suggestedTarget,
          c.rsi14, c.atr14, c.ema20, c.distFrom52whPct,
          c.volSurgeX, c.dollarVolM, c.tightness,
          c.earningsDate, c.waitingFor,
        );
      }
    }
    return briefingId;
  });
  const id = tx();
  return getBriefing(id)!;
}

// ── Candidates ───────────────────────────────────────────────────────────

type CandRow = {
  id: number; briefing_id: number; ticker: string; setup: string;
  scan_date: string; close: number;
  suggested_entry: number; suggested_stop: number; suggested_target: number;
  rsi14: number | null; atr14: number | null; ema20: number | null;
  dist_from_52wh_pct: number | null; vol_surge_x: number | null;
  dollar_vol_m: number | null; tightness: number | null;
  earnings_date: string | null; waiting_for: string | null;
};

function mapCandRow(r: CandRow): SwingScanCandidate {
  return {
    id: r.id,
    briefingId: r.briefing_id,
    ticker: r.ticker,
    setup: r.setup,
    scanDate: r.scan_date,
    close: r.close,
    suggestedEntry: r.suggested_entry,
    suggestedStop: r.suggested_stop,
    suggestedTarget: r.suggested_target,
    rsi14: r.rsi14,
    atr14: r.atr14,
    ema20: r.ema20,
    distFrom52whPct: r.dist_from_52wh_pct,
    volSurgeX: r.vol_surge_x,
    dollarVolM: r.dollar_vol_m,
    tightness: r.tightness,
    earningsDate: r.earnings_date,
    waitingFor: r.waiting_for,
  };
}

export function candidatesForBriefing(briefingId: number): SwingScanCandidate[] {
  const rows = db
    .prepare("SELECT * FROM swing_scan_candidates WHERE briefing_id = ? ORDER BY tightness ASC")
    .all(briefingId) as CandRow[];
  return rows.map(mapCandRow);
}
