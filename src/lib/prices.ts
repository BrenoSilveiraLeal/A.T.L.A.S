import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpExecutionGateway } from "@/providers/execution-gateway";

/**
 * Price now for every team stock, as fresh as the free sources allow:
 * - on the owner's computer, the Genial execution bridge first and a separate read-only MT5 reader
 *   for analysis-only tickers outside the execution allowlist;
 * - elsewhere (Vercel, computer off), the latest price an agent recorded from brapi, whose free
 *   plan only refreshes every 30 minutes.
 */
/** Is the Genial bridge answering on this computer? (cached 30 s) */
let bridgeCheck: { at: number; up: boolean } | null = null;
export async function bridgeReachable() {
  if (bridgeCheck && Date.now() - bridgeCheck.at < 30000) return bridgeCheck.up;
  const url = process.env.ATLAS_GATEWAY_URL, token = process.env.ATLAS_GATEWAY_TOKEN;
  const accountId = process.env.ATLAS_GATEWAY_ACCOUNT_ID, providerId = process.env.ATLAS_GATEWAY_PROVIDER_ID;
  let up = false;
  if (url && token && accountId && providerId) {
    try {
      const gateway = await HttpExecutionGateway.connect({ url, token, expectedAccountId: accountId, expectedProviderId: providerId, timeoutMs: 5000 });
      up = (await gateway.healthCheck()).healthy;
    } catch { up = false; }
  }
  bridgeCheck = { at: Date.now(), up };
  return up;
}

/**
 * One stock's price from the execution bridge, then the isolated read-only reader, or null when both
 * local feeds are unavailable. The local analysis reader is never an order route.
 */
export async function bridgeQuote(ticker: string): Promise<{ price: number; at: string } | null> {
  const url = process.env.ATLAS_GATEWAY_URL, token = process.env.ATLAS_GATEWAY_TOKEN;
  const accountId = process.env.ATLAS_GATEWAY_ACCOUNT_ID, providerId = process.env.ATLAS_GATEWAY_PROVIDER_ID;
  if (process.env.VERCEL) return null;
  if (url && token && accountId && providerId) {
    try {
      const gateway = await HttpExecutionGateway.connect({ url, token, expectedAccountId: accountId, expectedProviderId: providerId, timeoutMs: 6000 });
      const q = await gateway.getQuote(ticker);
      const price = Number(q.last ?? q.bid ?? q.ask);
      if (Number.isFinite(price) && price > 0) return { price, at: q.quotedAt };
    } catch { /* a read-only quote may still be available for non-trading analysis */ }
  }
  return readOnlyQuote(ticker);
}

/** Independent local read-only quote path. It cannot reach the order RPC or run on Vercel. */
export async function readOnlyQuote(ticker: string, transport: typeof fetch = fetch): Promise<{ price: number; at: string } | null> {
  if (process.env.VERCEL || !/^[A-Z][A-Z0-9]{2,11}$/.test(ticker)) return null;
  const token = process.env.ATLAS_QUOTES_TOKEN;
  if (!token || token.length < 32) return null;
  let base: URL;
  try {
    base = new URL(process.env.ATLAS_QUOTES_URL ?? `http://127.0.0.1:${process.env.ATLAS_QUOTES_PORT ?? "8786"}`);
  } catch { return null; }
  const loopback = base.hostname === "127.0.0.1" || base.hostname === "[::1]";
  if (!loopback || base.protocol !== "http:" || base.username || base.password || base.pathname !== "/" || base.search || base.hash) return null;
  try {
    const endpoint = new URL("quote", base);
    endpoint.searchParams.set("symbol", ticker);
    const response = await transport(endpoint, { method: "GET", redirect: "error", cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(3000) });
    if (!response.ok) return null;
    const value: unknown = await response.json();
    if (!value || typeof value !== "object") return null;
    const quote = value as { symbol?: unknown; last?: unknown; quotedAt?: unknown };
    const price = Number(quote.last);
    if (quote.symbol !== ticker || !Number.isFinite(price) || price <= 0 || typeof quote.quotedAt !== "string" || !Number.isFinite(Date.parse(quote.quotedAt))) return null;
    return { price, at: quote.quotedAt };
  } catch { return null; }
}

