/**
 * Owner's rule (25/10/2026): "comprar na baixa, vender na alta" — and only then; days without a
 * purchase are fine. The agent watches the lowest and highest closes of the last `window`
 * sessions:
 * - BUYS only when the price is within `buyZonePct` of that low, the fall has turned into a rise
 *   (owner, 26/10/2026: "enquanto estiver caindo, não compra; quando começar a subir, compra" —
 *   `confirmBuy` with `turnPct`) and, with `minUpShare`, the stock's own history agrees (most past
 *   visits to the low were followed by a rise over 3 months). Holding already, it buys more only
 *   after a new dip below the average price (`rebuyBelowAvgPct`) and a new turn;
 * - SELLS everything only when the price is within `nearPct` of that high, the rise has stopped
 *   (with `confirmSell`: below the previous close) and never below what it paid plus fees.
 * Otherwise it waits. Pure: the caller passes the closes (oldest first, adjusted), the price now,
 * the position and, optionally, the history near the low (core/forecast nearLowHistory).
 */
export interface RangeOptions {
  window: number; nearPct: number; minGainPct: number; confirmBuy: boolean; confirmSell: boolean; minUpShare: number;
  /** Buy zone: up to this % above the 6-month low (defaults to nearPct). */
  buyZonePct?: number;
  /** With confirmBuy, the turn: price up today and at least turnPct above the lowest close of the last turnLookback sessions. */
  turnPct?: number; turnLookback?: number;
  /** The turn also needs this many rising closes in a row before today (owner, 27/10/2026: "esperar um pouquinho para ver se vai cair mais"). */
  turnDays?: number;
  /** Holding already: buy more only after the price fell this % below the average price (a new dip, then a new turn). */
  rebuyBelowAvgPct?: number;
  /**
   * Owner, 26/10/2026: the turn only matters after a big fall ("o gráfico naturalmente cai e sobe").
   * A big fall is the bottom at least `bigDropPct` below the highest close of the last `dropLookback`
   * sessions. Without one (normal ups and downs): "skip" never buys, "near" buys only within `calmNearPct`
   * of the 6-month low, "nearTurn" also needs the turn.
   */
  bigDropPct?: number; dropLookback?: number; calmBuy?: "skip" | "near" | "nearTurn";
  /** "Encostado na mínima" without a big fall: up to this % above the low (defaults to nearPct). */
  calmNearPct?: number;
  /**
   * Owner, 27/10/2026: "vender no melhor momento possível". Near the high, with `sellDropPct` the rise
   * has stopped only when the price is that % below the highest close since buying (instead of below
   * the previous close). With `trailPct`, once the highest close since buying is `trailArmPct`% above
   * the average price, a fall of `trailPct`% from it sells anywhere, keeping the profit made. With
   * `nearHighSell: false` only that trailing exit sells.
   */
  sellDropPct?: number; trailPct?: number; trailArmPct?: number; nearHighSell?: boolean;
}
// Chosen on B3 history 2023–2026: the history filter helps a little and waiting for the rise to stop
// sells closer to the top (docs/BACKTEST_ACUMULAR.md); after a big fall (8% in 20 sessions) buying up
// to 5% above the low once it turned up 1%, and otherwise only within 2% of the low, re-buying only 3%
// below the average, gave the same result with fewer losing stocks and smaller drawdowns on 50
// stocks (docs/BACKTEST_VIRADA.md). Selling on the first down day near the high stayed: no other way
// to sell (waiting for a fall from the top, a trailing profit lock, letting it run past the high) beat
// it in both 2023–2024 and 2025–2026 (docs/BACKTEST_VENDA.md, 27/10/2026); those options stay off.
export const RANGE_SWING: RangeOptions = { window: 126, nearPct: 2, minGainPct: 3, confirmBuy: true, confirmSell: true, minUpShare: 0.6,
  buyZonePct: 5, turnPct: 1, turnLookback: 10, rebuyBelowAvgPct: 3, bigDropPct: 8, dropLookback: 20, calmBuy: "near", calmNearPct: 2 };
