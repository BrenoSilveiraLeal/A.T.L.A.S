"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { formatBrl } from "@/core/format";
import { appendQuotePoint } from "@/core/price-series";
import { CandleChart, type ChartMarker } from "./candle-chart";
import { readingOf, useCdi, useNews, type NewsItem } from "./news-tv";
import { AgentCard, OfficeLegend, Scoreboard, useNow, type AgentChart, type OfficeAgent } from "./office-map";

// three.js is loaded only in the browser, on the office screens.
const Office3D = dynamic(() => import("./office-3d").then((m) => m.Office3D), {
  ssr: false, loading: () => <EnteringCurtain fallback={<div className="office3d office3d-loading" role="status">Montando o escritório 3D…</div>} />,
});

/**
 * Coming in from the map (owner, 10/11/2026): the office must already be open in full screen, with no
 * stretch of the normal page while it loads. While the "atlas-entering" mark from the map is set, every
 * loading step of this page is one dark full-window screen; the office replaces it already expanded.
 */
const enteringNow = () => { try { return sessionStorage.getItem("atlas-entering") !== null; } catch { return false; } };
function EnteringCurtain({ fallback }: { fallback: React.ReactNode }) {
  const entering = useSyncExternalStore(() => () => undefined, enteringNow, () => false);
  return entering ? <div className="office3d-curtain" role="status">Entrando no escritório…</div> : <>{fallback}</>;
}
import { placeAgent } from "@/core/office";
import { committee } from "@/core/committee";
import { allocatePot, opportunityScore } from "@/core/boss";
import { forecastOpinion, type ConsensusView } from "@/core/forecast";
import { historyAgrees } from "@/core/range";
import { entryCheck, RANGE_DEFAULTS, SELLS_NEAR_HIGH } from "@/core/range";
import { HEALTH_LABELS, type CompanyHealth } from "@/core/company-health";
import type { ContextAction } from "@/core/context";
import { B3_CALENDAR, b3Session, saoPauloClock, sessionEnd } from "@/core/b3-calendar";
import { meetingClock } from "@/core/meeting";
import type { FocusTrend, Valuation } from "@/core/valuation";
import type { Meeting } from "./office-3d";
import type { HistoricalBar } from "@/providers/types";

type Row = Record<string, unknown>;
type Live = { genial: { deposited: number; free: number; confirmedDividends: number }; agents: { id: string; realBudget: number }[]; positions: Row[]; orders: Row[]; fills: Row[] };
type Floor = { paper: Record<string, Row[]> | null; decisions: Row[]; health: Record<string, CompanyHealth> | null; live: Live | null; error: string; loading: boolean };
const text = (v: unknown) => (v == null ? "—" : String(v));
const ago = (v: unknown) => {
  if (!v) return "sem registro";
  const minutes = Math.round((Date.now() - Date.parse(String(v))) / 60000);
  return minutes < 1 ? "agora" : minutes < 60 ? `há ${minutes} min` : minutes < 1440 ? `há ${Math.round(minutes / 60)} h` : `há ${Math.round(minutes / 1440)} d`;
};

function useFloor(connected: boolean, revision: number): Floor {
  const [state, setState] = useState<Floor>({ paper: null, decisions: [], health: null, live: null, error: "", loading: true });
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    const read = (path: string) => fetch(`/api/atlas/${path}`, { signal: controller.signal }).then(async (r) => {
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? "Serviço indisponível.");
      return body;
    });
    Promise.all([read("paper"), read("decisions"), read("company-health").catch(() => null), read("live").catch(() => null)])
      .then(([paper, decisions, health, live]) => !controller.signal.aborted && setState({ paper, decisions, health, live, error: "", loading: false }))
      .catch((e) => !controller.signal.aborted && setState({ paper: null, decisions: [], health: null, live: null, loading: false,
        error: e instanceof Error ? e.message : "Serviço indisponível." }));
    return () => controller.abort();
  }, [connected, revision]);
  return connected ? state : { paper: null, decisions: [], health: null, live: null, error: "", loading: false };
}

type Range = { low: number; high: number; buyBelow: number; sellAbove: number; months: number; lowDate: string | null; highDate: string | null };
type Forecast = { consensus: ConsensusView | null; history: { samples: number; average: number; upShare: number } | null; bars6m: Bar6m[]; turnCloses: number[]; collapse: number | null; valuation: Valuation | null; macro: FocusTrend | null };
type Bar6m = { date: string; open: number; high: number; low: number; close: number };

/**
 * Price now for every stock: from the Genial MetaTrader every 5 s on the owner's computer, from
 * brapi (refreshed every 30 min on its free plan) elsewhere. Also keeps today's high and low as
 * seen, to draw today's candle.
 */
