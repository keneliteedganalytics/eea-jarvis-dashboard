import { sqliteTable, text, integer, real, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// ── One card per track per day ────────────────────────────────────────────
export const cards = sqliteTable("cards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  track: text("track").notNull(),
  date: text("date").notNull(), // YYYY-MM-DD
  cardConviction: text("card_conviction"), // HIGH / MEDIUM / LOW
  notes: text("notes"),
  locked: integer("locked", { mode: "boolean" }).notNull().default(false),
  // `staged` (PR: Calendar tab) = a future card built ahead of time. Staged
  // cards are hidden from the main dashboard and auto-promoted to `active` at
  // 12:01 AM ET on race day (or manually via Promote Now).
  status: text("status", { enum: ["active", "archived", "completed", "staged"] }).notNull().default("active"),
  archivedAt: text("archived_at"), // ISO timestamp, set when auto-archived
  // PR #41: lock-out timestamp. Set when "Mark Card Complete" flips status to
  // "completed" — grading/payouts go read-only and a card_summaries row is
  // frozen. Cleared (status→active) when unlocked via Settings.
  completedAt: text("completed_at"),
  // Bet-structure version (PR #40). 1 = legacy flat $13.40 spread (historical
  // cards, e.g. Card #4 FL 2026-06-01); 2 = BudgetedBetBuilder ($1k tier-weighted
  // allocator). New cards are created as 2 so only NEW cards get the budgeted
  // allocator; past cards keep their bets AS-IS for historical accuracy.
  // PR #46 — forward-only flip to v3 (exacta-led multi-leg). Existing cards
  // were created with version 2 (or 1 for pre-PR-40 historicals) and keep
  // their bets AS-IS; only new cards opt into v3.
  betBudgetVersion: integer("bet_budget_version").notNull().default(3),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

// ── One row per race ──────────────────────────────────────────────────────
export const races = sqliteTable("races", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  raceNumber: integer("race_number").notNull(),
  tier: text("tier").notNull(), // SNIPER / EDGE / DUAL / RECON / PASS
  post: text("post"), // track-local 12-hour display string, e.g. "12:55 PM"
  postTimeUtc: text("post_time_utc"), // ISO 8601 UTC instant, for sorting/comparison
  conditions: text("conditions"),
  shape: text("shape"),
  read: text("read"),
  flags: text("flags").notNull().default("[]"), // JSON array of strings

  // Picks — flattened
  winPgm: text("win_pgm"),
  winName: text("win_name"),
  winScore: real("win_score"),
  placePgm: text("place_pgm"),
  placeName: text("place_name"),
  placeScore: real("place_score"),
  showPgm: text("show_pgm"),
  showName: text("show_name"),
  showScore: real("show_score"),
  fourthPgm: text("fourth_pgm"),
  fourthName: text("fourth_name"),
  fourthScore: real("fourth_score"),

  // Editable analysis fields
  whyText: text("why_text"),
  paceText: text("pace_text"),

  // Per-horse workout annotations. JSON object keyed by program number, each
  // value an array of tags from {BULLET, GATE, SHARP, NO_WORK}. Nullable —
  // older cards have none. Companion horseWorkoutText holds the raw workout
  // line per pgm so the print view can show the actual workout if wanted.
  horseAnnotations: text("horse_annotations"), // JSON: Record<pgm, string[]> | null
  horseWorkoutText: text("horse_workout_text"), // JSON: Record<pgm, string> | null

  // Explainability for the flag-driven tier demotion (postmortem Fix 2). Holds a
  // note like "EDGE→RECON: BOUNCE RISK on #1 (place pick)" when a flag on the
  // win/place pick dropped the tier; null when no demotion occurred.
  tierDemotedBy: text("tier_demoted_by"),

  // PR #41: manually-scratched program numbers for this race, as a JSON string
  // array (e.g. ["3","7"]). There is no horses table — picks are flattened pgm
  // columns — so the race row is the authoritative per-race scratch set. Used by
  // reTier() to exclude horses from the re-ranked pick order and exotic boxes;
  // works on every card type (predictions-backed or manual-ingest). Toggled by
  // the per-pick Scratch button; un-scratch removes the pgm from the array.
  scratchedPgms: text("scratched_pgms").notNull().default("[]"),

  // PR #51: "Mattice Confirmed" badge — true when the race win pick scored ≥75
  // on the Mattice overlay with no veto. Display-only; does not affect tier.
  matticeConfirmed: integer("mattice_confirmed", { mode: "boolean" }).notNull().default(false),

  // Wet-track overlay: inferred (or manually-overridden) track condition for
  // this race. Null until the weather-overlay classifies it. The picker reads
  // this to apply wet-track pace re-weighting on dirt.
  trackCondition: text("track_condition", {
    enum: ["fast", "good", "wet-fast", "muddy", "sloppy", "frozen"],
  }),
});

// Track-condition labels the wet-track overlay assigns to a race.
export type TrackCondition = "fast" | "good" | "wet-fast" | "muddy" | "sloppy" | "frozen";

// ── One row per race result the user logs ─────────────────────────────────
export const results = sqliteTable("results", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  raceId: integer("race_id")
    .notNull()
    .references(() => races.id, { onDelete: "cascade" })
    .unique(),
  finishOrder: text("finish_order").notNull(), // JSON array ["2","1","7","5"]
  // Auto-computed grading
  winHit: integer("win_hit", { mode: "boolean" }),
  placeHit: integer("place_hit", { mode: "boolean" }),
  showHit: integer("show_hit", { mode: "boolean" }),
  fourthHit: integer("fourth_hit", { mode: "boolean" }),
  itmCount: integer("itm_count"), // 0–4
  exactaHit: integer("exacta_hit", { mode: "boolean" }),
  trifectaHit: integer("trifecta_hit", { mode: "boolean" }),
  superfectaHit: integer("superfecta_hit", { mode: "boolean" }),
  flagsHit: text("flags_hit").notNull().default("[]"), // JSON array
  // Payouts (v2)
  winOdds: real("win_odds"), // decimal win odds at post (PR #40)
  winPayout: real("win_payout"),
  placePayout: real("place_payout"),
  showPayout: real("show_payout"),
  exactaPayout: real("exacta_payout"),
  trifectaPayout: real("trifecta_payout"),
  superfectaPayout: real("superfecta_payout"),
  autoFetched: integer("auto_fetched", { mode: "boolean" }).default(false),
  payoutsRaw: text("payouts_raw"),
  loggedAt: text("logged_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

// ── Bet ledger (PR #40) ───────────────────────────────────────────────────
// One row per generated bet leg. cost is set at generation time; payout + hit
// are filled in when the user enters that race's odds/payouts on the Results
// page. This is the source of truth for tier/position/flag ROI. Backfilled on
// boot from existing race.bets.legs for cards that predate this table.
export const betLegs = sqliteTable("bet_legs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  raceId: integer("race_id")
    .notNull()
    .references(() => races.id, { onDelete: "cascade" }),
  cardId: integer("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  tier: text("tier").notNull(),
  legType: text("leg_type").notNull(), // WIN | PLACE | SHOW | EXACTA | TRIFECTA | SUPERFECTA
  structure: text("structure").notNull(),
  cost: real("cost").notNull(),
  payout: real("payout"), // null until payouts entered
  hit: integer("hit", { mode: "boolean" }), // null until graded+payouts entered
  flagsJson: text("flags_json").notNull().default("[]"),
  // PR #41: when a scratch re-tiers a race, the OLD picks' legs are refunded
  // rather than deleted (audit trail). A refunded leg's cost is subtracted from
  // the ROI denominator — it never counts as a loss. New legs for the new picks
  // are written fresh with refunded=false.
  refunded: integer("refunded", { mode: "boolean" }).notNull().default(false),
  scratchedAt: text("scratched_at"), // ISO timestamp, set when the leg was refunded
  // PR #46 — multi-leg exacta-led betting. combo is a JSON array of pgm
  // strings (ordered for STRAIGHT/KEY, set-equality for BOX). betSubtype
  // distinguishes EXACTA legs: STRAIGHT, BOX, KEY. Null for WPS legs.
  combo: text("combo"), // JSON array of pgm strings, e.g. '["5","1"]'
  betSubtype: text("bet_subtype"), // STRAIGHT | BOX | KEY | null
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export type BetLegRow = typeof betLegs.$inferSelect;

// ── Race events (PR #41) ──────────────────────────────────────────────────
// Append-only audit log of in-race operational events. Currently SCRATCH:
// payload carries the scratched horse, the re-tier timestamp, and the old/new
// pick sets so a scratch can be explained (and the Re-tier history panel
// rendered) without recomputing. Never deleted.
export const raceEvents = sqliteTable("race_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  raceId: integer("race_id")
    .notNull()
    .references(() => races.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // SCRATCH | UNSCRATCH
  payloadJson: text("payload_json").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export type RaceEventRow = typeof raceEvents.$inferSelect;

// ── Bankroll ledger (PR #44) ──────────────────────────────────────────────
// Append-only per-card money ledger. Each card seeds with a `card-start` event
// of +$1000 (the daily risk budget) on create; every graded race appends a
// `race-grade` event whose delta = sum of leg payouts − sum of leg costs for
// that race. runningBalance is the post-event balance, denormalized so the
// header pill reads without re-summing. Manual adjustments use `manual-adjust`.
export const bankrollEvents = sqliteTable("bankroll_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  raceId: integer("race_id").references(() => races.id, { onDelete: "cascade" }),
  source: text("source").notNull(), // 'race-grade' | 'manual-adjust' | 'card-start' | 'bet-placed'
  delta: real("delta").notNull(), // positive = winnings, negative = stake
  runningBalance: real("running_balance").notNull(),
  note: text("note"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export type BankrollEventRow = typeof bankrollEvents.$inferSelect;

// ── Real (sportsbook) bets — Book Bets analytics ──────────────────────────
// Ken's ACTUAL placed bets (XBNet + Churchill book dump), independent of the
// Jarvis-generated bet_legs ledger. This is real money with real outcomes, so
// the Book Bets tab computes ROI/win% straight off these rows. bet_id is the
// book's own identifier and is UNIQUE — ingestion upserts on it so a re-dump is
// idempotent. payout is the gross return (0 on a loss; original stake on a
// refund); pnl is derived (payout − total_cost). result ∈ WIN|LOSS|REFUND.
export const realBets = sqliteTable("real_bets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  betId: text("bet_id").notNull().unique(),
  placedAt: text("placed_at").notNull(), // ISO 8601 instant the bet was placed
  date: text("date").notNull(), // YYYY-MM-DD (race/card date)
  track: text("track").notNull(),
  race: integer("race").notNull(),
  // WIN | PLACE | SHOW | WPS | EXA | TRI | SUPER | DD | PICK3 | PICK4 | PICK5 | OTHER
  betType: text("bet_type").notNull(),
  // STRAIGHT | BOX | KEY | KEYBOX | WHEEL | null
  betSubtype: text("bet_subtype"),
  wagerDesc: text("wager_desc").notNull(),
  baseAmount: real("base_amount").notNull().default(0),
  totalCost: real("total_cost").notNull(),
  payout: real("payout").notNull().default(0),
  result: text("result").notNull(), // WIN | LOSS | REFUND
  source: text("source").notNull(), // xbnet | churchill-book | manual
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
});

export type RealBetRow = typeof realBets.$inferSelect;

// Ingestion payload for POST /api/real-bets/bulk-upsert. Mirrors the book dump
// shape (scripts/seed_real_bets.ts uses the same schema to validate the JSON).
export const realBetInputSchema = z.object({
  betId: z.string().min(1),
  placedAt: z.string().min(1),
  date: z.string().min(1),
  track: z.string().min(1),
  race: z.number().int(),
  betType: z.string().min(1),
  betSubtype: z.string().nullable().optional(),
  wagerDesc: z.string().min(1),
  baseAmount: z.number().default(0),
  totalCost: z.number(),
  payout: z.number().default(0),
  result: z.enum(["WIN", "LOSS", "REFUND"]),
  source: z.string().min(1),
});
export type RealBetInput = z.infer<typeof realBetInputSchema>;

export const realBetsBulkUpsertSchema = z.object({
  bets: z.array(realBetInputSchema).min(1),
});

// ── Expert picks (Expert Picks Comparison) ────────────────────────────────
// Third-party handicapper selections (Racing Dudes, NYRA/Andy Serling,
// Churchill/Kevin Kilroy) scraped per (track, date, race). Compared against the
// EEA book/ledger results in the analytics header. (track, date, race, source)
// is UNIQUE so a re-fetch upserts in place and stays idempotent. result/winner
// are filled later by the reconcile endpoint once the race is official.
export const expertPicks = sqliteTable(
  "expert_picks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    track: text("track").notNull(),
    date: text("date").notNull(), // YYYY-MM-DD
    race: integer("race").notNull(),
    source: text("source").notNull(), // racingdudes | nyra_serling | churchill_official
    sourceHandicapper: text("source_handicapper").notNull(),
    topPick: integer("top_pick").notNull(), // horse program number
    picks24: text("picks_2_4").notNull().default("[]"), // JSON array of int (2nd/3rd/4th)
    rawText: text("raw_text").notNull().default(""),
    fetchedAt: text("fetched_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    result: text("result"), // WIN | PLACE | SHOW | 4TH | OUT (null until reconciled)
    winner: integer("winner"), // actual winning horse program number
  },
  (t) => ({
    uniq: uniqueIndex("idx_expert_picks_unique").on(t.track, t.date, t.race, t.source),
  }),
);

export type ExpertPickRow = typeof expertPicks.$inferSelect;

// Ingestion payload — one scraped selection. picks24 is the parsed int array
// (the fetchers/orchestrator hand back arrays; storage serializes to JSON).
export const expertPickInputSchema = z.object({
  track: z.string().min(1),
  date: z.string().min(1),
  race: z.number().int(),
  source: z.string().min(1),
  sourceHandicapper: z.string().min(1),
  topPick: z.number().int(),
  picks24: z.array(z.number().int()).default([]),
  rawText: z.string().default(""),
});
export type ExpertPickInput = z.infer<typeof expertPickInputSchema>;

// POST /api/expert-picks/fetch body — date + which tracks to scrape.
export const expertPicksFetchSchema = z.object({
  date: z.string().min(1),
  tracks: z.array(z.string().min(1)).min(1),
});

// POST /api/expert-picks/reconcile body — official winner for one race.
export const expertPicksReconcileSchema = z.object({
  date: z.string().min(1),
  track: z.string().min(1),
  race: z.number().int(),
  winner: z.number().int(),
});

// ── Card summaries (PR #41) ───────────────────────────────────────────────
// Frozen per-card analytics roll-up, written when the card is marked complete.
// Caches the final ROI/win-rate/ITM-rate + per-tier breakdown so completed
// cards render their numbers instantly without re-aggregating the ledger.
// card_id is the PK (one summary per card); recomputed if a card is unlocked,
// edited, and re-completed.
export const cardSummaries = sqliteTable("card_summaries", {
  cardId: integer("card_id")
    .primaryKey()
    .references(() => cards.id, { onDelete: "cascade" }),
  totalCost: real("total_cost").notNull().default(0),
  totalPayout: real("total_payout").notNull().default(0),
  roiPct: real("roi_pct"), // null when totalCost === 0
  winRate: real("win_rate"), // % of graded races where WIN pick hit
  itmRate: real("itm_rate"), // % of graded pick slots that finished ITM
  tierBreakdownJson: text("tier_breakdown_json").notNull().default("{}"),
  // PR #42 — PASS-WIN MISS tracking. A "miss" is a PASS race whose actual winner
  // was on our board grid (i.e. appeared in our tiering output) but tiered PASS.
  // count is the number of such races; horses is the JSON detail list.
  passWinMissCount: integer("pass_win_miss_count").notNull().default(0),
  passWinMissHorses: text("pass_win_miss_horses").notNull().default("[]"), // JSON array
  computedAt: text("computed_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export type CardSummaryRow = typeof cardSummaries.$inferSelect;

// Per-tier slice inside cardSummaries.tierBreakdownJson.
export interface CardSummaryTier {
  tier: string;
  cost: number;
  payout: number;
  roi: number | null;
  legs: number;
}

// PR #42 — one entry inside cardSummaries.passWinMissHorses. The winner of a
// PASS race that was nonetheless on our board grid.
export interface PassWinMissHorse {
  raceNumber: number;
  horseNumber: string; // winning program number
  name: string | null;
  ourTier: string; // the tier we assigned the winner (PASS, RECON, ...)
  mlOdds: number | null;
}

// ── Weather per race (PR #18) ─────────────────────────────────────────────
// One row per race_id, persisted for backtesting. surfaceImpact is the derived
// handicapping signal; "unknown" means OpenWeather was unreachable and the
// engine must NOT alter any pick. fetchedAt lets the scheduler/cache age rows.
export const raceWeather = sqliteTable("race_weather", {
  raceId: integer("race_id").primaryKey(),
  tempF: real("temp_f"),
  feelsLikeF: real("feels_like_f"),
  conditions: text("conditions"),
  precipMm: real("precip_mm"),
  windMph: real("wind_mph"),
  windDirDeg: real("wind_dir_deg"),
  humidityPct: real("humidity_pct"),
  surfaceImpact: text("surface_impact", {
    enum: ["dry", "damp", "wet", "sloppy", "muddy", "unknown"],
  })
    .notNull()
    .default("unknown"),
  source: text("source").notNull().default("openweather"),
  fetchedAt: text("fetched_at").notNull(),
});

// ── User settings (single row) ────────────────────────────────────────────
export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  bankroll: real("bankroll").notNull().default(2000),
  unitSize: real("unit_size").notNull().default(20),
  sniperWin: real("sniper_win").notNull().default(75),
  sniperPlace: real("sniper_place").notNull().default(25),
  edgeWin: real("edge_win").notNull().default(45),
  edgePlace: real("edge_place").notNull().default(15),
  reconWin: real("recon_win").notNull().default(20),
  dualWin: real("dual_win").notNull().default(30),
  defaultTrack: text("default_track").notNull().default("Saratoga"),
  // Jarvis voice (v2) — Brian. Used for tier-change actions/confirmations.
  elevenlabsVoiceId: text("elevenlabs_voice_id").notNull().default("onwK4e9ZLuTAKqWW03F9"),
  // Scarlett voice (PR #22) — Sarah. Used for informational/question replies.
  elevenlabsVoiceIdScarlett: text("elevenlabs_voice_id_scarlett")
    .notNull()
    .default("EXAVITQu4vr4xnSDxMaL"),
  elevenlabsModelId: text("elevenlabs_model_id").notNull().default("eleven_turbo_v2_5"),
  voiceSpeed: real("voice_speed").notNull().default(1.0),
  autoRecapEnabled: integer("auto_recap_enabled", { mode: "boolean" }).notNull().default(true),
  autoFetchEnabled: integer("auto_fetch_enabled", { mode: "boolean" }).notNull().default(true),
  fetchPollMinutes: integer("fetch_poll_minutes").notNull().default(5),

  // ── EEA v1: LLM + bankroll/sizing config ────────────────────────────────
  anthropicApiKey: text("anthropic_api_key").notNull().default(""),
  poeApiKey: text("poe_api_key").notNull().default(""),
  defaultLlmProvider: text("default_llm_provider").notNull().default("anthropic"),
  defaultAnthropicModel: text("default_anthropic_model").notNull().default("claude-sonnet-4-5"),
  defaultPoeModel: text("default_poe_model").notNull().default("Claude-Sonnet-4.5"),
  dailyRiskCapPct: real("daily_risk_cap_pct").notNull().default(0.03),
  tierShareSniper: real("tier_share_sniper").notNull().default(0.35),
  tierShareEdge: real("tier_share_edge").notNull().default(0.20),
  tierShareDual: real("tier_share_dual").notNull().default(0.12),
  tierShareRecon: real("tier_share_recon").notNull().default(0.08),

  // ── PR #40: $1k daily risk budget + tier-weighted allocator ──────────────
  // Fixed dollar budget deployed across each card's non-PASS races, weighted by
  // tierWeights. Distinct from dailyRiskCapPct (the legacy % model, still used by
  // the v1 flat builder on historical cards).
  dailyRiskBudget: real("daily_risk_budget").notNull().default(1000),
  // "floor-recon" (default): RECON stays RECON on chaos; only SNIPER/EDGE/DUAL
  // demote one step. "aggressive": RECON→PASS too.
  chaosDemotionMode: text("chaos_demotion_mode").notNull().default("floor-recon"),
  // Per-tier card-budget weights. JSON: { SNIPER, EDGE, DUAL, RECON, PASS }.
  // PR #42 recal: EDGE 18→25, DUAL 10→6 (postmortem of Cards #4/#8 — EDGE
  // 67% WIN / 100% ITM was underfunded, DUAL 25% WIN was overfunded).
  tierWeightsJson: text("tier_weights_json").notNull().default(
    '{"SNIPER":30,"EDGE":25,"DUAL":6,"RECON":4,"PASS":0}',
  ),
  // Per-tier leg-pattern percentages of the race budget. JSON keyed by tier,
  // each value { win, place, show, exacta, trifecta, superfecta }.
  legPatternsJson: text("leg_patterns_json").notNull().default(
    '{"SNIPER":{"win":50,"place":20,"show":0,"exacta":15,"trifecta":15,"superfecta":0},' +
      '"EDGE":{"win":45,"place":25,"show":0,"exacta":30,"trifecta":0,"superfecta":0},' +
      '"DUAL":{"win":35,"place":30,"show":20,"exacta":15,"trifecta":0,"superfecta":0},' +
      '"RECON":{"win":100,"place":0,"show":0,"exacta":0,"trifecta":0,"superfecta":0},' +
      '"PASS":{"win":0,"place":0,"show":0,"exacta":0,"trifecta":0,"superfecta":0}}',
  ),

  // ── PR #51: Mattice overlay weight phase ─────────────────────────────────
  // Phase 1 = tiebreak + veto only (no score blend); 2 = 0.7·fused + 0.3·mattice;
  // 3 = 0.5·fused + 0.5·mattice. The auto-promotion service moves this between
  // phases off the overlay's logged win%/ROI. matticeEnabled is a master kill
  // switch (the picker treats a disabled overlay as inert).
  matticeEnabled: integer("mattice_enabled", { mode: "boolean" }).notNull().default(true),
  matticeWeightPhase: integer("mattice_weight_phase").notNull().default(1),
  matticePhaseChangedAt: text("mattice_phase_changed_at"),
  matticePhaseReason: text("mattice_phase_reason"),
});

// ── Trackside Daily Show (broadcast video build per card) ─────────────────
// One row per card. status drives the player's polling UI; manifestJson holds
// the built segment list once ready. Backward-compatible add — created lazily.
export const cardShows = sqliteTable("card_shows", {
  cardId: integer("card_id").primaryKey(),
  status: text("status").notNull().default("queued"), // queued|requested|building|ready|error
  manifestJson: text("manifest_json"),
  error: text("error"),
  startedAt: text("started_at"),
  completedAt: text("completed_at"),
});

// ── Jarvis audio cache ────────────────────────────────────────────────────
export const audioCache = sqliteTable("audio_cache", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  scriptHash: text("script_hash").notNull().unique(), // sha256(voice|model|text)
  voiceId: text("voice_id").notNull(),
  modelId: text("model_id").notNull(),
  text: text("text").notNull(),
  filePath: text("file_path").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

// ── EEA v1: LLM handicapping engine tables ────────────────────────────────

// Uploaded PP/speed-figure PDFs (one row per uploaded file).
export const ppUploads = sqliteTable("pp_uploads", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id").notNull(),
  source: text("source", { enum: ["brisnet", "equibase"] }).notNull(),
  filename: text("filename").notNull(),
  storagePath: text("storage_path").notNull(),
  parsedJson: text("parsed_json"),
  parseStatus: text("parse_status", { enum: ["pending", "ok", "failed"] })
    .notNull()
    .default("pending"),
  parseError: text("parse_error"),
  uploadedAt: integer("uploaded_at", { mode: "timestamp" }).notNull(),
});

// One row per horse per race: the fused figures + the LLM's handicap.
export const predictions = sqliteTable("predictions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  raceId: integer("race_id").notNull(),
  horsePgm: text("horse_pgm").notNull(),
  horseName: text("horse_name").notNull(),
  eeas: real("eeas"),
  eeap: real("eeap"),
  eeac: real("eeac"),
  eeaRating: real("eea_rating"),
  tierAssigned: text("tier_assigned", {
    enum: ["SNIPER", "EDGE", "DUAL", "RECON", "PASS"],
  }),
  rank: integer("rank"),
  llmReasoning: text("llm_reasoning"),
  personaVersion: integer("persona_version"),
  figureWeightsJson: text("figure_weights_json"),
  biasContextJson: text("bias_context_json"),
  // PR #16 Phase 2: per-horse bloodstock adjustment (applied/composite/
  // confidence/reasonCodes/ratingDelta) as JSON, parallel to the weather factor.
  bloodstockJson: text("bloodstock_json"),
  // PR #20: per-horse scratch flag. Set by the scratch-refresh diff when a horse
  // is no longer in the source roster; cleared on re-instatement. Scratched
  // horses keep their row (and analysis history) but are excluded from ranking.
  scratched: integer("scratched", { mode: "boolean" }).notNull().default(false),
  scratchedAt: text("scratched_at"), // ISO 8601, set when the scratch was detected
  llmProvider: text("llm_provider", { enum: ["anthropic", "poe"] }),
  llmModel: text("llm_model"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

// Backfilled outcome for a prediction (matched from results).
export const predictionOutcomes = sqliteTable("prediction_outcomes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  predictionId: integer("prediction_id").notNull(),
  actualFinish: integer("actual_finish"),
  beatenLengths: real("beaten_lengths"),
  winPayout: real("win_payout"),
  placePayout: real("place_payout"),
  showPayout: real("show_payout"),
  wagerPlaced: real("wager_placed"),
  wagerReturn: real("wager_return"),
  tripNotes: text("trip_notes"),
  recordedAt: integer("recorded_at", { mode: "timestamp" }).notNull(),
});

// Versioned figure weights + persona. The active row has deactivatedAt = null.
export const formulaVersions = sqliteTable("formula_versions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  weightsJson: text("weights_json").notNull(),
  personaText: text("persona_text").notNull(),
  activatedAt: integer("activated_at", { mode: "timestamp" }).notNull(),
  deactivatedAt: integer("deactivated_at", { mode: "timestamp" }),
  notes: text("notes"),
});

// Auto-tuner proposals awaiting user accept/reject.
export const tuningProposals = sqliteTable("tuning_proposals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  hypothesis: text("hypothesis").notNull(),
  evidenceJson: text("evidence_json").notNull(),
  proposedChangeJson: text("proposed_change_json"),
  status: text("status", { enum: ["pending", "accepted", "rejected"] })
    .notNull()
    .default("pending"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  reviewedAt: integer("reviewed_at", { mode: "timestamp" }),
});

// Yesterday's track bias card (scraped from HRN charts).
export const biasReads = sqliteTable("bias_reads", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  date: text("date").notNull(),
  track: text("track").notNull(),
  biasJson: text("bias_json").notNull(),
  source: text("source").notNull().default("hrn"),
  accuracyScore: real("accuracy_score"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

// Anthropic-generated 2-3 sentence race summary for the printable picks page.
// Cached per race; regenerated when the active formula/eea version changes.
export const raceSummaries = sqliteTable("race_summaries", {
  raceId: integer("race_id").primaryKey(),
  summary: text("summary").notNull(),
  eeaVersion: integer("eea_version"),
  generatedAt: integer("generated_at", { mode: "timestamp" }).notNull(),
});

// Maiden enrichment (sales/pedigree/works), 24h cached per horse.
export const maidenEnrichment = sqliteTable("maiden_enrichment", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  raceId: integer("race_id").notNull(),
  horsePgm: text("horse_pgm").notNull(),
  salesPrice: real("sales_price"),
  salesVenue: text("sales_venue"),
  sireStudFee: real("sire_stud_fee"),
  damProduce: text("dam_produce"),
  workoutPattern: text("workout_pattern"),
  trainerFtsPct: real("trainer_fts_pct"),
  jockeyUpgrade: integer("jockey_upgrade", { mode: "boolean" }),
  workmate: text("workmate"),
  enrichmentJson: text("enrichment_json"),
  fetchedAt: integer("fetched_at", { mode: "timestamp" }).notNull(),
});

// ── Voice (live trackside observations) ───────────────────────────────────

// One row per voice exchange: Ken's transcript + Jarvis's spoken reply, plus
// the changes that were applied if he confirmed. Persisted per card so the
// conversation can be scrolled back and updates audited.
export const voiceConversations = sqliteTable("voice_conversations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id").notNull(),
  userTranscript: text("user_transcript").notNull(),
  jarvisResponse: text("jarvis_response").notNull(),
  appliedChanges: text("applied_changes"), // JSON array of TierChange
  contextSummary: text("context_summary"),
  reverted: integer("reverted", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date()),
});

// Append-only snapshot of a race's picks/tier so a voice update can be undone.
export const predictionHistory = sqliteTable("prediction_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id").notNull(),
  raceId: integer("race_id").notNull(),
  snapshot: text("snapshot").notNull(), // JSON of the race fields before the change
  trigger: text("trigger", { enum: ["initial", "voice_update", "manual"] }).notNull(),
  voiceConversationId: integer("voice_conversation_id"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull().$defaultFn(() => new Date()),
});

// ── Brisnet deep-field ingest (PR #28b) ───────────────────────────────────
// Per-race Track Bias snapshot (MEET + WEEK), keyed (date,track,race,scope).
export const brisnetRaceBias = sqliteTable("brisnet_race_bias", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  raceDate: text("race_date").notNull(),
  trackCode: text("track_code").notNull(),
  raceNumber: integer("race_number").notNull(),
  scope: text("scope").notNull(),
  surface: text("surface"),
  distance: text("distance"),
  numRaces: integer("num_races"),
  dateRangeStart: text("date_range_start"),
  dateRangeEnd: text("date_range_end"),
  wirePct: real("wire_pct"),
  speedBiasPct: real("speed_bias_pct"),
  wnrAvgBl1c: real("wnr_avg_bl_1c"),
  wnrAvgBl2c: real("wnr_avg_bl_2c"),
  ivE: real("iv_e"),
  ivEp: real("iv_ep"),
  ivP: real("iv_p"),
  ivS: real("iv_s"),
  pctE: real("pct_e"),
  pctEp: real("pct_ep"),
  pctP: real("pct_p"),
  pctS: real("pct_s"),
  dominantStyle: text("dominant_style"),
  favorableStyles: text("favorable_styles"), // JSON array
  ivRail: real("iv_rail"),
  iv1_3: real("iv_1_3"),
  iv4_7: real("iv_4_7"),
  iv8plus: real("iv_8plus"),
  pctRail: real("pct_rail"),
  pct1_3: real("pct_1_3"),
  pct4_7: real("pct_4_7"),
  pct8plus: real("pct_8plus"),
  favorablePosts: text("favorable_posts"), // JSON array
  ingestedAt: text("ingested_at").notNull(),
});

// Per-race BRIS pars, keyed (date,track,race).
export const brisnetRacePars = sqliteTable("brisnet_race_pars", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  raceDate: text("race_date").notNull(),
  trackCode: text("track_code").notNull(),
  raceNumber: integer("race_number").notNull(),
  parE1: real("par_e1"),
  parE2Late: real("par_e2_late"),
  parSpd: real("par_spd"),
  surface: text("surface"),
  distanceFurlongs: real("distance_furlongs"),
  ingestedAt: text("ingested_at").notNull(),
});

export type BrisnetRaceBiasRow = typeof brisnetRaceBias.$inferSelect;
export type BrisnetRaceParsRow = typeof brisnetRacePars.$inferSelect;

// ── Deep post-mortem (PR #25) ─────────────────────────────────────────────
// One row per card holding the full DeepPostmortem payload as JSON. Idempotent:
// re-running the analyzer for a card overwrites its row (card_id is unique).
export const deepPostmortems = sqliteTable("deep_postmortems", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" })
    .unique(),
  generatedAt: text("generated_at").notNull(),
  payload: text("payload").notNull(), // JSON of DeepPostmortem
});

// ── Backtest snapshot harness ─────────────────────────────────────────────
// Forward-looking backtest: historical entry data is NOT retrievable from open
// web sources, so we persist the FULL state of a card at score time and only
// later attach actual outcomes. This makes the eventual ROI no-leakage — the
// scoring blob is frozen before any race ran. One snapshot per
// (cardId, methodologyVersion); re-snapshotting the same pair overwrites.
export const cardSnapshots = sqliteTable("card_snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  snapshotAt: text("snapshot_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  // Which scoring stack produced this snapshot, e.g. the 4-layer Card #10 stack.
  methodologyVersion: text("methodology_version").notNull().default("card10-v1"),
  // Frozen inputs: entries, M/L odds, jockey/trainer per horse, PrimePower,
  // speed figs, local picks. JSON blob (string).
  rawData: text("raw_data").notNull().default("{}"),
  // Frozen outputs: per-race A/B/C/D + tier + bet size + reasoning. JSON blob.
  scoring: text("scoring").notNull().default("{}"),
  bankrollAllocated: integer("bankroll_allocated").notNull().default(0), // cents
  bankrollCap: integer("bankroll_cap").notNull().default(0), // cents
});

// Actual race outcomes, recorded AFTER the card runs. Kept separate from
// card_snapshots so the snapshot stays an untouched pre-race artifact. One row
// per (cardId, raceNum, horseId).
export const cardOutcomes = sqliteTable("card_outcomes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  raceNum: integer("race_num").notNull(),
  horseId: text("horse_id").notNull(), // program number or horse name
  finishPosition: integer("finish_position"), // nullable until known
  winPayout: real("win_payout"),
  placePayout: real("place_payout"),
  showPayout: real("show_payout"),
  exactaPayout: text("exacta_payout"),
  recordedAt: text("recorded_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export type CardSnapshotRow = typeof cardSnapshots.$inferSelect;
export type CardOutcomeRow = typeof cardOutcomes.$inferSelect;

// ── Mattice 5-factor overlay (PR #51) ─────────────────────────────────────
// One row per horse the overlay scored, per race. Dave Mattice's framework
// (FLGR's primary handicapper since 2001) — each factor 0-20:
//   1. Pace & Running Styles — dueling speed vs lone pacesetter
//   2. Speed Figures — lifetime tops + most recent figures
//   3. Class Levels — dropping down vs stepping up
//   4. Connections — recent jockey/trainer success
//   5. Form & Habits — recent results, workouts, excuse lines
// matticeScore = sum of the five (0-100). vetoFlag = 2+ factors "negative".
// actualFinish/won/inMoney/gradedAt are backfilled by the on-result-ingest
// auto-grader; they feed the auto-promotion service. UNIQUE(card,race,pgm) so a
// re-score upserts.
export const matticePredictions = sqliteTable("mattice_predictions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cardId: integer("card_id")
    .notNull()
    .references(() => cards.id, { onDelete: "cascade" }),
  raceId: integer("race_id")
    .notNull()
    .references(() => races.id, { onDelete: "cascade" }),
  programNumber: text("program_number").notNull(),
  horseName: text("horse_name"),
  matticeScore: integer("mattice_score").notNull().default(0),
  vetoFlag: integer("veto_flag", { mode: "boolean" }).notNull().default(false),
  factorPace: integer("factor_pace").notNull().default(0),
  factorSpeed: integer("factor_speed").notNull().default(0),
  factorClass: integer("factor_class").notNull().default(0),
  factorConnections: integer("factor_connections").notNull().default(0),
  factorForm: integer("factor_form").notNull().default(0),
  // Per-factor { signal, evidence } detail, keyed by factor name. JSON.
  evidenceJson: text("evidence_json").notNull().default("{}"),
  // Was this horse the system's (fused) win pick for the race?
  isSystemPick: integer("is_system_pick", { mode: "boolean" }).notNull().default(false),
  // Was this horse Mattice's OWN top horse (highest matticeScore) for the race?
  isMatticeTop: integer("is_mattice_top", { mode: "boolean" }).notNull().default(false),
  // "deterministic" (figure-derived) or "llm" (Anthropic-enriched).
  source: text("source").notNull().default("deterministic"),
  predictedAt: text("predicted_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  actualFinish: integer("actual_finish"),
  won: integer("won", { mode: "boolean" }),
  inMoney: integer("in_money", { mode: "boolean" }),
  gradedAt: text("graded_at"),
});

export type MatticePrediction = typeof matticePredictions.$inferSelect;
export const insertMatticePredictionSchema = createInsertSchema(matticePredictions).omit({
  id: true,
  predictedAt: true,
});
export type InsertMatticePrediction = z.infer<typeof insertMatticePredictionSchema>;

// Mattice factor signal — one of three buckets the scorer assigns each factor.
export type MatticeSignal = "positive" | "neutral" | "negative";
export const MATTICE_FACTOR_KEYS = [
  "pace",
  "speed",
  "class",
  "connections",
  "form",
] as const;
export type MatticeFactorKey = (typeof MATTICE_FACTOR_KEYS)[number];

// One factor's verdict: a 0-20 score, a signal bucket, and a 1-line rationale.
export interface MatticeFactor {
  score: number; // 0-20
  signal: MatticeSignal;
  evidence: string; // 1-sentence rationale with source
}

// Full per-horse overlay verdict the scorer returns (pre-persistence).
export interface MatticeHorseScore {
  programNumber: string;
  horseName: string;
  matticeScore: number; // 0-100, sum of the five factors
  vetoFlag: boolean; // true when 2+ factors are "negative"
  factors: Record<MatticeFactorKey, MatticeFactor>;
  source: "deterministic" | "llm";
}

// Running performance roll-up the dashboard tile + auto-promotion read.
export interface MatticeStats {
  n: number; // total graded races
  systemPickWins: number; // graded races where Mattice's pick = system pick AND won
  systemPickPlays: number;
  systemPickWinPct: number | null;
  matticeTopWins: number; // graded races where Mattice's OWN top horse won
  matticeTopPlays: number;
  matticeTopWinPct: number | null;
  equibaseFavWinPct: number | null; // baseline: system win-pick win%
  roiPct: number | null; // flat-bet $2 win on Mattice's top horse
  weightPhase: number; // 1 | 2 | 3
  phaseLabel: string; // "Phase 1: Tiebreak" | "Phase 2: 30%" | "Phase 3: 50%"
  phaseChangedAt: string | null;
  phaseReason: string | null;
  vetoCount: number; // graded predictions carrying a veto flag
  generatedAt: string;
}

// Client submission for POST /api/cards/:id/snapshot. rawData/scoring are
// free-form JSON the caller frames; bankroll figures are integer cents.
export const snapshotSubmitSchema = z.object({
  rawData: z.unknown().optional(),
  scoring: z.unknown().optional(),
  bankrollAllocated: z.number().int().nonnegative().default(0),
  bankrollCap: z.number().int().nonnegative().default(0),
  methodologyVersion: z.string().min(1).optional(),
});
export type SnapshotSubmit = z.infer<typeof snapshotSubmitSchema>;

// One actual-outcome row in the POST /api/cards/:id/outcomes body.
export const outcomeRowSchema = z.object({
  raceNum: z.number().int().positive(),
  horseId: z.string().min(1),
  finishPosition: z.number().int().positive().nullable().optional(),
  winPayout: z.number().nonnegative().nullable().optional(),
  placePayout: z.number().nonnegative().nullable().optional(),
  showPayout: z.number().nonnegative().nullable().optional(),
  exactaPayout: z.string().nullable().optional(),
});
export const outcomesSubmitSchema = z.object({
  outcomes: z.array(outcomeRowSchema).min(1),
});
export type OutcomeSubmit = z.infer<typeof outcomeRowSchema>;

// Per-tier ROI roll-up returned by GET /api/backtest/roi.
export interface BacktestTierRoi {
  tier: string;
  bets: number;
  wins: number;
  totalStaked: number; // dollars
  totalReturned: number; // dollars
  roi: number | null; // percent; null when nothing staked
  sampleSize: number;
}

// One snapshot summary returned by GET /api/backtest/snapshots.
export interface BacktestSnapshotSummary {
  cardId: number;
  date: string;
  track: string;
  snapshotAt: string;
  methodologyVersion: string;
  raceCount: number;
  tiersByCount: { SNIPER: number; EDGE: number; DUAL: number; RECON: number; PASS: number };
}

// ── Insert schemas ────────────────────────────────────────────────────────
export const insertCardSchema = createInsertSchema(cards).omit({
  id: true,
  createdAt: true,
});
export const insertRaceSchema = createInsertSchema(races).omit({ id: true });
export const insertResultSchema = createInsertSchema(results).omit({
  id: true,
  loggedAt: true,
});
export const insertSettingsSchema = createInsertSchema(settings).omit({ id: true });

// Result submission from the client (finish order + optional $2-base payouts).
// Payouts are nullable: a race can be graded before its odds are known, then
// have payouts backfilled later (works on ALL cards, including past ones).
const payoutNum = z.number().nonnegative().nullable().optional();
export const resultSubmitSchema = z.object({
  finishOrder: z.array(z.string().min(1)),
  winOdds: payoutNum,
  winPayout: payoutNum,
  placePayout: payoutNum,
  showPayout: payoutNum,
  exactaPayout: payoutNum,
  trifectaPayout: payoutNum,
  superfectaPayout: payoutNum,
});

// Standalone payouts entry (backfill on an already-graded race without
// re-entering the finish order). All fields nullable.
export const payoutsSubmitSchema = z.object({
  winOdds: payoutNum,
  winPayout: payoutNum,
  placePayout: payoutNum,
  showPayout: payoutNum,
  exactaPayout: payoutNum,
  trifectaPayout: payoutNum,
  superfectaPayout: payoutNum,
});

// ── Horse-level workout annotations ───────────────────────────────────────
// Per-horse workout tags rendered next to each pgm on the dashboard + print
// card. Unknown tags are dropped on write (filtered, not rejected). The
// race-level `flags` allowlist also preserves BULLET_HORSES:/GATE_HORSES:/
// SHARP_HORSES:/NO_WORK_HORSES: summary entries (see WORKOUT_FLAG_PREFIXES).
export const WORKOUT_TAGS = ["BULLET", "GATE", "SHARP", "NO_WORK"] as const;
export type WorkoutTag = (typeof WORKOUT_TAGS)[number];

// Race-level flag prefixes that carry per-race workout summaries (csv of pgms).
// Any flag string starting with one of these is preserved by the allowlist.
export const WORKOUT_FLAG_PREFIXES = [
  "BULLET_HORSES:",
  "GATE_HORSES:",
  "SHARP_HORSES:",
  "NO_WORK_HORSES:",
] as const;

const WORKOUT_TAG_SET = new Set<string>(WORKOUT_TAGS);

// Coerce arbitrary input into a clean Record<pgm, WorkoutTag[]>: keep only
// object inputs, string pgm keys, array values, and tag strings in the enum.
// Returns null for null/non-object input so the column can be cleared.
export function sanitizeHorseAnnotations(
  input: unknown,
): Record<string, WorkoutTag[]> | null {
  if (input == null) return null;
  if (typeof input !== "object" || Array.isArray(input)) return null;
  const out: Record<string, WorkoutTag[]> = {};
  for (const [pgm, val] of Object.entries(input as Record<string, unknown>)) {
    if (!Array.isArray(val)) continue;
    const tags = val.filter(
      (t): t is WorkoutTag => typeof t === "string" && WORKOUT_TAG_SET.has(t),
    );
    out[pgm] = tags;
  }
  return out;
}

// Coerce input into Record<pgm, string> (raw workout lines). Drops non-string
// values; returns null for null/non-object input.
export function sanitizeHorseWorkoutText(
  input: unknown,
): Record<string, string> | null {
  if (input == null) return null;
  if (typeof input !== "object" || Array.isArray(input)) return null;
  const out: Record<string, string> = {};
  for (const [pgm, val] of Object.entries(input as Record<string, unknown>)) {
    if (typeof val === "string") out[pgm] = val;
  }
  return out;
}

// Keep only allowlisted flags: the existing flag set plus any string starting
// with a workout-summary prefix. `allowed` is the caller's base allowlist.
export function filterWorkoutFlags(flags: string[], allowed: Set<string>): string[] {
  return flags.filter(
    (f) =>
      allowed.has(f) ||
      WORKOUT_FLAG_PREFIXES.some((p) => f.startsWith(p)),
  );
}

// Update race analysis text
export const updateRaceTextSchema = z.object({
  whyText: z.string().optional(),
  paceText: z.string().optional(),
});

// Operator override: rewrite some or all of the four pick slots on a race
// without changing tier, scratch state, predictions, or the bet ledger inputs.
// All fields optional — only patch what's provided.
export const updateRacePicksSchema = z.object({
  winPgm: z.string().optional(),
  winName: z.string().optional(),
  winScore: z.number().optional(),
  placePgm: z.string().optional(),
  placeName: z.string().optional(),
  placeScore: z.number().optional(),
  showPgm: z.string().optional(),
  showName: z.string().optional(),
  showScore: z.number().optional(),
  fourthPgm: z.string().optional(),
  fourthName: z.string().optional(),
  fourthScore: z.number().optional(),
  reason: z.string().optional(),
});

// ── Types ─────────────────────────────────────────────────────────────────
export type Card = typeof cards.$inferSelect;
export type InsertCard = z.infer<typeof insertCardSchema>;
export type Race = typeof races.$inferSelect;
export type InsertRace = z.infer<typeof insertRaceSchema>;
export type Result = typeof results.$inferSelect;
export type InsertResult = z.infer<typeof insertResultSchema>;
export type Settings = typeof settings.$inferSelect;
export type InsertSettings = z.infer<typeof insertSettingsSchema>;
export type AudioCache = typeof audioCache.$inferSelect;
export type CardShow = typeof cardShows.$inferSelect;

// ── Daily Show manifest (written to disk + stored in card_shows.manifestJson) ─
export interface ShowSegment {
  id: string; // "overview" | "r1" | "r2" ...
  label: string; // "Overview" | "R1 Alw 26500 N2L"
  filename: string; // "overview.mp4" | "r1.mp4"
  durationSec: number;
}
export interface ShowManifest {
  cardId: number;
  track: string;
  generatedAt: string; // ISO timestamp
  segments: ShowSegment[];
}

// Server-built Suggested Wagers, attached to every race the API returns so the
// Race Detail view and the Print sheet render byte-identical numbers. Mirrors
// the RaceBets shape produced by server/services/wagers.ts (kept structural to
// avoid a server import in shared/client code).
export interface RaceWagerLeg {
  type: string;
  structure: string;
  horses: string[];
  cost: number;
  gates?: string[]; // PR #42: bet-type gates that shaped this leg
}
export interface RaceWagers {
  tier: string;
  raceAllocation: number;
  pass: boolean;
  legs: RaceWagerLeg[];
  gates?: string[]; // PR #42: race-level bet-type gates that fired
}

// ── Weather (PR #18) ───────────────────────────────────────────────────────
export type SurfaceImpact = "dry" | "damp" | "wet" | "sloppy" | "muddy" | "unknown";

// The typed forecast the weather service returns and the API attaches to each
// race. Numeric fields are null when surfaceImpact is "unknown" (fetch failed).
export interface RaceWeather {
  tempF: number | null;
  feelsLikeF: number | null;
  conditions: string | null;
  precipMm: number | null;
  windMph: number | null;
  windDirDeg: number | null;
  humidityPct: number | null;
  surfaceImpact: SurfaceImpact;
  fetchedAt: string; // ISO 8601 UTC
  source: "openweather";
}

export type RaceWeatherRow = typeof raceWeather.$inferSelect;

// ── Bloodstock (PR #16 Phase 2) ──────────────────────────────────────────────
export type BloodstockConfidence = "high" | "medium" | "low" | "none";

// Compact per-horse pedigree summary the race-card chip renders. Mirrors the
// fusion engine's BloodstockAdjustment but trimmed to what the UI shows.
export interface PedigreeSummary {
  composite: number;
  confidence: BloodstockConfidence;
  applied: boolean;
  reasonCodes: string[];
  sireName?: string | null;
  damName?: string | null;
  damSireName?: string | null;
  surfaceFit?: number | null;
  distanceFit?: number | null;
  wetFit?: number | null;
}

export type RaceWithResult = Race & {
  result?: Result | null;
  bets?: RaceWagers;
  weather?: RaceWeather | null;
  // Pedigree summary per program number, for the race-card chip. Keyed by pgm.
  pedigree?: Record<string, PedigreeSummary>;
  // Re-tier history (PR #41): SCRATCH events for this race, newest first.
  events?: RaceEventRow[];
};

// Parse the stored horse_annotations JSON column into a clean tag map. Tolerant
// of null/malformed JSON (returns {}). Used by the UI + print view.
export function parseHorseAnnotations(raw: string | null | undefined): Record<string, WorkoutTag[]> {
  if (!raw) return {};
  try {
    return sanitizeHorseAnnotations(JSON.parse(raw)) ?? {};
  } catch {
    return {};
  }
}

// Parse the stored horse_workout_text JSON column into a pgm→line map.
export function parseHorseWorkoutText(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    return sanitizeHorseWorkoutText(JSON.parse(raw)) ?? {};
  } catch {
    return {};
  }
}
export type CardWithRaces = Card & { races: RaceWithResult[] };

// ── Historical archive ────────────────────────────────────────────────────
export interface ArchivedCardSummary {
  id: number;
  date: string;
  raceCount: number;
  cardConviction: string | null;
  archivedAt: string | null;
}
export interface ArchivedTrackGroup {
  track: string;
  cards: ArchivedCardSummary[];
}
export interface ArchivedCardsGrouped {
  tracks: ArchivedTrackGroup[];
}

// ── EEA v1 insert schemas + types ─────────────────────────────────────────
export const insertPpUploadSchema = createInsertSchema(ppUploads).omit({ id: true });
export const insertPredictionSchema = createInsertSchema(predictions).omit({ id: true });
export const insertPredictionOutcomeSchema = createInsertSchema(predictionOutcomes).omit({ id: true });
export const insertFormulaVersionSchema = createInsertSchema(formulaVersions).omit({ id: true });
export const insertTuningProposalSchema = createInsertSchema(tuningProposals).omit({ id: true });
export const insertBiasReadSchema = createInsertSchema(biasReads).omit({ id: true });
export const insertMaidenEnrichmentSchema = createInsertSchema(maidenEnrichment).omit({ id: true });
export const insertRaceSummarySchema = createInsertSchema(raceSummaries);

export type PpUpload = typeof ppUploads.$inferSelect;
export type InsertPpUpload = z.infer<typeof insertPpUploadSchema>;
export type Prediction = typeof predictions.$inferSelect;
export type InsertPrediction = z.infer<typeof insertPredictionSchema>;
export type PredictionOutcome = typeof predictionOutcomes.$inferSelect;
export type InsertPredictionOutcome = z.infer<typeof insertPredictionOutcomeSchema>;
export type FormulaVersion = typeof formulaVersions.$inferSelect;
export type InsertFormulaVersion = z.infer<typeof insertFormulaVersionSchema>;
export type TuningProposal = typeof tuningProposals.$inferSelect;
export type InsertTuningProposal = z.infer<typeof insertTuningProposalSchema>;
export type BiasRead = typeof biasReads.$inferSelect;
export type InsertBiasRead = z.infer<typeof insertBiasReadSchema>;
export type MaidenEnrichment = typeof maidenEnrichment.$inferSelect;
export type InsertMaidenEnrichment = z.infer<typeof insertMaidenEnrichmentSchema>;
export type RaceSummary = typeof raceSummaries.$inferSelect;
export type InsertRaceSummary = z.infer<typeof insertRaceSummarySchema>;

// ── Voice types ───────────────────────────────────────────────────────────
export type VoiceConversation = typeof voiceConversations.$inferSelect;
export type PredictionHistory = typeof predictionHistory.$inferSelect;

// ── Deep post-mortem types (PR #25) ───────────────────────────────────────
export type DeepPostmortemRow = typeof deepPostmortems.$inferSelect;

// A visible pre-race signal that favored the actual winner. wouldHaveFlipped is
// true when acting on it would have changed our top pick.
export interface VisibleSignal {
  signal: string;
  detail: string;
  wouldHaveFlipped: boolean;
}

export interface DeepRacePostmortem {
  raceNumber: number;
  ourTopPick: { runner: string; tier: string; rating: number };
  actualWinner: { runner: string; programNumber: number; odds?: number };
  outcome: "hit" | "place" | "show" | "itm" | "miss";
  hindsightAnalysis: {
    winnerWasInPool: boolean;
    winnerTier: string | null;
    winnerRating: number | null;
    visibleSignals: VisibleSignal[];
    overweightedFactors: string[];
  };
  paceShape: string;
  biasAlignment: string;
  weatherAlignment: string;
  scratches: {
    preLocked: string[];
    postLocked: string[];
    impactedTopPick: boolean;
  };
}

export interface DeepPostmortem {
  cardId: number;
  track: string;
  date: string;
  generatedAt: string;
  summary: {
    raceCount: number;
    graded: number;
    winRate: number;
    itmRate: number;
    roi: number;
    bestCall: { raceNumber: number; tier: string; runner: string; reason: string };
    worstMiss: { raceNumber: number; ourPick: string; actualWinner: string; visibleSignal: string };
  };
  races: DeepRacePostmortem[];
  lessons: string[];
  systemicFlags: string[];
}

// ── Fusion Replay (PR #28) ────────────────────────────────────────────────
// Re-runs an already-graded card through PR #27's tier-tuning v2 rules against
// the PRESERVED predictions snapshot (no re-ingest), and reports per-race the
// original tier/top-pick vs. the replayed one, which v2 rules fired, and — for
// graded races — whether the new logic would have caught (or lost) the winner.
export interface FusionRaceDiff {
  raceNumber: number;
  actualWinner: { program: string; horse: string };
  original: { tier: string; topPick: string; rating: number };
  replayed: { tier: string; topPick: string; rating: number };
  changed: boolean;
  newFlags: string[];
  rulesFired: string[]; // ["DUAL_EARNED_CLASS_GATE", "RATING_GAP_PENALTY", ...]
  wouldHaveCaught: boolean; // would the new top pick have won?
  wouldHaveLost: boolean; // did the old top pick win but new logic flipped away?
}

export interface FusionReplay {
  cardId: number;
  track: string;
  date: string;
  generatedAt: string;
  raceCount: number;
  graded: number;
  diffs: FusionRaceDiff[];
  summary: {
    tierChanges: number; // how many races changed tier
    flagsAdded: number; // total v2 flags surfaced across the card
    missesCaught: number; // races where new logic would have flipped to the winner
    missesIntroduced: number; // races where new logic flipped AWAY from a winner
    netImprovement: number; // missesCaught - missesIntroduced
  };
}

// A single proposed (and later applied) tier/pick change for one race.
export const tierChangeSchema = z.object({
  raceId: z.number().int(),
  horsePgm: z.string().optional(),
  horseName: z.string().optional(),
  oldTier: z.enum(["SNIPER", "EDGE", "DUAL", "RECON", "PASS"]),
  newTier: z.enum(["SNIPER", "EDGE", "DUAL", "RECON", "PASS"]),
  reason: z.string(),
});
export type TierChange = z.infer<typeof tierChangeSchema>;

// Settings additions (EEA): API keys + LLM/figure config live in settings table.
export const updatePredictionSchema = z.object({
  llmReasoning: z.string().optional(),
  tierAssigned: z.enum(["SNIPER", "EDGE", "DUAL", "RECON", "PASS"]).optional(),
  rank: z.number().int().optional(),
});

// ── Swing Scout (PR: feat/swing-scout) ────────────────────────────────────
// Stock swing-trading positions and daily scanner briefings. Isolated from
// the horse-racing tables; no relations to cards/races.

export const swingPositions = sqliteTable("swing_positions", {
  id:           integer("id").primaryKey({ autoIncrement: true }),
  ticker:       text("ticker").notNull(),
  setup:        text("setup").notNull(), // "A" | "B" | "A-cusp"
  status:       text("status", { enum: ["open", "closed", "cancelled", "watch"] }).notNull().default("open"),
  openedAt:     text("opened_at").notNull(),
  closedAt:     text("closed_at"),
  entryPrice:   real("entry_price").notNull(),
  plannedEntry: real("planned_entry"),
  stop:         real("stop").notNull(),
  target:       real("target").notNull(),
  shares:       integer("shares").notNull(),
  riskDollars:  real("risk_dollars").notNull(),
  earningsDate: text("earnings_date"),
  hardExitBy:   text("hard_exit_by"),
  exitPrice:    real("exit_price"),
  exitReason:   text("exit_reason", { enum: ["target", "stop", "earnings", "manual"] }),
  pnlDollars:   real("pnl_dollars"),
  pnlPct:       real("pnl_pct"),
  notes:        text("notes"),
  createdAt:    text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt:    text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
export type SwingPosition = typeof swingPositions.$inferSelect;
export type InsertSwingPosition = typeof swingPositions.$inferInsert;

export const insertSwingPositionSchema = createInsertSchema(swingPositions).omit({
  id: true, createdAt: true, updatedAt: true,
});

export const updateSwingPositionSchema = z.object({
  status: z.enum(["open", "closed", "cancelled", "watch"]).optional(),
  entryPrice: z.number().positive().optional(),
  stop: z.number().positive().optional(),
  target: z.number().positive().optional(),
  shares: z.number().int().positive().optional(),
  closedAt: z.string().nullable().optional(),
  exitPrice: z.number().positive().nullable().optional(),
  exitReason: z.enum(["target", "stop", "earnings", "manual"]).nullable().optional(),
  pnlDollars: z.number().nullable().optional(),
  pnlPct: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
  earningsDate: z.string().nullable().optional(),
  hardExitBy: z.string().nullable().optional(),
});
export type UpdateSwingPosition = z.infer<typeof updateSwingPositionSchema>;

export const swingBriefings = sqliteTable("swing_briefings", {
  id:          integer("id").primaryKey({ autoIncrement: true }),
  date:        text("date").notNull().unique(),
  generatedAt: text("generated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  payloadJson: text("payload_json").notNull(),
  summaryMd:   text("summary_md").notNull(),
});
export type SwingBriefing = typeof swingBriefings.$inferSelect;

export const swingScanCandidates = sqliteTable("swing_scan_candidates", {
  id:                integer("id").primaryKey({ autoIncrement: true }),
  briefingId:        integer("briefing_id").notNull().references(() => swingBriefings.id, { onDelete: "cascade" }),
  ticker:            text("ticker").notNull(),
  setup:             text("setup").notNull(),
  scanDate:          text("scan_date").notNull(),
  close:             real("close").notNull(),
  suggestedEntry:    real("suggested_entry").notNull(),
  suggestedStop:     real("suggested_stop").notNull(),
  suggestedTarget:   real("suggested_target").notNull(),
  rsi14:             real("rsi14"),
  atr14:             real("atr14"),
  ema20:             real("ema20"),
  distFrom52whPct:   real("dist_from_52wh_pct"),
  volSurgeX:         real("vol_surge_x"),
  dollarVolM:        real("dollar_vol_m"),
  tightness:         real("tightness"),
  earningsDate:      text("earnings_date"),
  waitingFor:        text("waiting_for"),
});
export type SwingScanCandidate = typeof swingScanCandidates.$inferSelect;

// Structured shape of the JSON payload stored on swing_briefings.payloadJson.
export interface SwingBriefingPayload {
  asOfDate: string; // YYYY-MM-DD (ET calendar day the briefing represents)
  scanDate: string; // YYYY-MM-DD (last OHLCV bar the scanner evaluated)
  bankroll: number;
  openPositions: Array<{
    id: number;
    ticker: string;
    setup: string;
    entryPrice: number;
    lastPrice: number | null;
    stop: number;
    target: number;
    shares: number;
    daysHeld: number;
    unrealizedPnl: number | null;
    unrealizedPnlPct: number | null;
    distToStopPct: number | null;
    distToTargetPct: number | null;
    earningsDate: string | null;
    hardExitBy: string | null;
    daysToHardExit: number | null;
    urgency: "normal" | "watch" | "exit_soon" | "exit_today";
    note: string;
  }>;
  newFiredSignals: Array<{
    ticker: string; setup: string; entry: number; stop: number; target: number;
    rsi14: number | null; distFrom52whPct: number | null; volSurgeX: number | null;
    earningsDate: string | null; note: string;
  }>;
  cuspCandidates: Array<{
    ticker: string; close: number; entry: number; stop: number; target: number;
    rsi14: number | null; tightness: number | null; earningsDate: string | null;
    waitingFor: string; note: string;
  }>;
  portfolioSummary: {
    positionsOpen: number;
    totalDeployed: number;
    totalRiskDollars: number;
    unrealizedPnl: number | null;
  };
  headline: string;
}
