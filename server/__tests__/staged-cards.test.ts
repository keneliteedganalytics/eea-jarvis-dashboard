import { describe, it, expect, beforeAll, afterAll } from "vitest";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Isolated throwaway SQLite file — must be set before importing db/storage.
const TMP_DB = path.join(os.tmpdir(), `eea-staged-test-${Date.now()}.db`);
process.env.DATABASE_FILE = TMP_DB;

// Mirrors the real GET /api/cards filtering + promote endpoints from
// server/routes.ts so the test exercises the exact storage calls without
// booting the poller / seeds / vite that registerRoutes pulls in.
async function startServer(): Promise<{ base: string; server: Server }> {
  const { storage } = await import("../storage");
  const { etToday } = await import("../services/et-time");
  const CARD_STATUSES = new Set<string>(["active", "archived", "completed", "staged"]);
  const app = express();
  app.use(express.json());

  app.get("/api/cards", (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    if (status === "all") return res.json(storage.getCards());
    if (status && CARD_STATUSES.has(status))
      return res.json(storage.getCardsByStatus(status as "active"));
    res.json(storage.getActiveCards());
  });
  app.post("/api/cards/promote-today", (_req, res) => {
    const today = etToday();
    const promoted = storage.promoteStagedCardsThrough(today);
    res.json({
      promoted: promoted.map((c) => ({ id: c.id, track: c.track, date: c.date })),
      count: promoted.length,
    });
  });
  app.post("/api/cards/:id/promote", (req, res) => {
    const id = Number(req.params.id);
    const card = storage.getCard(id);
    if (!card) return res.status(404).json({ error: "Card not found" });
    const updated = storage.promoteCard(id);
    res.json({ id, status: updated?.status ?? card.status });
  });

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, server };
}

afterAll(() => {
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      fs.unlinkSync(TMP_DB + suffix);
    } catch {
      /* ignore */
    }
  }
});

// ET today as YYYY-MM-DD (same basis the endpoints use), plus a past/future date.
function etToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

describe("staged cards: storage filtering + promote", () => {
  let base: string;
  let server: Server;

  beforeAll(async () => {
    const started = await startServer();
    base = started.base;
    server = started.server;
  });

  afterAll(() => server?.close());

  it("createCard accepts status:staged and getActiveCards excludes it", async () => {
    const { storage } = await import("../storage");
    const staged = storage.createCard(
      { track: "Belmont", date: "2099-12-01", status: "staged" },
      [{ raceNumber: 1, tier: "SNIPER", flags: "[]" }],
    );
    expect(staged.status).toBe("staged");

    const activeIds = storage.getActiveCards().map((c) => c.id);
    expect(activeIds).not.toContain(staged.id);

    const stagedIds = storage.getStagedCards().map((c) => c.id);
    expect(stagedIds).toContain(staged.id);
  });

  it("GET /api/cards excludes staged by default, includes with ?status=staged", async () => {
    const { storage } = await import("../storage");
    const staged = storage.createCard(
      { track: "Saratoga", date: "2099-12-02", status: "staged" },
      [{ raceNumber: 1, tier: "EDGE", flags: "[]" }],
    );

    const def = await (await fetch(`${base}/api/cards`)).json();
    expect(def.some((c: { id: number }) => c.id === staged.id)).toBe(false);

    const onlyStaged = await (await fetch(`${base}/api/cards?status=staged`)).json();
    expect(onlyStaged.every((c: { status: string }) => c.status === "staged")).toBe(true);
    expect(onlyStaged.some((c: { id: number }) => c.id === staged.id)).toBe(true);

    const all = await (await fetch(`${base}/api/cards?status=all`)).json();
    expect(all.some((c: { id: number }) => c.id === staged.id)).toBe(true);
  });

  it("promote-today flips staged→active for date<=today_ET, leaves future staged", async () => {
    const { storage } = await import("../storage");
    const due = storage.createCard(
      { track: "Charles Town", date: etToday(), status: "staged" },
      [{ raceNumber: 1, tier: "DUAL", flags: "[]" }],
    );
    const future = storage.createCard(
      { track: "Penn National", date: "2099-12-31", status: "staged" },
      [{ raceNumber: 1, tier: "RECON", flags: "[]" }],
    );

    const res = await fetch(`${base}/api/cards/promote-today`, { method: "POST" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.count).toBeGreaterThanOrEqual(1);
    expect(body.promoted.some((c: { id: number }) => c.id === due.id)).toBe(true);

    expect(storage.getCard(due.id)?.status).toBe("active");
    expect(storage.getCard(future.id)?.status).toBe("staged");
  });

  it("POST /api/cards/:id/promote activates a single staged card", async () => {
    const { storage } = await import("../storage");
    const staged = storage.createCard(
      { track: "Thistledown", date: "2099-11-15", status: "staged" },
      [{ raceNumber: 1, tier: "SNIPER", flags: "[]" }],
    );

    const res = await fetch(`${base}/api/cards/${staged.id}/promote`, { method: "POST" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ id: staged.id, status: "active" });
    expect(storage.getCard(staged.id)?.status).toBe("active");
  });

  it("POST /api/cards/:id/promote 404s for a missing card", async () => {
    const res = await fetch(`${base}/api/cards/999999/promote`, { method: "POST" });
    expect(res.status).toBe(404);
  });
});

describe("et-time helpers", () => {
  it("etToday formats as YYYY-MM-DD in ET", async () => {
    const { etToday: et } = await import("../services/et-time");
    expect(et()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("msUntilNext1201AmEt is strictly in the future and within 24h", async () => {
    const { msUntilNext1201AmEt } = await import("../services/et-time");
    const ms = msUntilNext1201AmEt();
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
  });
});