// Owner, 29/10/2026: "seguir a ideia do Barsi... viver de dividendos". Holding for the dividends and
// never selling beat selling near the high on 58 B3 stocks 2023–2026 (+26.7% against +20.7%,
// docs/BACKTEST_DIVIDENDOS.md): buy up to 15% above the 6-month low once the fall turned, buy more
// while it stays there (waiting for a further 3% dip left the money idle: +11.4%), keep the
// dividends for the next purchases, sell only on a grave risk and never at a loss. The agent buys
// half a part a day at most (core/autopilot BUY_PART).
// 04/12/2026: widening nearPct to 15 had also widened "encostado na mínima" (no big fall, no turn
// needed), buying up to 15% above the low while still falling; calmNearPct keeps that at 2%.
// docs/BACKTEST_DIVIDENDOS.md was measured before this fix and has to be run again.
export const RANGE_DEFAULTS: RangeOptions = { ...RANGE_SWING, nearPct: 15, buyZonePct: 15, rebuyBelowAvgPct: undefined, nearHighSell: false };
export const RANGE_VERSION = "paper-autopilot-dividends-15/5.0.1";
/** Whether the rule in use sells near the 6-month high (false: holds for the dividends). */
export const SELLS_NEAR_HIGH = RANGE_DEFAULTS.nearHighSell !== false;

/**
 * Owner, 29/10/2026: "o maior preço de várias ações não é o maior preço real... só foi atingido por
 * conta do Flávio". Sessions when prices did not reflect the companies are left out of the 6-month
 * low and high (the falls after them still count for the turn and the big-fall checks). The team's
 * average rose ~13% from 1 to 23 October 2026 on election polls and fell back after the result.
 */
export const DISTORTED_PERIODS: readonly { from: string; to: string; reason: string }[] = [
  { from: "2026-10-01", to: "2026-10-23", reason: "rali eleitoral (pesquisas de 2026)" },
];
export const inDistortion = (date: string) => DISTORTED_PERIODS.some((p) => date >= p.from && date <= p.to);

export interface RangeInput {
  closes: readonly number[]; price: number; quantity: number; cost: number; cash: number; minOrder: number;
  /** Closes for the 6-month low and high when some sessions are left out (DISTORTED_PERIODS); defaults to closes. */
  levelCloses?: readonly number[];
  history?: { samples: number; upShare: number; average: number } | null;
  /** Highest close since the position was opened (sellDropPct and trailPct). */
  peakSinceEntry?: number | null;
}
export type RangeDecision =
  | { action: "BUY" | "SELL" | "HOLD"; reason: string; low: number; high: number; buyBelow: number; sellAbove: number };

const brl = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;

export function rangeLevels(closes: readonly number[], o: Pick<RangeOptions, "window" | "nearPct" | "buyZonePct"> = RANGE_DEFAULTS) {
  const recent = closes.slice(-o.window);
  if (recent.length < Math.min(o.window, 40)) return null;
  const low = Math.min(...recent), high = Math.max(...recent);
  return { low, high, buyBelow: low * (1 + (o.buyZonePct ?? o.nearPct) / 100), sellAbove: high * (1 - o.nearPct / 100) };
}

/**
 * Has the fall turned into a rise? The bottom is the lowest close of the last `turnLookback`
 * sessions; the turn needs the price above yesterday's close and `turnPct` above that bottom.
 */
export function turnState(closes: readonly number[], price: number, o: Pick<RangeOptions, "turnPct" | "turnLookback" | "turnDays"> = RANGE_DEFAULTS) {
  const recent = closes.slice(-(o.turnLookback ?? 10));
  const bottom = Math.min(price, ...recent), previous = closes[closes.length - 1];
  const rise = bottom > 0 ? price / bottom - 1 : 0;
  const n = closes.length, days = o.turnDays ?? 0;
  const rising = Array.from({ length: days }, (_, k) => n - 1 - k).every((j) => j >= 1 && closes[j] > closes[j - 1]);
  return { bottom, rise, turned: previous !== undefined && price > previous && rise * 100 >= (o.turnPct ?? 0) && rising };
}

