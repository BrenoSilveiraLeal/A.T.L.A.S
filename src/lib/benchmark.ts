import "server-only";
import { softCached } from "./context";

/** Daily CDI (BCB SGS 12, % a day) from `from` to the latest published day; null when unavailable. */
export async function cdiDaily(from: string) {
  const br = (d: string) => d.split("-").reverse().join("/");
  const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json&dataInicial=${br(from)}`;
  const rows = await softCached("bcb", `SGS12:${from}`, 6 * 3600000, 4 * 86400000, 50, "https://dadosabertos.bcb.gov.br/", async () => {
    const response = await fetch(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error("CDI_UNAVAILABLE");
    return ((await response.json()) as { data: string; valor: string }[]).slice(-3000);
  });
  return rows ? rows.map((r) => ({ date: r.data.split("/").reverse().join("-"), pct: Number(r.valor) })) : null;
}

/** Accumulated CDI from `from` to the latest published day. */
export async function cdiSince(from: string) {
  const rows = await cdiDaily(from);
  // The BCB publishes each day's CDI only the next business day: a brand-new simulation has earned 0 so far.
  if (!rows?.length && Date.now() - Date.parse(from) < 4 * 86400000) return { from, available: true as const, to: from, pct: 0 };
  if (!rows?.length) return { from, available: false as const };
  const factor = rows.reduce((f, r) => f * (1 + r.pct / 100), 1);
  return { from, available: true as const, to: rows.at(-1)!.date, pct: (factor - 1) * 100 };
}