const quoteDay = (at: string) => new Date(at).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
function usePrices(connected: boolean) {
  type Session = Record<string, { day: string; high: number; low: number; points: { price: number; at: string }[] }>;
  type Quotes = Record<string, { price: number; at: string; source: string }>;
  const [state, setState] = useState<{ source: string; prices: Quotes; session: Session }>({ source: "", prices: {}, session: {} });
  const acceptedPrices = useRef<Quotes>({});
  const session = useRef<Session>({});
  useEffect(() => {
    if (!connected) return;
    let stop = false, timer = 0, source = "";
    const controller = new AbortController();
    const read = async () => {
      try {
        const response = await fetch("/api/atlas/prices", { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) });
        if (!response.ok) throw new Error("PRICES_UNAVAILABLE");
        const b = await response.json();
        if (stop) return;
        source = b.source;
        for (const [ticker, q] of Object.entries(b.prices as Record<string, { price: number; at: string }>)) {
          if (!(q.price > 0) || !Number.isFinite(q.price) || !Number.isFinite(Date.parse(q.at))) continue;
          const previous = acceptedPrices.current[ticker];
          if (previous && Date.parse(previous.at) > Date.parse(q.at)) continue;
          acceptedPrices.current[ticker] = { ...q, source: b.source };
          const day = new Date(q.at).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
          const seen = session.current[ticker];
          // The session so far from the bridge's 5-minute bars, then every live quote after the last bar.
          const day5m = (b.bars?.[ticker] ?? []) as { price: number; at: string }[];
          const lastBar = day5m.length ? Date.parse(day5m[day5m.length - 1].at) : -Infinity;
          const base = day5m.length && quoteDay(day5m[0].at) === day
            ? [...day5m, ...(seen?.day === day ? seen.points : []).filter((p) => Date.parse(p.at) > lastBar)]
            : seen?.points ?? [];
          const points = appendQuotePoint(base, q);
          session.current[ticker] = seen && seen.day === day
            ? { day, high: Math.max(seen.high, q.price), low: Math.min(seen.low, q.price), points }
            : { day, high: q.price, low: q.price, points };
        }
        setState({ source: b.source, prices: { ...acceptedPrices.current }, session: { ...session.current } });
      } catch { /* Keep the last known prices and retry, including non-2xx responses. */ }
      finally { if (!stop) timer = window.setTimeout(read, source === "MT5" ? 5000 : 15000); }
    };
    void read();
    return () => { stop = true; controller.abort(); window.clearTimeout(timer); };
  }, [connected]);
  return state;
}

/** What the boss's assistant reports: the best stock outside the team from today's list. */
/**
 * Latest end-of-day team meeting (minutes saved by the scheduler after the close). Checks every 5 min,
 * every 20 s while the team waits in the room for today's minutes, so the boss opens on time.
 */
function useMeeting(connected: boolean, now: number) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const waiting = meetingClock(new Date(now), meeting).phase === "GATHERING" && meeting?.day !== saoPauloClock(new Date(now)).date;
  const tick = Math.floor(now / (waiting ? 20000 : 300000)) * (waiting ? 1 : -1);
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    fetch("/api/atlas/meeting", { signal: controller.signal }).then((r) => (r.ok ? r.json() : null))
      .then((b: { meetings?: Meeting[] } | null) => { if (!controller.signal.aborted) setMeeting(b?.meetings?.[0] ?? null); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [connected, tick]);
  return meeting;
}

function useAssistantTip(connected: boolean) {
  const [tip, setTip] = useState<string | undefined>();
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    fetch("/api/atlas/scout", { signal: controller.signal }).then((r) => (r.ok ? r.json() : null))
      .then((b: { rows?: { ticker: string; upside: number | null; good: boolean; position: number }[] } | null) => {
        const best = b?.rows?.find((r) => r.good);
        if (controller.signal.aborted) return;
        setTip(best ? `${best.ticker} está perto da mínima de 6 meses e os analistas veem ${best.upside !== null ? `+${Math.round(best.upside * 100)}%` : "alta"}. Pode ser boa para o time.`
          : "hoje nenhuma ação de fora do time está boa para comprar.");
      }).catch(() => undefined);
    return () => controller.abort();
  }, [connected]);
  return tip;
}

