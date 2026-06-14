// America/New_York (ET) wall-clock helpers for staged-card auto-promotion.
//
// Card `date` is a YYYY-MM-DD string. "Race day" is interpreted in ET per the
// Calendar feature spec ("auto-promote at 12:01 AM ET on race day"). The repo
// has no node-cron dependency, so the scheduler below is a self-rescheduling
// setTimeout (same style as equibase-cron / poller).

const ET = "America/New_York";

// Today's calendar date in ET, as YYYY-MM-DD. en-CA formats as YYYY-MM-DD.
export function etToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ET,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

// The current ET wall-clock {hour, minute} for `now`, as numbers.
function etHourMinute(now: Date): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ET,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0") % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return { hour, minute };
}

// Milliseconds from `now` until the next 12:01 AM ET. Always strictly in the
// future. We target 00:01 (not 00:00) so the day has fully rolled over in ET
// before we compare card dates, avoiding an off-by-one at the boundary.
export function msUntilNext1201AmEt(now: Date = new Date()): number {
  const { hour, minute } = etHourMinute(now);
  const minutesSinceMidnight = hour * 60 + minute;
  const target = 1; // 00:01 ET
  let deltaMin = target - minutesSinceMidnight;
  if (deltaMin <= 0) deltaMin += 24 * 60; // already at/past 00:01 → tomorrow
  // deltaMin is whole minutes to the *start* of the target minute; subtract the
  // seconds/ms already elapsed in the current minute so we land exactly on
  // hh:mm:00. Computed from ET wall-clock (not a fixed UTC offset) so it stays
  // correct across DST transitions; reschedule on each fire re-reads the clock.
  return deltaMin * 60_000 - now.getSeconds() * 1000 - now.getMilliseconds();
}
