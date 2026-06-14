import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import type { Card, CardWithRaces } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/brand/TierPill";
import { useToast } from "@/hooks/use-toast";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List as ListIcon,
  Printer,
  Eye,
  Zap,
} from "lucide-react";

// ── Track filter set (spec) ────────────────────────────────────────────────
const TRACKS = [
  "Belmont",
  "Charles Town",
  "Churchill Downs",
  "Penn National",
  "Thistledown",
  "Assiniboia Downs",
  "Saratoga",
  "Finger Lakes",
] as const;

// Short chip code for the month grid, e.g. "Belmont Park" → "BEL".
function trackCode(track: string): string {
  const cleaned = track.replace(/\b(park|downs|national|town)\b/gi, "").trim();
  const word = (cleaned || track).split(/\s+/)[0];
  return word.slice(0, 3).toUpperCase();
}

// Today's date as YYYY-MM-DD in ET — race day is interpreted in ET (matches the
// auto-promote cron), so "Today"/"Past"/"Upcoming" buckets line up with promotion.
function etTodayStr(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// Status → chip color. blue = staged, green = active, gray = archived/completed.
function statusTone(status: string): string {
  switch (status) {
    case "staged":
      return "border-sky-400/40 bg-sky-400/10 text-sky-300";
    case "active":
      return "border-win/40 bg-win/10 text-win";
    default:
      return "border-slate-brand/30 bg-white/[0.05] text-muted-brand";
  }
}

type StatusFilter = "upcoming" | "today" | "past" | "all";

// A calendar card row enriched with the tier mix + total cost we derive from
// the card's full detail (the list endpoint returns only the bare Card).
interface EnrichedCard extends Card {
  tierMix?: Record<string, number>;
  totalCost?: number;
}

// Parse a YYYY-MM-DD string to a local Date at noon (avoids DST edge cases when
// only the calendar date matters).
function parseYmd(d: string): Date {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, day ?? 1, 12, 0, 0, 0);
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// Derive tier mix + total cost from a card's races (best-effort; undefined until
// the per-card detail query resolves).
function enrich(card: Card, detail: CardWithRaces | undefined): EnrichedCard {
  if (!detail) return card;
  const tierMix: Record<string, number> = {};
  let totalCost = 0;
  for (const r of detail.races) {
    if (r.tier) tierMix[r.tier] = (tierMix[r.tier] ?? 0) + 1;
    for (const leg of r.bets?.legs ?? []) totalCost += leg.cost ?? 0;
  }
  return { ...card, tierMix, totalCost };
}

// Promote-now button + confirmation dialog, used by both views.
function PromoteNowButton({ card, onDone }: { card: Card; onDone: () => void }) {
  const { toast } = useToast();
  const mutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/cards/${card.id}/promote`, {});
      return res.json() as Promise<{ id: number; status: string }>;
    },
    onSuccess: (data) => {
      toast({
        title: "Card promoted",
        description: `${card.track} · ${card.date} is now ${data.status}.`,
      });
      onDone();
    },
    onError: (e) => {
      toast({ title: "Promote failed", description: (e as Error).message, variant: "destructive" });
    },
  });
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className="border-sky-400/40 text-sky-300 hover:bg-sky-400/10 h-7 px-2 text-xs"
          data-testid={`button-promote-${card.id}`}
        >
          <Zap className="h-3.5 w-3.5 mr-1 shrink-0" /> Promote now
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Promote this card now?</AlertDialogTitle>
          <AlertDialogDescription>
            {card.track} · {card.date} will move from STAGED to ACTIVE and appear on the
            main dashboard immediately. This skips the 12:01 AM ET auto-promote.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => mutation.mutate()}
            className="bg-gold hover:bg-gold-light text-navy-bg"
          >
            Promote now
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Per-card detail fetch so the list view can show tier mix + total cost.
function useCardDetail(id: number, enabled: boolean) {
  return useQuery<CardWithRaces>({
    queryKey: ["/api/cards", id],
    enabled,
  });
}

function StatusChip({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-display font-bold uppercase tracking-wider",
        statusTone(status),
      )}
    >
      {status}
    </span>
  );
}

// ── List row ────────────────────────────────────────────────────────────────
function ListRow({ card, onChanged }: { card: Card; onChanged: () => void }) {
  const { data: detail } = useCardDetail(card.id, true);
  const enriched = enrich(card, detail);
  const day = WEEKDAYS[parseYmd(card.date).getDay()];
  const tierStr = enriched.tierMix
    ? ["SNIPER", "EDGE", "DUAL", "RECON", "PASS"]
        .filter((t) => enriched.tierMix![t])
        .map((t) => `${enriched.tierMix![t]}${t[0]}`)
        .join(" ") || "—"
    : "…";
  return (
    <tr className="border-b border-gold/10 hover:bg-white/[0.02]" data-testid={`cal-row-${card.id}`}>
      <td className="px-3 py-2.5 tabular-nums text-silver">{card.date}</td>
      <td className="px-3 py-2.5 text-muted-brand">{day}</td>
      <td className="px-3 py-2.5 text-silver font-medium">{card.track}</td>
      <td className="px-3 py-2.5"><StatusChip status={card.status} /></td>
      <td className="px-3 py-2.5 text-slate-brand text-xs tabular-nums">{tierStr}</td>
      <td className="px-3 py-2.5 tabular-nums text-gold">
        {enriched.totalCost != null ? `$${enriched.totalCost.toFixed(2)}` : "…"}
      </td>
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <Button
            asChild
            size="sm"
            variant="outline"
            className="border-gold/30 text-gold hover:bg-gold/10 h-7 px-2 text-xs"
          >
            <Link href={`/race/${card.id}/1`} data-testid={`button-view-${card.id}`}>
              <Eye className="h-3.5 w-3.5 mr-1 shrink-0" /> View
            </Link>
          </Button>
          {card.status === "staged" && <PromoteNowButton card={card} onDone={onChanged} />}
          <Button
            size="sm"
            variant="outline"
            onClick={() => window.open(`#/print/${card.id}`, "_blank")}
            className="border-gold/30 text-gold hover:bg-gold/10 h-7 px-2 text-xs"
            data-testid={`button-pdf-${card.id}`}
          >
            <Printer className="h-3.5 w-3.5 mr-1 shrink-0" /> PDF
          </Button>
        </div>
      </td>
    </tr>
  );
}