/** 6-month low/high and the buy/sell triggers for each stock (owner's rule). */
function useRanges(tickers: string[]) {
  const [ranges, setRanges] = useState<Record<string, { range: Range | null } & Forecast>>({});
  const key = [...tickers].sort().join(",");
  const tick = Math.floor(useNow(600000) / 600000);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    Promise.all(key.split(",").map((ticker) => fetch(`/api/atlas/levels?ticker=${encodeURIComponent(ticker)}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: ({ range?: Range | null } & Partial<Forecast>) | null) => [ticker, { range: b?.range ?? null, consensus: b?.consensus ?? null, history: b?.history ?? null, bars6m: b?.bars6m ?? [], turnCloses: b?.turnCloses ?? [], collapse: b?.collapse ?? null, valuation: b?.valuation ?? null, macro: b?.macro ?? null }] as const)
      .catch(() => [ticker, { range: null, consensus: null, history: null, bars6m: [], turnCloses: [], collapse: null, valuation: null, macro: null }] as const)))
      .then((rows) => { if (!controller.signal.aborted) setRanges(Object.fromEntries(rows)); });
    return () => controller.abort();
  }, [key, tick]);
  return ranges;
}

/** Daily candles of every team stock for the desk monitors (cached server-side; refreshed every 10 min). */
function useCharts(tickers: string[]) {
  const [charts, setCharts] = useState<Record<string, AgentChart["bars"]>>({});
  const key = [...tickers].sort().join(",");
  const tick = Math.floor(useNow(600000) / 600000);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    Promise.all(key.split(",").map((ticker) => fetch(`/api/atlas/history?ticker=${encodeURIComponent(ticker)}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { bars?: HistoricalBar[] } | null) => [ticker, (b?.bars ?? []).slice(-60).map((x) => ({
        open: Number(x.open), high: Number(x.high), low: Number(x.low), close: Number(x.close), date: saoPauloClock(new Date(x.timestamp)).date }))] as const)
      .catch(() => [ticker, []] as const)))
      .then((rows) => { if (!controller.signal.aborted) setCharts(Object.fromEntries(rows)); });
    return () => controller.abort();
  }, [key, tick]);
  return charts;
}

/**
 * The office. `mode`: "full" (office page: scoreboard, 3D office and what each AI is doing),
 * "summary" (without the team list) or "tv" (full-screen broadcast). Refreshes every 30 s.
 */