/**
 * Whether the entry timing allows a purchase now (the price is already in the buy zone). After a big
 * fall it must have turned up; in normal ups and downs (`calmBuy`) it must be within `calmNearPct` of
 * the low. One place for the order, the boss, the council and the team meeting.
 */
export function entryCheck(closes: readonly number[], price: number, low: number, o: RangeOptions = RANGE_DEFAULTS) {
  const t = turnState(closes, price, o);
  const top = Math.max(price, ...closes.slice(-(o.dropLookback ?? 20)));
  const drop = top > 0 ? 1 - t.bottom / top : 0;
  const big = o.bigDropPct === undefined || drop * 100 >= o.bigDropPct;
  const calm = !o.confirmBuy || big ? null : o.calmBuy ?? "skip";
  const nearLow = low * (1 + (o.calmNearPct ?? o.nearPct) / 100), turnAt = t.bottom * (1 + (o.turnPct ?? 0) / 100);
  const previous = closes[closes.length - 1], falling = previous !== undefined && price <= previous;
  const wait = !o.confirmBuy ? null
    : calm === "skip" ? "CALM_SKIP" as const
      : calm && price > nearLow ? "CALM_TOO_HIGH" as const
        : (big || calm === "nearTurn") && !t.turned ? (falling ? "FALLING" as const : "NOT_TURNED" as const) : null;
  return { ok: wait === null, wait, big, drop, bottom: t.bottom, turnAt, nearLow };
}

/** The stock's history near the low agrees with buying (or there is too little history to say). */
export function historyAgrees(h: { samples: number; upShare: number; average: number } | null | undefined, o: RangeOptions = RANGE_DEFAULTS) {
  return !(o.minUpShare > 0 && h && h.samples >= 3 && (h.upShare < o.minUpShare || h.average <= 0));
}