export default function Calendar() {
  const [view, setView] = useState<"month" | "list">("month");
  const [cursor, setCursor] = useState(() => {
    const t = parseYmd(etTodayStr());
    return { year: t.getFullYear(), month: t.getMonth() };
  });
  const [trackFilter, setTrackFilter] = useState<Set<string>>(new Set());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  // Fetch every card (all statuses) for the calendar.
  const { data: cards = [], refetch } = useQuery<Card[]>({
    queryKey: ["/api/cards", "all"],
    queryFn: async () => {
      const res = await fetch("/api/cards?status=all");
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });

  const today = etTodayStr();
  const onChanged = () => {
    refetch();
    queryClient.invalidateQueries({ queryKey: ["/api/cards"] });
  };

  const filtered = useMemo(() => {
    return cards.filter((c) => {
      if (trackFilter.size > 0 && !trackFilter.has(c.track)) return false;
      if (statusFilter === "today" && c.date !== today) return false;
      if (statusFilter === "upcoming" && c.date <= today) return false;
      if (statusFilter === "past" && c.date >= today) return false;
      return true;
    });
  }, [cards, trackFilter, statusFilter, today]);

  // Group filtered cards by date for the month grid.
  const byDate = useMemo(() => {
    const m = new Map<string, Card[]>();
    for (const c of filtered) {
      const arr = m.get(c.date) ?? [];
      arr.push(c);
      m.set(c.date, arr);
    }
    return m;
  }, [filtered]);

  // Chronological list: today first, then future ascending, then past descending.
  const listOrdered = useMemo(() => {
    const futureOrToday = filtered.filter((c) => c.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    const past = filtered.filter((c) => c.date < today).sort((a, b) => b.date.localeCompare(a.date));
    return [...futureOrToday, ...past];
  }, [filtered, today]);

  const toggleTrack = (t: string) =>
    setTrackFilter((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });

  // Month grid cells (leading blanks + days of month).
  const monthCells = useMemo(() => {
    const first = new Date(cursor.year, cursor.month, 1);
    const startPad = first.getDay();
    const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate();
    const cells: (string | null)[] = [];
    for (let i = 0; i < startPad; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(ymd(new Date(cursor.year, cursor.month, d)));
    return cells;
  }, [cursor]);

  const stepMonth = (delta: number) =>
    setCursor((c) => {
      const d = new Date(c.year, c.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });

  return (
    <div className="p-4 sm:p-6 max-w-[1400px] mx-auto pb-28">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-5">
        <div className="flex items-center gap-3">
          <CalendarDays className="h-6 w-6 text-gold shrink-0" />
          <div>
            <h1 className="text-xl font-display font-black text-silver tracking-wide">CALENDAR</h1>
            <div className="text-[11px] text-muted-brand">
              Staged, active &amp; archived cards. Staged cards auto-promote at 12:01 AM ET on race day.
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant={view === "month" ? "default" : "outline"}
            onClick={() => setView("month")}
            className={cn(
              "h-8 px-3 text-xs",
              view === "month"
                ? "bg-gold hover:bg-gold-light text-navy-bg"
                : "border-gold/30 text-gold hover:bg-gold/10",
            )}
            data-testid="button-view-month"
          >
            <LayoutGrid className="h-3.5 w-3.5 mr-1 shrink-0" /> Month
          </Button>
          <Button
            size="sm"
            variant={view === "list" ? "default" : "outline"}
            onClick={() => setView("list")}
            className={cn(
              "h-8 px-3 text-xs",
              view === "list"
                ? "bg-gold hover:bg-gold-light text-navy-bg"
                : "border-gold/30 text-gold hover:bg-gold/10",
            )}
            data-testid="button-view-list"
          >
            <ListIcon className="h-3.5 w-3.5 mr-1 shrink-0" /> List
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-lg border border-gold/10 bg-navy-section p-4 mb-4 space-y-3">
        <div>
          <div className="text-[10px] uppercase tracking-[0.18em] text-gold-dark font-display font-bold mb-2">
            Status
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(["all", "upcoming", "today", "past"] as StatusFilter[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                data-testid={`filter-status-${s}`}
                className="focus:outline-none focus-visible:ring-2 focus-visible:ring-gold/50 rounded-full"
              >
                <Pill variant={statusFilter === s ? "gold" : "muted"}>{s}</Pill>
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-[0.18em] text-gold-dark font-display font-bold mb-2">
            Tracks
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TRACKS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => toggleTrack(t)}
                data-testid={`filter-track-${trackCode(t)}`}
                className="focus:outline-none focus-visible:ring-2 focus-visible:ring-gold/50 rounded-full"
              >
                <Pill variant={trackFilter.has(t) ? "gold" : "muted"}>{t}</Pill>
              </button>
            ))}
            {trackFilter.size > 0 && (
              <button
                type="button"
                onClick={() => setTrackFilter(new Set())}
                className="text-[10px] text-muted-brand hover:text-silver underline ml-1"
                data-testid="filter-track-clear"
              >
                clear
              </button>
            )}
          </div>
        </div>
      </div>

      {view === "month" ? (
        <div className="rounded-xl border border-gold/15 bg-navy-card p-4">
          {/* Month nav */}
          <div className="flex items-center justify-between mb-3">
            <Button
              size="icon"
              variant="ghost"
              onClick={() => stepMonth(-1)}
              className="text-gold hover:bg-gold/10 h-8 w-8"
              data-testid="button-prev-month"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <div className="text-sm font-display font-bold text-silver tracking-wide">
              {MONTHS[cursor.month]} {cursor.year}
            </div>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => stepMonth(1)}
              className="text-gold hover:bg-gold/10 h-8 w-8"
              data-testid="button-next-month"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          {/* Weekday header */}
          <div className="grid grid-cols-7 gap-1 mb-1">
            {WEEKDAYS.map((d) => (
              <div key={d} className="text-center text-[10px] uppercase tracking-wider text-muted-brand py-1">
                {d}
              </div>
            ))}
          </div>

          {/* Day cells */}
          <div className="grid grid-cols-7 gap-1">
            {monthCells.map((date, i) => {
              if (!date) return <div key={`pad-${i}`} className="min-h-[84px]" />;
              const dayCards = byDate.get(date) ?? [];
              const isToday = date === today;
              const dayNum = parseYmd(date).getDate();
              return (
                <div
                  key={date}
                  data-testid={`cal-day-${date}`}
                  className={cn(
                    "min-h-[84px] rounded-md border p-1.5 flex flex-col gap-1",
                    isToday ? "border-gold/50 bg-gold/[0.06]" : "border-gold/10 bg-navy-section",
                  )}
                >
                  <div
                    className={cn(
                      "text-[10px] tabular-nums font-bold",
                      isToday ? "text-gold" : "text-muted-brand",
                    )}
                  >
                    {dayNum}
                  </div>
                  <div className="flex flex-col gap-1">
                    {dayCards.map((c) => (
                      <Link
                        key={c.id}
                        href={`/race/${c.id}/1`}
                        data-testid={`cal-chip-${c.id}`}
                        className={cn(
                          "block rounded border px-1.5 py-0.5 text-[9px] font-display font-bold leading-tight truncate hover:brightness-125 transition",
                          statusTone(c.status),
                        )}
                        title={`${c.track} · ${c.date} · ${c.status}`}
                      >
                        {trackCode(c.track)}
                      </Link>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-gold/15 bg-navy-card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gold/20 text-left text-[10px] uppercase tracking-wider text-gold-dark">
                <th className="px-3 py-2.5 font-display font-bold">Date</th>
                <th className="px-3 py-2.5 font-display font-bold">Day</th>
                <th className="px-3 py-2.5 font-display font-bold">Track</th>
                <th className="px-3 py-2.5 font-display font-bold">Status</th>
                <th className="px-3 py-2.5 font-display font-bold">Tier mix</th>
                <th className="px-3 py-2.5 font-display font-bold">Total cost</th>
                <th className="px-3 py-2.5 font-display font-bold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {listOrdered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-muted-brand">
                    No cards match the current filters.
                  </td>
                </tr>
              ) : (
                listOrdered.map((c) => <ListRow key={c.id} card={c} onChanged={onChanged} />)
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