export function AgentFloor({ connected, revision, tv = false, mode }: { connected: boolean; revision: number; tv?: boolean; mode?: "full" | "summary" | "tv" }) {
  const view = mode ?? (tv ? "tv" : "full");
  const now = useNow(30000);
  // "/app?ia=Ana" opens that agent's card directly.
  const [selected, setSelected] = useState(() => (typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("ia") ?? ""));
  const floor = useFloor(connected, revision + Math.floor(now / 30000));
  const news = useNews(connected);
  const paper = floor.paper ?? {};
  const assets = paper.assets ?? [];
  const charts = useCharts(assets.map((a) => text(a.ticker)));
  const ranges = useRanges(assets.map((a) => text(a.ticker)));
  const live = usePrices(connected);
  const tip = useAssistantTip(connected);
  const meeting = useMeeting(connected, now);
  const tvTick = Math.floor(useNow(15000) / 15000);
  const account = paper.paper_accounts?.[0];
  const cdiPct = useCdi(account?.created_at ? String(account.created_at).slice(0, 10) : null);
  // Without the database the office still opens, empty, to show its design (owner, 01/11/2026: "faça
  // ele abrir mesmo que sem o banco conectado, quero ver o design"): no agents, no numbers, nothing invented.
  if (!connected) return view === "tv" ? null : (
    <Office3D agents={[]} boss={null} tvHeadline={{ title: "Sem banco de dados conectado: o escritório aparece vazio, só o design.", source: "ATLAS" }}
      tvLines={[["Resultado real", "—", "#a9b6cc"], ["CDI no período", "—", "#a9b6cc"]]} selected={null} onSelect={() => undefined} buildingLink />
  );
  if (floor.loading) return <EnteringCurtain fallback={<div className="loading-state" role="status">Abrindo o escritório…</div>} />;
  if (floor.error) return <div className="notice error-text" role="alert">{floor.error}</div>;
  const agents = paper.agents ?? [], vitals = paper.paper_agent_vitals ?? [];
  if (!agents.length) return (
    <section className="panel empty-floor">
      <h2>O escritório está vazio.</h2>
      <p>Nenhuma IA contratada. Peça ao Claude Code para criar uma IA para uma ação.</p>
    </section>
  );
  const vitalOf = (id: unknown) => vitals.find((v) => v.agent_id === id);
  const alive = agents.filter((a) => !["DEAD", "FIRED"].includes(text(a.status)));
  const session = b3Session(new Date(now));
  // Working day: from 09:45 (before the open) until 17:00 on B3 trading days.
  const clock = saoPauloClock(new Date(now));
  const workTime = !["Sat", "Sun"].includes(clock.weekday) && !B3_CALENDAR[clock.year]?.closed[clock.date] && clock.time >= "09:45" && clock.time < sessionEnd(clock.date);
  const maxLossPct = Number(account?.agent_max_loss_pct ?? 40);
  // The boss compares the six stocks: the ones in their buy zone get the pot, best first.
  const priceNow = (agent: Row) => {
    const ticker = text(assets.find((a) => a.id === agent.asset_id)?.ticker);
    const vital = vitalOf(agent.id);
    return live.prices[ticker]?.price ?? (vital?.mark_price != null ? Number(vital.mark_price) : charts[ticker]?.at(-1)?.close ?? null);
  };
  const potShares = allocatePot(floor.live?.genial.free ?? 0, alive.flatMap((agent) => {
    const ticker = text(assets.find((a) => a.id === agent.asset_id)?.ticker);
    const r = ranges[ticker]?.range, price = priceNow(agent), level = ranges[ticker]?.collapse != null ? "PERIGO" : floor.health?.[ticker]?.level;
    const fo = forecastOpinion(price, ranges[ticker]?.consensus ?? null);
    return r && price !== null && price <= r.buyBelow && entryCheck(ranges[ticker]?.turnCloses ?? [], price, r.low).ok && level !== "PERIGO" && fo.vote !== "CONTRA" && historyAgrees(ranges[ticker]?.history)
      ? [{ agentId: text(agent.id), price, fee: 0.99, score: opportunityScore(price, r.low, r.high, level === "ATENCAO", fo.upside) }] : [];
  }));
  // The whole team at once, as the autopilot reads it (lib/autopilot teamMarket): stocks 10%+ below
  // their highest close of the last 20 sessions.
  const known = alive.map((a) => ranges[text(assets.find((x) => x.id === a.asset_id)?.ticker)]?.turnCloses ?? []).filter((c) => c.length >= 10);
  const market = { falling: known.filter((c) => c[c.length - 1] <= Math.max(...c) * 0.9).length, total: known.length };
  const office: OfficeAgent[] = alive.map((agent) => {
    const asset = assets.find((a) => a.id === agent.asset_id);
    const ticker = text(asset?.ticker);
    // Real money only: shares, cost and orders come from the Genial account (live_*).
    const position = (floor.live?.positions ?? []).find((p) => p.agent_id === agent.id && p.ticker === ticker);
    const holding = Number(position?.quantity ?? 0), cost = Number(position?.cost ?? 0), realized = Number(position?.realized_pnl ?? 0);
    const averageCost = holding > 0 ? cost / holding : null;
    const order = (floor.live?.orders ?? []).find((o) => o.agent_id === agent.id && ACTIVE_ORDER.includes(String(o.status)));
    const headline = recentHeadline(news.items, ticker);
    const fresh = headline !== null && now - Date.parse(headline.item.published_at) < 3600000;
    const place = placeAgent({ id: text(agent.id), status: text(agent.status), enabled: agent.enabled !== false, autopilot: agent.autopilot !== false,
      holding, openOrder: order ? { side: order.side === "SELL" ? "SELL" : "BUY" } : null,
      lastAnalysisAt: agent.last_analysis_at ? String(agent.last_analysis_at) : null, freshNews: fresh, marketOpen: session.status === "OPEN", workTime, now });
    const vital = vitalOf(agent.id);
    const daily = charts[ticker] ?? [];
    const quote = live.prices[ticker];
    const last = quote ? quote.price : vital?.mark_price != null ? Number(vital.mark_price) : null;
    // Today's candle, moving with the price: from the last close to the price now.
    const seen = live.session[ticker];
    // Only finished sessions: the free feed may already carry today's unfinished bar.
    const today = saoPauloClock(new Date(now)).date;
    const done = daily.filter((b) => !b.date || b.date < today);
    const prevClose = done.at(-1)?.close;
    const bars = quote && prevClose && session.status === "OPEN" && seen?.day === today
      ? [...done.slice(-59), { open: prevClose, high: Math.max(prevClose, seen?.high ?? quote.price), low: Math.min(prevClose, seen?.low ?? quote.price), close: quote.price }]
      : daily;
    // What the boss would release to this agent now (0 when its stock is not in its buy zone).
    const budget = potShares[text(agent.id)] ?? 0;
    const range = ranges[ticker]?.range ?? null;
    const forecast = ranges[ticker]?.consensus ?? null, history = ranges[ticker]?.history ?? null;
    const h = floor.health?.[ticker];
    // A collapse counts as danger for the council's balance-sheet specialist (no purchase).
    const fallen = ranges[ticker]?.collapse ?? null;
    const health = fallen !== null ? { level: "PERIGO" as const, reason: `a ação desabou ${Math.round(fallen * 100)}% do topo e não se recuperou` }
      : h ? { level: h.level, reason: h.reasons[0] ?? "" } : null;
    const decision = floor.decisions.find((d) => d.agent_id === agent.id);
    const ctx = (decision?.inputs as { context?: { action: ContextAction; reasons?: { text: string }[] } } | undefined)?.context;
    const debate = committee({
      context: ctx ? { action: ctx.action, summary: ctx.reasons?.[0]?.text ?? "" } : null, health, market,
      holding, averageCost, price: last ?? bars.at(-1)?.close ?? null,
      budgetRoom: budget, range, minGainPct: RANGE_DEFAULTS.minGainPct, forecast, history, recent: ranges[ticker]?.turnCloses,
      valuation: ranges[ticker]?.valuation ?? null, macro: ranges[ticker]?.macro ?? null,
    });
    return { id: text(agent.id), name: text(agent.name), ticker, company: text(asset?.company_name ?? ticker), ...place,
      pnl: holding > 0 || realized ? realized + holding * (last ?? bars.at(-1)?.close ?? averageCost ?? 0) - cost : null,
      life: vital ? Number(vital.life_pct) : null, budget, holding, paidTotal: cost,
      events: agentEvents(text(agent.id), floor.live, paper.paper_proposals ?? [], String(paper.paper_book_restarts?.[0]?.started_at ?? "")),
      maxLoss: (budget * maxLossPct) / 100, nextAnalysisAt: agent.next_analysis_at ? String(agent.next_analysis_at) : null,
      headline: headline ? { title: headline.item.title, url: headline.item.url, direction: headline.tag.direction } : null,
      chart: { bars, last, prev: prevClose ?? null }, health, debate, range, priceSource: quote?.source ?? live.source,
      liveQuote: quote ? { price: quote.price, at: quote.at, source: quote.source, points: seen?.points ?? [] } : null,
      forecast, history, bars6m: ranges[ticker]?.bars6m ?? [],
      marketOpen: session.status === "OPEN" };
  });
  const items = news.items ?? [];
  // The office TV goes through the eight newest headlines, one every 15 s (owner, 26/10/2026: it used to
  // stay on the newest headline about a team stock, which could be two days old).
  const fresh = items.slice(0, 8);
  const top = fresh.length ? fresh[tvTick % fresh.length] : null;
  const totalPnl = office.reduce((sum, a) => sum + (a.pnl ?? 0), 0) + (floor.live?.genial.confirmedDividends ?? 0);
  const chosen = office.find((a) => a.id === selected || a.name === selected) ?? null;
  const band = items.slice(0, 14);
  return (
    <>
      <div className={`office ${view === "tv" ? "office-tv-mode" : ""}`}>
        <Scoreboard initial={floor.live ? floor.live.genial.deposited : null} free={floor.live ? floor.live.genial.free : null} pnl={totalPnl} cdiPct={cdiPct}
          marketOpen={session.status === "OPEN"}
          marketNote={session.status === "OPEN" ? "As IAs podem comprar e vender (10h05 às 16h50)." : `${session.reason} As IAs só operam das 10h05 às 16h50 em dias úteis.`}
          alive={alive.length} total={alive.length} />
        <div className="office-stage three">
          <Office3D agents={office} assistantTip={tip} boss={floor.live ? { deposited: floor.live.genial.deposited, free: floor.live.genial.free } : null} tvHeadline={top ? { title: top.title, source: top.source } : null} selected={selected || null} meeting={meeting} buildingLink={view !== "tv"}
            onSelect={(id) => setSelected((current) => (current === id ? "" : id))}
            tvLines={[["Resultado estimado", `${totalPnl >= 0 ? "+" : "−"}${formatBrl(Math.abs(totalPnl).toFixed(2))}`, totalPnl >= 0 ? "#3dffa8" : "#ff5d7d"],
              ["CDI no período", cdiPct === null || !account ? "—" : `+${formatBrl(((Number(account.initial_cash) * cdiPct) / 100).toFixed(2))}`, "#ffc65c"],
              ["Bolsa", session.status === "OPEN" ? "Aberta" : "Fechada", session.status === "OPEN" ? "#3dffa8" : "#a9c0d6"]]} />
          <OfficeLegend />
          {view !== "tv" && <AgentCard agent={chosen} now={now} onSelect={setSelected} />}
        </div>
        {band.length > 0 && <div className="news-band office-band" aria-label="Últimas manchetes"><div className="news-band-track">
          {[...band, ...band].map((item, index) => <span key={`${item.url}-${index}`} aria-hidden={index >= band.length}>
            <strong>{item.source}</strong> {item.title}</span>)}
        </div></div>}
      </div>
      {view === "full" && <TeamStatus agents={office} onSelect={setSelected} />}
    </>
  );
}

