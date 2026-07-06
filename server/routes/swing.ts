// Swing Scout API routes — stock swing-trading positions and daily briefings.
//
//   GET    /api/swing/positions                 List positions (?status=open|closed|watch)
//   POST   /api/swing/positions                 Create a position
//   GET    /api/swing/positions/:id             Get one
//   PATCH  /api/swing/positions/:id             Update fields (close, adjust, etc.)
//   DELETE /api/swing/positions/:id             Delete
//   POST   /api/swing/positions/:id/close       Convenience close: sets status=closed
//                                               and computes pnl_dollars / pnl_pct
//
//   GET    /api/swing/briefings                 List last N briefings (?limit=30)
//   GET    /api/swing/briefings/latest          Most recent briefing
//   GET    /api/swing/briefings/:date           By YYYY-MM-DD, or numeric id
//   POST   /api/swing/briefings                 Ingest a briefing from the scanner
//                                               (payload + candidates, upserted by date)
//
// The scanner is a Perplexity scheduled task that computes fresh signals from
// OHLCV each morning and POSTs the briefing here — Jarvis renders it at /swing.

import { Router } from "express";
import { z } from "zod";
import {
  insertSwingPositionSchema,
  updateSwingPositionSchema,
  type SwingBriefingPayload,
} from "@shared/schema";
import {
  listPositions,
  getPosition,
  insertPosition,
  updatePosition,
  deletePosition,
  listBriefings,
  getBriefing,
  getBriefingByDate,
  upsertBriefing,
  candidatesForBriefing,
} from "../services/swing-storage";

export const swingRouter = Router();

// ── Positions ────────────────────────────────────────────────────────────

swingRouter.get("/positions", (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  res.json(listPositions(status));
});

swingRouter.get("/positions/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "invalid id" });
  const p = getPosition(id);
  if (!p) return res.status(404).json({ error: "not found" });
  res.json(p);
});

swingRouter.post("/positions", (req, res) => {
  const parsed = insertSwingPositionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid body", details: parsed.error.flatten() });
  }
  const p = insertPosition(parsed.data);
  res.status(201).json(p);
});

swingRouter.patch("/positions/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "invalid id" });
  const parsed = updateSwingPositionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid body", details: parsed.error.flatten() });
  }
  const p = updatePosition(id, parsed.data);
  if (!p) return res.status(404).json({ error: "not found" });
  res.json(p);
});

swingRouter.delete("/positions/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "invalid id" });
  const ok = deletePosition(id);
  if (!ok) return res.status(404).json({ error: "not found" });
  res.status(204).end();
});

// Convenience close: pass { exitPrice, exitReason, closedAt? } and we compute PnL.
const closeSchema = z.object({
  exitPrice: z.number().positive(),
  exitReason: z.enum(["target", "stop", "earnings", "manual"]),
  closedAt: z.string().optional(),
});
swingRouter.post("/positions/:id/close", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "invalid id" });
  const parsed = closeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid body", details: parsed.error.flatten() });
  const existing = getPosition(id);
  if (!existing) return res.status(404).json({ error: "not found" });
  if (existing.status !== "open") return res.status(409).json({ error: `already ${existing.status}` });

  const { exitPrice, exitReason, closedAt } = parsed.data;
  const pnlDollars = existing.shares * (exitPrice - existing.entryPrice);
  const pnlPct = ((exitPrice - existing.entryPrice) / existing.entryPrice) * 100;
  const updated = updatePosition(id, {
    status: "closed",
    exitPrice,
    exitReason,
    closedAt: closedAt ?? new Date().toISOString().slice(0, 10),
    pnlDollars,
    pnlPct,
  });
  res.json(updated);
});

// ── Briefings ────────────────────────────────────────────────────────────

swingRouter.get("/briefings", (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 30), 200);
  const briefings = listBriefings(limit);
  res.json(briefings.map(b => ({
    id: b.id,
    date: b.date,
    generatedAt: b.generatedAt,
    // Omit heavy payload from list view; caller fetches full via /:date
    payload: JSON.parse(b.payloadJson) as SwingBriefingPayload,
  })));
});

swingRouter.get("/briefings/latest", (_req, res) => {
  const [latest] = listBriefings(1);
  if (!latest) return res.status(404).json({ error: "no briefings yet" });
  const payload = JSON.parse(latest.payloadJson) as SwingBriefingPayload;
  res.json({
    id: latest.id,
    date: latest.date,
    generatedAt: latest.generatedAt,
    payload,
    summaryMd: latest.summaryMd,
    candidates: candidatesForBriefing(latest.id),
  });
});

swingRouter.get("/briefings/:key", (req, res) => {
  const { key } = req.params;
  let b = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
    b = getBriefingByDate(key);
  } else if (/^\d+$/.test(key)) {
    b = getBriefing(Number(key));
  } else {
    return res.status(400).json({ error: "key must be YYYY-MM-DD or numeric id" });
  }
  if (!b) return res.status(404).json({ error: "not found" });
  res.json({
    id: b.id,
    date: b.date,
    generatedAt: b.generatedAt,
    payload: JSON.parse(b.payloadJson) as SwingBriefingPayload,
    summaryMd: b.summaryMd,
    candidates: candidatesForBriefing(b.id),
  });
});

// Ingest a briefing. Called by the Perplexity scheduled task each morning.
const candidateSchema = z.object({
  ticker: z.string(),
  setup: z.string(),
  scanDate: z.string(),
  close: z.number(),
  suggestedEntry: z.number(),
  suggestedStop: z.number(),
  suggestedTarget: z.number(),
  rsi14: z.number().nullable(),
  atr14: z.number().nullable(),
  ema20: z.number().nullable(),
  distFrom52whPct: z.number().nullable(),
  volSurgeX: z.number().nullable(),
  dollarVolM: z.number().nullable(),
  tightness: z.number().nullable(),
  earningsDate: z.string().nullable(),
  waitingFor: z.string().nullable(),
});

const briefingIngestSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  payload: z.any(), // SwingBriefingPayload — validated by structure at read time
  summaryMd: z.string(),
  candidates: z.array(candidateSchema).default([]),
});

swingRouter.post("/briefings", (req, res) => {
  const parsed = briefingIngestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid body", details: parsed.error.flatten() });
  }
  const { date, payload, summaryMd, candidates } = parsed.data;
  const b = upsertBriefing(date, payload as SwingBriefingPayload, summaryMd, candidates);
  res.status(201).json({
    id: b.id,
    date: b.date,
    generatedAt: b.generatedAt,
  });
});
