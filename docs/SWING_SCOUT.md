# Swing Scout

Stock swing-trading module inside the Jarvis dashboard. Tracks open positions,
ingests a daily scan of the 149-ticker universe, and surfaces new signals and
cusp candidates each morning.

**Route:** `/swing` (hash router)
**API prefix:** `/api/swing/*`
**Tables:** `swing_positions`, `swing_briefings`, `swing_scan_candidates`

Isolated from the horse-racing tables — no foreign keys back to `cards`/`races`.

---

## Data model

### swing_positions
One row per swing trade. `status ∈ {open, closed, cancelled, watch}`.
`setup ∈ {"A", "B", "A-cusp"}` — fired Setup A/B or Setup A cusp (waiting for
confirming bar).

On close, `pnl_dollars = shares * (exit_price - entry_price)` and
`pnl_pct = ((exit_price - entry_price) / entry_price) * 100`.

`hard_exit_by` is the last date to exit before an earnings print — set to
2 trading days before `earnings_date` when Ken's rule is "no positions into
earnings".

### swing_briefings
One row per calendar day, keyed by `date` (UNIQUE). `payload_json` is the full
structured snapshot (open positions status + new signals + cusps + summary),
`summary_md` is the Markdown body used in the daily email.

### swing_scan_candidates
Flat list of every candidate the scanner surfaced during a briefing run. Lets
us diff RSI / distance-to-stop / tightness day-over-day for the cusp watch.

---

## API

### Positions
| Method | Path                              | Notes                          |
|--------|-----------------------------------|--------------------------------|
| GET    | `/api/swing/positions`            | `?status=open` filter          |
| POST   | `/api/swing/positions`            | Body validated by Zod          |
| GET    | `/api/swing/positions/:id`        |                                |
| PATCH  | `/api/swing/positions/:id`        | Partial update                 |
| DELETE | `/api/swing/positions/:id`        |                                |
| POST   | `/api/swing/positions/:id/close`  | `{exitPrice, exitReason}` — computes PnL |

### Briefings
| Method | Path                              | Notes                          |
|--------|-----------------------------------|--------------------------------|
| GET    | `/api/swing/briefings`            | Last N briefings (default 30)  |
| GET    | `/api/swing/briefings/latest`     | Today's briefing               |
| GET    | `/api/swing/briefings/:key`       | `key` = YYYY-MM-DD or id       |
| POST   | `/api/swing/briefings`            | Ingest from the scanner        |

---

## Daily scanner (Perplexity)

Runs at ~06:30 AM ET each weekday:

1. Pulls fresh OHLCV for the 149-ticker universe from the Perplexity finance
   provider (last 500 trading days, needed for SMA200 slope).
2. Re-runs `backtest/scanner_v2.py` — evaluates Setup A/B on the last bar and
   surfaces cusps.
3. Reads open positions from `/api/swing/positions?status=open`.
4. Computes per-position status: last price, unrealized P&L, distance to stop
   and target, days-to-hard-exit, urgency.
5. Composes `SwingBriefingPayload` JSON + Markdown summary.
6. POSTs to `/api/swing/briefings` (upserts by date).
7. Sends the Markdown summary as an email to ken@elite-edge-analytics.com
   at 7:00 AM ET.

Jarvis renders `/api/swing/briefings/latest` at `/swing`.

---

## Seeding the initial 6 positions

```bash
npx tsx scripts/seed_swing_positions.ts
```

Idempotent — safe to re-run.

If actual fill prices differ from the plan, patch them:

```bash
curl -X PATCH http://localhost:5050/api/swing/positions/1 \
  -H "Content-Type: application/json" \
  -d '{"entryPrice": 309.10}'
```

---

## Adding a new position by hand

```bash
curl -X POST http://localhost:5050/api/swing/positions \
  -H "Content-Type: application/json" \
  -d '{
    "ticker": "NVDA",
    "setup": "A",
    "status": "open",
    "openedAt": "2026-07-08",
    "entryPrice": 178.50,
    "stop": 172.00,
    "target": 191.50,
    "shares": 50,
    "riskDollars": 325,
    "earningsDate": "2026-08-20",
    "hardExitBy": "2026-08-18",
    "notes": "Setup A fired 7/7 on volume"
  }'
```

---

## Closing a position

```bash
curl -X POST http://localhost:5050/api/swing/positions/1/close \
  -H "Content-Type: application/json" \
  -d '{"exitPrice": 320.15, "exitReason": "target"}'
```

Sets `status=closed`, records `exit_price`/`exit_reason`/`closed_at`, and
computes `pnl_dollars` and `pnl_pct` automatically.