const dayMonth = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

/** What each AI is doing, in plain words: one row per agent. */
function TeamStatus({ agents, onSelect }: { agents: OfficeAgent[]; onSelect: (id: string) => void }) {
  return (
    <section className="panel team-status">
      <div className="section-heading"><h2>O que cada IA está fazendo</h2><span className="muted">atualiza a cada 30 s</span></div>
      <ul>{agents.map((a) => {
        const price = a.chart?.last ?? a.chart?.bars.at(-1)?.close ?? null;
        return (
          <li key={a.id}>
            <button type="button" onClick={() => { onSelect(a.id); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
              <span className="team-who"><b>{a.name}</b> {a.ticker}{price !== null && <small>{formatBrl(price.toFixed(2))}</small>}</span>
              <span className="team-doing">{a.activity}</span>
              {a.debate && <span className={`team-verdict ${a.debate.verdict.toLowerCase()}`}>{a.debate.summary}</span>}
              <span className="team-facts">
                <span>{a.holding > 0 ? `${a.holding} ações a ${formatBrl((a.paidTotal / a.holding).toFixed(2))}` : "sem ações ainda"}</span>
                {a.health && <span className={`health-chip ${a.health.level.toLowerCase()}`}>{HEALTH_LABELS[a.health.level]}</span>}
                <span className={a.pnl === null || Math.abs(a.pnl) < 0.005 ? "" : a.pnl > 0 ? "up" : "down"}>
                  {a.pnl === null ? "—" : `${a.pnl >= 0 ? "+" : "−"}${formatBrl(Math.abs(a.pnl).toFixed(2))}`}</span>
              </span>
              {a.range && <span className="team-range">
                <span>Últimos 6 meses:</span>
                <span>mínima <b className="up">{formatBrl(a.range.low.toFixed(2))}</b>{a.range.lowDate ? <small> ({dayMonth(a.range.lowDate)})</small> : null}</span>
                <span>máxima <b className="down">{formatBrl(a.range.high.toFixed(2))}</b>{a.range.highDate ? <small> ({dayMonth(a.range.highDate)})</small> : null}</span>
                <span>compra até <b>{formatBrl(a.range.buyBelow.toFixed(2))}</b> · {SELLS_NEAR_HIGH ? <>vende a partir de <b>{formatBrl(a.range.sellAbove.toFixed(2))}</b></> : "segura para os dividendos"}</span>
                {price !== null && <span className="range-bar" title="posição do preço de agora entre a mínima e a máxima"><span style={{ left: `${Math.min(100, Math.max(0, ((price - a.range.low) / (a.range.high - a.range.low || 1)) * 100))}%` }} /></span>}
              </span>}
            </button>
          </li>
        );
      })}</ul>
      <p className="muted">Toque numa IA para ver a reunião dela com os 4 analistas (Otimista, Pessimista, Riscos do mundo e Realista), o consenso, o plano e a última notícia.</p>
    </section>
  );
}

const ACTIVE_ORDER = ["PENDING", "DISPATCHED", "OPEN", "PARTIALLY_FILLED", "UNKNOWN"];
const ORDER_STATUS: Record<string, string> = { PENDING: "preparando", DISPATCHED: "enviada à Genial", OPEN: "aberta na Genial",
  PARTIALLY_FILLED: "executada em parte", FILLED: "executada", CANCELLED: "cancelada", REJECTED: "recusada", EXPIRED: "expirou", UNKNOWN: "sem confirmação da Genial" };
const brl = (v: number) => formatBrl(v.toFixed(2));

/** The agent's real history, newest first: executed trades, orders sent to Genial and decisions. */
function agentEvents(agentId: string, live: Live | null, proposals: Row[], since: string) {
  const events: { at: string; text: string; tone: "up" | "down" | "info" }[] = [];
  for (const f of live?.fills ?? []) if (f.agent_id === agentId)
    events.push({ at: String(f.executed_at), tone: f.side === "BUY" ? "up" : "down",
      text: `${f.side === "BUY" ? "Comprou" : "Vendeu"} ${f.quantity} ${f.ticker} a ${brl(Number(f.price))} (taxa ${brl(Number(f.fee))})` });
  for (const o of live?.orders ?? []) if (o.agent_id === agentId && o.status !== "FILLED")
    events.push({ at: String(o.created_at), tone: "info",
      text: `Ordem de ${o.side === "BUY" ? "compra" : "venda"} de ${o.quantity} ${o.ticker} a ${brl(Number(o.limit_price))}: ${ORDER_STATUS[String(o.status)] ?? String(o.status)}${o.error ? ` (${o.error})` : ""}` });
  for (const p of proposals) if (p.agent_id === agentId && String(p.created_at) > since)
    events.push({ at: String(p.created_at), tone: "info",
      text: `Decidiu ${p.side === "BUY" ? "comprar" : "vender"}: ${String(p.reasoning_summary ?? "").replace(/^[A-Z0-9]+: /, "").replace(/ Regra [^,]+, simulação\.$/, "")}` });
  return events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
}

/** Latest headline about this stock from the last 3 hours (market-wide news excluded). */
function recentHeadline(items: NewsItem[] | null, ticker: string) {
  for (const item of items ?? []) {
    if (Date.now() - Date.parse(item.published_at) > 3 * 3600000) continue;
    const tag = readingOf(item).tags.find((t) => t.ticker === ticker);
    if (tag) return { item, tag };
  }
  return null;
}

/** Daily candles of the agent's asset (delayed brapi history, cached server-side). */
export function AgentMarket({ ticker }: { ticker: string | null }) {
  const [state, setState] = useState<{ ticker: string; bars: HistoricalBar[]; error: string } | null>(null);
  const news = useNews(ticker !== null, ticker ?? undefined);
  // Only news about this stock is marked; market-wide headlines would cover every candle.
  const markers: ChartMarker[] = (news.items ?? []).flatMap((item) => {
    const tag = readingOf(item).tags.find((t) => t.ticker === ticker);
    return tag ? [{ date: new Date(item.published_at).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }), direction: tag.direction, title: item.title }] : [];
  });
  useEffect(() => {
    if (!ticker) return;
    const controller = new AbortController();
    fetch(`/api/atlas/history?ticker=${encodeURIComponent(ticker)}`, { signal: controller.signal })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error ?? "Histórico indisponível.");
        if (!controller.signal.aborted) setState({ ticker, bars: body.bars, error: "" });
      })
      .catch((e) => !controller.signal.aborted && setState({ ticker, bars: [], error: e instanceof Error ? e.message : "Histórico indisponível." }));
    return () => controller.abort();
  }, [ticker]);
  if (!ticker) return null;
  if (!state || state.ticker !== ticker) return <div className="loading-state" role="status">Consultando histórico de {ticker}…</div>;
  if (state.error) return <div className="notice error-text" role="alert">{state.error}</div>;
  return <section className="panel">{state.bars.length ? <CandleChart ticker={ticker} bars={state.bars} markers={markers} /> : <p className="muted">Sem candles para {ticker}.</p>}</section>;
}