/**
 * The session's 5-minute closes for the intraday chart (owner, 10/11/2026: the chart only had the
 * quotes the page itself had seen, a lone dot after the close). Read from the bridge at most once a
 * minute per stock; an older bridge without the method just gives none.
 */
const barsCache = new Map<string, { at: number; bars: { price: number; at: string }[] }>();
async function intradayBars(gateway: HttpExecutionGateway, ticker: string) {
  const hit = barsCache.get(ticker);
  if (hit && Date.now() - hit.at < 60000) return hit.bars;
  let bars: { price: number; at: string }[] = [];
  try { bars = (await gateway.getBars(ticker)).map((b) => ({ price: Number(b.close), at: b.at })).filter((b) => b.price > 0); }
  catch { bars = hit?.bars ?? []; }
  barsCache.set(ticker, { at: Date.now(), bars });
  return bars;
}

export async function loadPrices(db: SupabaseClient, ownerId: string) {
  const assets = await db.from("assets").select("ticker").eq("owner_id", ownerId).eq("active", true);
  if (assets.error) throw new Error("PRICES_DATABASE_UNAVAILABLE");
  const tickers = assets.data.map((a) => String(a.ticker));
  const url = process.env.ATLAS_GATEWAY_URL, token = process.env.ATLAS_GATEWAY_TOKEN;
  const accountId = process.env.ATLAS_GATEWAY_ACCOUNT_ID, providerId = process.env.ATLAS_GATEWAY_PROVIDER_ID;
  const prices: Record<string, { price: number; at: string }> = {};
  const bars: Record<string, { price: number; at: string }[]> = {};
  if (url && token && accountId && providerId) {
    try {
      const gateway = await HttpExecutionGateway.connect({ url, token, expectedAccountId: accountId, expectedProviderId: providerId, timeoutMs: 6000 });
      // A slow/unavailable symbol must not serialize a timeout for every stock in the team.
      for (let i = 0; i < tickers.length; i += 4) await Promise.all(tickers.slice(i, i + 4).map(async (ticker) => {
        try {
          const q = await gateway.getQuote(ticker);
          const price = Number(q.last ?? q.bid ?? q.ask);
          if (Number.isFinite(price) && price > 0 && Number.isFinite(Date.parse(q.quotedAt))) prices[ticker] = { price, at: q.quotedAt };
        } catch { /* the execution gateway does not cover every analysis symbol */ }
        const day = await intradayBars(gateway, ticker);
        if (day.length) bars[ticker] = day;
      }));
    } catch { /* proceed to the independent read-only quote service */ }
  }
  // This is also needed when the order gateway itself is down. The read-only service is independent
  // and supplies analysis prices only; it never changes bridgeReachable or order eligibility.
  for (let i = 0; i < tickers.length; i += 8) await Promise.all(tickers.slice(i, i + 8).map(async (ticker) => {
    if (prices[ticker]) return;
    const quote = await readOnlyQuote(ticker);
    if (quote) prices[ticker] = quote;
  }));
  if (Object.keys(prices).length) return { source: "MT5" as const, refreshSeconds: 5, prices, bars };
  const vitals = await db.from("paper_agent_vitals").select("agent_id,mark_price,mark_timestamp").eq("owner_id", ownerId);
  const agents = await db.from("agents").select("id,asset_id").eq("owner_id", ownerId);
  const ids = await db.from("assets").select("id,ticker").eq("owner_id", ownerId);
  const fallbackPrices: Record<string, { price: number; at: string }> = {};
  for (const v of vitals.data ?? []) {
    const assetId = agents.data?.find((a) => a.id === v.agent_id)?.asset_id;
    const ticker = ids.data?.find((a) => a.id === assetId)?.ticker;
    if (ticker && v.mark_price) fallbackPrices[String(ticker)] = { price: Number(v.mark_price), at: String(v.mark_timestamp) };
  }
  return { source: "brapi" as const, refreshSeconds: 1800, prices: fallbackPrices };
}