export function rangeDecision(i: RangeInput, o: RangeOptions = RANGE_DEFAULTS): RangeDecision {
  const levels = rangeLevels(i.levelCloses ?? i.closes, o);
  const months = Math.round(o.window / 21);
  if (!levels || !(i.price > 0)) return { action: "HOLD", reason: "histórico curto demais para saber o que é preço baixo", low: 0, high: 0, buyBelow: 0, sellAbove: 0 };
  const { low, high, buyBelow, sellAbove } = levels;
  const base = { low, high, buyBelow, sellAbove };
  const previous = i.closes[i.closes.length - 1];
  if (i.quantity > 0) {
    const average = i.cost / i.quantity, floor = average * (1 + o.minGainPct / 100);
    const peak = Math.max(i.peakSinceEntry ?? i.price, i.price);
    if (o.trailPct !== undefined && peak >= average * (1 + (o.trailArmPct ?? 0) / 100) && i.price <= peak * (1 - o.trailPct / 100) && i.price >= floor)
      return { action: "SELL", ...base, reason: `${brl(i.price)} caiu ${o.trailPct}% do topo desde a compra (${brl(peak)}) e ainda está acima do que pagou (${brl(average)}): vende guardando o lucro` };
    if (o.nearHighSell !== false && i.price >= sellAbove && i.price >= floor) {
      if (o.sellDropPct !== undefined && i.price > peak * (1 - o.sellDropPct / 100))
        return { action: "HOLD", ...base, reason: `perto da máxima de ${months} meses (${brl(i.price)}): segura enquanto não cair ${o.sellDropPct}% do topo (${brl(peak)})` };
      if (o.sellDropPct === undefined && o.confirmSell && previous && i.price >= previous)
        return { action: "HOLD", ...base, reason: `perto da máxima de ${months} meses e ainda subindo (${brl(i.price)}): segura até a alta parar` };
      return { action: "SELL", ...base, reason: `${brl(i.price)} chegou perto da máxima de ${months} meses (${brl(high)}), a alta parou e está acima do que pagou (${brl(average)}): vende na alta` };
    }
    if (o.nearHighSell !== false && i.price >= sellAbove)
      return { action: "HOLD", ...base, reason: `perto da máxima, mas ${brl(i.price)} não paga o que custou (${brl(floor)} com taxas): segura` };
  }
  if (i.price <= buyBelow) {
    const entry = entryCheck(i.closes, i.price, low, o);
    if (!entry.ok) return { action: "HOLD", ...base, reason: entryReason(entry, i.price, months) };
    if (i.quantity > 0 && o.rebuyBelowAvgPct !== undefined && i.price > (i.cost / i.quantity) * (1 - o.rebuyBelowAvgPct / 100))
      return { action: "HOLD", ...base, reason: `já tem ${i.quantity} (preço médio ${brl(i.cost / i.quantity)}): compra mais só se cair abaixo de ${brl((i.cost / i.quantity) * (1 - o.rebuyBelowAvgPct / 100))} e virar de novo` };
    const h = i.history;
    if (h && !historyAgrees(h, o))
      return { action: "HOLD", ...base, reason: `perto da mínima, mas nas ${h.samples} vezes anteriores subiu só em ${Math.round(h.upShare * 100)}% (média ${(h.average * 100).toFixed(0)}%): não vale a pena` };
    if (i.cash < i.minOrder) return { action: "HOLD", ...base, reason: `preço bom (${brl(i.price)}, perto da mínima de ${brl(low)}), mas falta dinheiro para comprar` };
    return { action: "BUY", ...base, reason: o.confirmBuy && entry.big
      ? `${brl(i.price)} ainda está perto da mínima de ${months} meses (${brl(low)}), depois de uma queda grande que já virou para cima: compra na baixa`
      : `${brl(i.price)} está encostado na mínima de ${months} meses (${brl(low)}): compra na baixa` };
  }
  return { action: "HOLD", ...base, reason: i.quantity > 0
    ? `segurando: vende perto da máxima (a partir de ${brl(sellAbove)}); compra mais se cair até ${brl(buyBelow)}`
    : `esperando o preço cair até perto da mínima de ${months} meses: compra a partir de ${brl(buyBelow)} (agora ${brl(i.price)})` };
}

/**
 * A collapse (owner, 27/10/2026: "não adianta comprar barato se a empresa vai falir"): the price is
 * `COLLAPSE_PCT`% or more below the highest close of the stored history (about 4 years) and has not
 * come back. Returns the fall (e.g. 0.74) when it is a collapse, otherwise null. No new purchases then.
 */
export const COLLAPSE_PCT = 60;
export function collapse(closes: readonly number[], price: number): number | null {
  if (!closes.length || !(price > 0)) return null;
  const fall = 1 - price / Math.max(price, ...closes);
  return fall * 100 >= COLLAPSE_PCT ? fall : null;
}

/** Plain-language reason for waiting, from entryCheck. */
export function entryReason(e: ReturnType<typeof entryCheck>, price: number, months = 6) {
  const fell = `${(e.drop * 100).toFixed(0)}%`;
  if (e.wait === "CALM_SKIP") return `perto da mínima, mas caiu só ${fell} (oscilação normal): compra depois de uma queda grande que vire para cima`;
  if (e.wait === "CALM_TOO_HIGH") return `oscilação normal (caiu ${fell}): sem queda grande, compra só encostado na mínima, até ${brl(e.nearLow)}`;
  if (e.wait === "FALLING") return `perto da mínima de ${months} meses depois de cair ${fell}, mas ainda caindo (${brl(price)}): espera a queda parar e virar para cima`;
  if (e.wait === "NOT_TURNED") return `caiu ${fell} e parou de cair, mas ainda não virou: compra quando passar de ${brl(e.turnAt)} subindo`;
  return "pode comprar";
}