type ContextView = { action: "ALLOW" | "REDUCE" | "BLOCK_BUY" | "EXIT"; riskScore: number;
  company?: { name: string; cvmCode: string | null };
  commodity?: { name: string; date: string; value: string; change1d: number | null; change5d: number | null; source: string } | null;
  reasons: { code: string; text: string; source: string | null }[]; unavailable: string[]; assessedAt: string };
const CONTEXT_LABELS: Record<ContextView["action"], [string, string]> = {
  ALLOW: ["Clima normal", ""], REDUCE: ["Cautela: compras pela metade", "warning"],
  BLOCK_BUY: ["Compras bloqueadas", "warning"], EXIT: ["Sair da posição", "danger"],
};
const SOURCE_LABELS: Record<string, string> = { CVM_FACTS: "fatos relevantes (CVM)", COMPANY_NEWS: "notícias da empresa",
  MARKET_NEWS: "notícias do mercado", DOLLAR: "dólar (Banco Central)", BRENT: "petróleo Brent (FRED)" };
const signed = (x: number | null) => (x === null ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(1)}%`);

function contextOf(decision: Row | undefined): ContextView | null {
  const value = (decision?.inputs as { context?: ContextView } | undefined)?.context;
  return value && CONTEXT_LABELS[value.action] ? value : null;
}

export function AgentContextPanel({ decision }: { decision: Row | undefined }) {
  const context = contextOf(decision);
  return <section className="panel">
    <div className="section-heading"><h2>Contexto de mercado</h2><span className="muted">Regras gratuitas · CVM, GDELT, Banco Central</span></div>
    {!context ? <p className="muted">A próxima análise registrará o contexto deste agente.</p> : <>
      <p><span className={`status-label ${CONTEXT_LABELS[context.action][1]}`}>{CONTEXT_LABELS[context.action][0]}</span> Risco de contexto: {context.riskScore}/100 · avaliado {ago(context.assessedAt)}</p>
      {context.reasons.length ? <ul className="context-reasons">{context.reasons.map((r) => <li key={r.code + r.text}>{r.text}{r.source && <> · <a href={r.source} target="_blank" rel="noopener noreferrer">fonte</a></>}</li>)}</ul>
        : <p className="muted">Nenhum fato relevante recente, manchete negativa forte, estresse de mercado ou choque do dólar.</p>}
      {context.commodity && <p>{context.commodity.name}: <strong>US$ {context.commodity.value}</strong> em {context.commodity.date} ·
        no dia {signed(context.commodity.change1d)} · em 5 pregões {signed(context.commodity.change5d)} · <a href={context.commodity.source} target="_blank" rel="noopener noreferrer">fonte</a></p>}
      {context.company && <p className="muted">{context.company.cvmCode
        ? `Empresa reconhecida na CVM: ${context.company.name} (código ${Number(context.company.cvmCode)}).`
        : `Empresa "${context.company.name}" não identificada na CVM: fatos relevantes não são lidos. Cadastre o ativo com o nome oficial completo (ex.: "Banco Bradesco").`}</p>}
      {context.unavailable.length > 0 && <p className="muted">Fontes indisponíveis nesta análise: {context.unavailable.map((u) => SOURCE_LABELS[u] ?? u).join(", ")}. Sem dado, nada é presumido.</p>}
      <p className="muted">O contexto só freia: bloqueia compras, reduz o tamanho ou pede saída. Ele nunca inicia uma compra.</p>
    </>}
  </section>;
}


type Levels = { available: false; reason: string; bars: number } | { available: true; bars: number; from: string; to: string; lastClose: string; eventsVerified: boolean;
  plan: { floor: string; ceiling: string; low52w: string | null; high52w: string | null; trendAverage: string | null; trendUp: boolean } | null };

/** Price references from the long official history (52-week range, recent floor/ceiling, trend). */
export function AgentLevels({ ticker }: { ticker: string | null }) {
  const [state, setState] = useState<{ ticker: string; levels: Levels | null; error: string } | null>(null);
  useEffect(() => {
    if (!ticker) return;
    const controller = new AbortController();
    fetch(`/api/atlas/levels?ticker=${encodeURIComponent(ticker)}`, { signal: controller.signal })
      .then(async (r) => { const body = await r.json(); if (!r.ok) throw new Error(body.error ?? "Indisponível."); if (!controller.signal.aborted) setState({ ticker, levels: body, error: "" }); })
      .catch((e) => !controller.signal.aborted && setState({ ticker, levels: null, error: e instanceof Error ? e.message : "Indisponível." }));
    return () => controller.abort();
  }, [ticker]);
  if (!ticker) return null;
  if (!state || state.ticker !== ticker) return <div className="loading-state" role="status">Calculando níveis de {ticker}…</div>;
  if (state.error || !state.levels) return <div className="notice error-text">{state.error}</div>;
  const levels = state.levels;
  if (!levels.available || !levels.plan) return <section className="panel"><h2>Níveis de preço</h2><p className="muted">{levels.available ? "Histórico insuficiente." : levels.reason}</p></section>;
  const plan = levels.plan, brl = (v: string | null) => (v ? formatBrl(v) : "—");
  return (
    <section className="panel">
      <div className="section-heading"><h2>Níveis de preço de {ticker}</h2><span className="muted">{levels.bars} pregões oficiais · {levels.from} a {levels.to}</span></div>
      <div className="metrics-row compact-metrics levels-row">
        <div className="metric"><span>Último fechamento</span><strong>{brl(levels.lastClose)}</strong><small>{levels.to}</small></div>
        <div className="metric"><span>Mínima de 52 semanas</span><strong>{brl(plan.low52w)}</strong><small>Menor preço do último ano</small></div>
        <div className="metric"><span>Máxima de 52 semanas</span><strong>{brl(plan.high52w)}</strong><small>Maior preço do último ano</small></div>
        <div className="metric"><span>Média de 100 dias</span><strong>{brl(plan.trendAverage)}</strong><small className={plan.trendUp ? "up" : "down"}>{plan.trendUp ? "Tendência de alta" : "Tendência de baixa"}</small></div>
      </div>
      <p>Faixa recente (20 pregões): piso <strong>{brl(plan.floor)}</strong> · teto <strong>{brl(plan.ceiling)}</strong>.</p>
      <p className="muted">Preços ajustados por desdobramentos e grupamentos oficiais{levels.eventsVerified ? "" : " (eventos da B3 indisponíveis agora)"}. Referência para você acompanhar; a regra que decide as compras está descrita no relatório de backtest.</p>
    </section>
  );
}
