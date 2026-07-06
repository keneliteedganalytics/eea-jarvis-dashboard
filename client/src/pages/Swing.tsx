// Swing Scout — daily stock briefing for open positions and new signals.
//
// Renders the latest briefing from /api/swing/briefings/latest. Three sections:
//   1. Open positions (with stop/target proximity + hard-exit-by warnings)
//   2. New fired signals (enter at Monday open — or whenever scanner detected)
//   3. Cusp candidates (waiting for a confirming bar)
//
// A daily Perplexity task runs the scanner + POSTs the briefing overnight
// so the /swing page is always fresh at open. Ken also gets an email at 7am ET.

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { TrendingUp, AlertTriangle, Clock, ChevronDown, ChevronUp } from "lucide-react";
import type { SwingBriefingPayload, SwingScanCandidate } from "@shared/schema";

interface BriefingResponse {
  id: number;
  date: string;
  generatedAt: string;
  payload: SwingBriefingPayload;
  summaryMd: string;
  candidates: SwingScanCandidate[];
}

const fmtUSD = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const fmtUSD2 = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtPct = (n: number | null | undefined, digits = 2) =>
  n == null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(digits)}%`;
const fmtDate = (s: string | null | undefined) => s ?? "—";

function UrgencyPill({ urgency }: { urgency: string }) {
  const cfg: Record<string, { label: string; cls: string }> = {
    normal:     { label: "Hold",       cls: "bg-slate-700/40 text-slate-brand border-slate-600/50" },
    watch:      { label: "Watch",      cls: "bg-blue-900/30 text-blue-200 border-blue-500/40" },
    exit_soon:  { label: "Exit soon",  cls: "bg-amber-900/30 text-amber-200 border-amber-500/40" },
    exit_today: { label: "EXIT TODAY", cls: "bg-red-900/40 text-red-200 border-red-500/50 font-bold" },
  };
  const c = cfg[urgency] ?? cfg.normal;
  return (
    <span className={cn("inline-flex items-center rounded px-2 py-0.5 text-xs uppercase tracking-wide border tabular-nums", c.cls)}>
      {c.label}
    </span>
  );
}

function SetupBadge({ setup }: { setup: string }) {
  const isCusp = setup.toLowerCase().includes("cusp");
  const isB = setup === "B";
  return (
    <span className={cn(
      "inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold border",
      isCusp ? "bg-gold/10 text-gold-light border-gold/30" :
      isB    ? "bg-purple-900/30 text-purple-200 border-purple-500/40" :
               "bg-emerald-900/30 text-emerald-200 border-emerald-500/40",
    )}>
      Setup {setup}
    </span>
  );
}

function SectionHeader({ icon: Icon, title, count }: { icon: React.ComponentType<{ className?: string }>; title: string; count: number }) {
  return (
    <div className="flex items-center gap-3 mb-3">
      <Icon className="h-5 w-5 text-gold" />
      <h2 className="font-display font-black text-xl text-silver">{title}</h2>
      <span className="text-xs tabular-nums text-muted-brand">({count})</span>
    </div>
  );
}

function OpenPositionsTable({ positions }: { positions: SwingBriefingPayload["openPositions"] }) {
  if (positions.length === 0) return <p className="text-sm text-muted-brand">No open positions.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-gold/15 bg-navy-card">
      <table className="w-full text-sm tabular-nums">
        <thead className="bg-navy-section/60 text-xs uppercase tracking-wide text-muted-brand">
          <tr>
            <th className="px-3 py-2 text-left">Ticker</th>
            <th className="px-3 py-2 text-left">Setup</th>
            <th className="px-3 py-2 text-right">Entry</th>
            <th className="px-3 py-2 text-right">Last</th>
            <th className="px-3 py-2 text-right">Stop</th>
            <th className="px-3 py-2 text-right">Target</th>
            <th className="px-3 py-2 text-right">Shares</th>
            <th className="px-3 py-2 text-right">P/L $</th>
            <th className="px-3 py-2 text-right">P/L %</th>
            <th className="px-3 py-2 text-right">To Stop</th>
            <th className="px-3 py-2 text-right">To Target</th>
            <th className="px-3 py-2 text-left">Earnings</th>
            <th className="px-3 py-2 text-left">Status</th>
          </tr>
        </thead>
        <tbody>
          {positions.map((p) => {
            const pnlPos = (p.unrealizedPnl ?? 0) >= 0;
            return (
              <tr key={p.id} className="border-t border-gold/10 hover:bg-navy-section/40">
                <td className="px-3 py-2 font-mono font-bold text-silver">{p.ticker}</td>
                <td className="px-3 py-2"><SetupBadge setup={p.setup} /></td>
                <td className="px-3 py-2 text-right">{fmtUSD2(p.entryPrice)}</td>
                <td className="px-3 py-2 text-right">{fmtUSD2(p.lastPrice)}</td>
                <td className="px-3 py-2 text-right text-red-300">{fmtUSD2(p.stop)}</td>
                <td className="px-3 py-2 text-right text-emerald-300">{fmtUSD2(p.target)}</td>
                <td className="px-3 py-2 text-right">{p.shares}</td>
                <td className={cn("px-3 py-2 text-right font-semibold", pnlPos ? "text-emerald-300" : "text-red-300")}>
                  {fmtUSD(p.unrealizedPnl)}
                </td>
                <td className={cn("px-3 py-2 text-right", pnlPos ? "text-emerald-300" : "text-red-300")}>
                  {fmtPct(p.unrealizedPnlPct)}
                </td>
                <td className="px-3 py-2 text-right text-red-300/70">{fmtPct(p.distToStopPct)}</td>
                <td className="px-3 py-2 text-right text-emerald-300/70">{fmtPct(p.distToTargetPct)}</td>
                <td className="px-3 py-2 text-left text-xs">
                  {p.earningsDate ? (
                    <div>
                      <div>{p.earningsDate}</div>
                      {p.hardExitBy && (
                        <div className="text-amber-300/80">exit by {p.hardExitBy}</div>
                      )}
                    </div>
                  ) : (
                    <span className="text-muted-brand">—</span>
                  )}
                </td>
                <td className="px-3 py-2"><UrgencyPill urgency={p.urgency} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function NewSignalsGrid({ signals }: { signals: SwingBriefingPayload["newFiredSignals"] }) {
  if (signals.length === 0) {
    return <p className="text-sm text-muted-brand">No new signals fired overnight.</p>;
  }
  return (
    <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
      {signals.map((s) => (
        <div key={s.ticker} className="rounded-xl border border-emerald-500/30 bg-navy-card p-4">
          <div className="flex items-center justify-between">
            <div className="font-mono font-black text-lg text-silver">{s.ticker}</div>
            <SetupBadge setup={s.setup} />
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-y-1 text-sm tabular-nums">
            <dt className="text-muted-brand">Entry</dt>
            <dd className="col-span-2 text-right">{fmtUSD2(s.entry)}</dd>
            <dt className="text-muted-brand">Stop</dt>
            <dd className="col-span-2 text-right text-red-300">{fmtUSD2(s.stop)}</dd>
            <dt className="text-muted-brand">Target</dt>
            <dd className="col-span-2 text-right text-emerald-300">{fmtUSD2(s.target)}</dd>
            <dt className="text-muted-brand">RSI</dt>
            <dd className="col-span-2 text-right">{s.rsi14?.toFixed(1) ?? "—"}</dd>
            <dt className="text-muted-brand">Vol surge</dt>
            <dd className="col-span-2 text-right">{s.volSurgeX ? `${s.volSurgeX.toFixed(2)}×` : "—"}</dd>
            <dt className="text-muted-brand">52wH dist</dt>
            <dd className="col-span-2 text-right">{fmtPct(s.distFrom52whPct)}</dd>
            <dt className="text-muted-brand">Earnings</dt>
            <dd className="col-span-2 text-right">{fmtDate(s.earningsDate)}</dd>
          </dl>
          {s.note && <p className="mt-3 text-xs text-slate-brand leading-relaxed">{s.note}</p>}
        </div>
      ))}
    </div>
  );
}

function CuspTable({ cusps }: { cusps: SwingBriefingPayload["cuspCandidates"] }) {
  const [expanded, setExpanded] = useState(false);
  if (cusps.length === 0) return <p className="text-sm text-muted-brand">No cusp candidates.</p>;
  const visible = expanded ? cusps : cusps.slice(0, 6);
  return (
    <div>
      <div className="overflow-x-auto rounded-xl border border-gold/15 bg-navy-card">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-navy-section/60 text-xs uppercase tracking-wide text-muted-brand">
            <tr>
              <th className="px-3 py-2 text-left">Ticker</th>
              <th className="px-3 py-2 text-right">Close</th>
              <th className="px-3 py-2 text-right">Entry</th>
              <th className="px-3 py-2 text-right">Stop</th>
              <th className="px-3 py-2 text-right">Target</th>
              <th className="px-3 py-2 text-right">RSI</th>
              <th className="px-3 py-2 text-right">Tight</th>
              <th className="px-3 py-2 text-left">Earnings</th>
              <th className="px-3 py-2 text-left">Waiting for</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((c) => (
              <tr key={c.ticker} className="border-t border-gold/10 hover:bg-navy-section/40">
                <td className="px-3 py-2 font-mono font-bold text-silver">{c.ticker}</td>
                <td className="px-3 py-2 text-right">{fmtUSD2(c.close)}</td>
                <td className="px-3 py-2 text-right">{fmtUSD2(c.entry)}</td>
                <td className="px-3 py-2 text-right text-red-300">{fmtUSD2(c.stop)}</td>
                <td className="px-3 py-2 text-right text-emerald-300">{fmtUSD2(c.target)}</td>
                <td className="px-3 py-2 text-right">{c.rsi14?.toFixed(1) ?? "—"}</td>
                <td className="px-3 py-2 text-right">{c.tightness?.toFixed(2) ?? "—"}</td>
                <td className="px-3 py-2 text-left">{fmtDate(c.earningsDate)}</td>
                <td className="px-3 py-2 text-left text-xs text-slate-brand">{c.waitingFor}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cusps.length > 6 && (
        <div className="mt-2 text-center">
          <Button variant="ghost" size="sm" onClick={() => setExpanded(!expanded)} className="text-gold-light hover:text-gold">
            {expanded ? <><ChevronUp className="mr-1 h-4 w-4" />Show top 6</> : <><ChevronDown className="mr-1 h-4 w-4" />Show all {cusps.length}</>}
          </Button>
        </div>
      )}
    </div>
  );
}

function PortfolioSummary({ summary, headline }: { summary: SwingBriefingPayload["portfolioSummary"]; headline: string }) {
  const items = [
    { label: "Open positions", value: summary.positionsOpen.toString() },
    { label: "Deployed", value: fmtUSD(summary.totalDeployed) },
    { label: "Total risk", value: fmtUSD(summary.totalRiskDollars) },
    { label: "Unrealized P/L", value: fmtUSD(summary.unrealizedPnl), pnl: true, value_raw: summary.unrealizedPnl },
  ];
  return (
    <div className="rounded-xl border border-gold/15 bg-navy-card p-4 sm:p-5">
      <p className="text-sm leading-relaxed text-silver">{headline}</p>
      <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        {items.map((it) => (
          <div key={it.label}>
            <dt className="text-xs uppercase tracking-wide text-muted-brand">{it.label}</dt>
            <dd className={cn(
              "mt-1 font-display text-xl font-black tabular-nums",
              it.pnl && it.value_raw != null ? (it.value_raw >= 0 ? "text-emerald-300" : "text-red-300") : "text-gold-light",
            )}>{it.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function Swing() {
  const { data, isLoading, error } = useQuery<BriefingResponse>({
    queryKey: ["/api/swing/briefings/latest"],
  });

  if (isLoading) {
    return <div className="p-6 text-slate-brand">Loading briefing…</div>;
  }
  if (error || !data) {
    return (
      <div className="p-6 max-w-2xl">
        <h1 className="font-display font-black text-2xl text-silver">Swing Scout</h1>
        <p className="mt-3 text-sm text-slate-brand">
          No briefing yet. The daily task will post one overnight — check back after 7:00 AM ET,
          or POST a briefing to <code className="rounded bg-navy-section px-1 py-0.5 text-gold-light">/api/swing/briefings</code>.
        </p>
      </div>
    );
  }

  const { payload } = data;
  const exitTodayCount = payload.openPositions.filter(p => p.urgency === "exit_today").length;

  return (
    <div className="p-4 sm:p-6 max-w-[1400px] mx-auto pb-28">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <div className="flex items-center gap-3">
            <TrendingUp className="h-7 w-7 text-gold" />
            <h1 className="font-display font-black text-3xl text-silver">Swing Scout</h1>
          </div>
          <p className="mt-1 text-sm text-muted-brand">
            Briefing for {payload.asOfDate} · scan bar {payload.scanDate} · generated {new Date(data.generatedAt).toLocaleString()}
          </p>
        </div>
        {exitTodayCount > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-red-500/50 bg-red-900/30 px-3 py-2">
            <AlertTriangle className="h-5 w-5 text-red-300" />
            <span className="text-sm font-semibold text-red-200 tabular-nums">
              {exitTodayCount} position{exitTodayCount > 1 ? "s" : ""} must exit today
            </span>
          </div>
        )}
      </div>

      {/* Portfolio summary */}
      <div className="mt-6">
        <PortfolioSummary summary={payload.portfolioSummary} headline={payload.headline} />
      </div>

      {/* Open positions */}
      <section className="mt-8">
        <SectionHeader icon={TrendingUp} title="Open Positions" count={payload.openPositions.length} />
        <OpenPositionsTable positions={payload.openPositions} />
      </section>

      {/* New fired signals */}
      <section className="mt-8">
        <SectionHeader icon={Clock} title="New Signals — Enter Today" count={payload.newFiredSignals.length} />
        <NewSignalsGrid signals={payload.newFiredSignals} />
      </section>

      {/* Cusp candidates */}
      <section className="mt-8">
        <SectionHeader icon={Clock} title="Cusp Watch — Waiting on Confirm" count={payload.cuspCandidates.length} />
        <CuspTable cusps={payload.cuspCandidates} />
      </section>
    </div>
  );
}
