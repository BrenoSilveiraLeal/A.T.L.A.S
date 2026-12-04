import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { saoPauloClock } from "@/core/b3-calendar";
import { compareWithCdi, type CompareFlow } from "@/core/live-compare";
import { cdiDaily } from "./benchmark";
import { allLiveFills } from "./live-fills";
import { loadPrices } from "./prices";

/** Read-only: it never touches orders, budgets or switches. */
export async function loadLiveCompare(db: SupabaseClient, ownerId: string) {
  const [fills, positions, dividends] = await Promise.all([
    allLiveFills(db, ownerId),
    db.from("live_positions").select("ticker,quantity").eq("owner_id", ownerId),
    db.from("live_dividends").select("received_on,received_net").eq("owner_id", ownerId),
  ]);
  if (positions.error || dividends.error) throw new Error("LIVE_DATABASE_UNAVAILABLE");
  const no = (reason: string) => ({ available: false as const, reason });
  if (!fills.length) return no("A comparação com o CDI aparece depois da primeira compra real.");

  const today = saoPauloClock(new Date()).date;
  const flows: CompareFlow[] = fills.map((f) => {
    const value = Number(f.quantity) * Number(f.price), fee = Number(f.fee);
    return { date: saoPauloClock(new Date(f.executed_at)).date, amount: f.side === "BUY" ? value + fee : fee - value };
  });
  // Only dividends the owner confirmed as credited count (same rule as the cash balance).
  for (const d of dividends.data ?? [])
    if (d.received_on && String(d.received_on) <= today) flows.push({ date: String(d.received_on), amount: -Number(d.received_net) });

  const held = (positions.data ?? []).filter((p) => Number(p.quantity) > 0);
  const { prices } = held.length ? await loadPrices(db, ownerId) : { prices: {} as Record<string, { price: number; at: string }> };
  const missing = [...new Set(held.map((p) => String(p.ticker)).filter((t) => !prices[t]))];
  // Never guess a price: a missing one would make the result look better or worse than it is.
  if (missing.length) return no(`Sem preço atual de ${missing.join(", ")}: a comparação com o CDI volta quando o preço chegar.`);
  const marketValue = held.reduce((s, p) => s + Number(p.quantity) * prices[String(p.ticker)].price, 0);

  const from = flows.reduce((min, f) => (f.date < min ? f.date : min), flows[0].date);
  const cdi = await cdiDaily(from).catch(() => null);
  // The BCB publishes a day's CDI only the next business day, so a purchase made now has earned nothing yet.
  if (!cdi || (!cdi.length && Date.now() - Date.parse(from) >= 4 * 86400000)) return no("CDI do Banco Central indisponível agora.");
  const priceTimes = held.map((p) => prices[String(p.ticker)].at).sort((a, b) => Date.parse(a) - Date.parse(b));
  return { available: true as const, ...compareWithCdi(flows, marketValue, cdi)!, to: cdi.at(-1)?.date ?? null, priceAt: priceTimes[0] ?? null };
}
