// Staged-card auto-promotion scheduler (Calendar tab feature).
//
// Fires once per day at 12:01 AM America/New_York and flips every staged card
// whose date is on/before today-ET to `active`, so future cards built ahead of
// time appear on the main dashboard automatically on race day. The repo has no
// node-cron dependency, so this is a self-rescheduling setTimeout (same style as
// equibase-cron / poller). A safety run also fires on boot to catch any card
// that came due while the server was down.

import type { IStorage } from "../storage";
import { etToday, msUntilNext1201AmEt } from "./et-time";

let timer: NodeJS.Timeout | null = null;

export function promoteDueStagedCards(storage: IStorage, now: Date = new Date()): void {
  const today = etToday(now);
  const promoted = storage.promoteStagedCardsThrough(today);
  if (promoted.length > 0) {
    console.log(
      `[promote-cron] promoted ${promoted.length} staged card(s) due on/before ${today}: ` +
        promoted.map((c) => `#${c.id} ${c.track} ${c.date}`).join(", "),
    );
  }
}

function scheduleNext(storage: IStorage): void {
  const delay = msUntilNext1201AmEt();
  timer = setTimeout(() => {
    try {
      promoteDueStagedCards(storage);
    } catch (e) {
      console.error("[promote-cron] auto-promote run failed:", e);
    } finally {
      scheduleNext(storage);
    }
  }, delay);
  timer.unref?.();
  const hrs = (delay / 3_600_000).toFixed(1);
  console.log(`[promote-cron] next staged-card auto-promote in ~${hrs}h (12:01 AM ET).`);
}

export function startPromoteCron(storage: IStorage): void {
  if (timer) return; // idempotent
  // Catch-up sweep on boot: promote anything that came due while we were down.
  try {
    promoteDueStagedCards(storage);
  } catch (e) {
    console.error("[promote-cron] boot catch-up failed:", e);
  }
  scheduleNext(storage);
}

export function stopPromoteCron(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
