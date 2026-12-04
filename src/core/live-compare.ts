/**
 * Real money against the CDI, with the same amounts on the same dates. Only the money actually used
 * counts (idle cash is left out). A purchase puts money in; a sale or a confirmed dividend takes it
 * out. Pure: the caller passes São Paulo dates, the market value of what is held and the daily CDI.
 */
export interface CompareFlow { date: string; amount: number } // > 0 money put in, < 0 money that came back
export interface CdiDay { date: string; pct: number } // daily rate, in percent

export function compareWithCdi(flows: readonly CompareFlow[], marketValue: number, cdi: readonly CdiDay[]) {
  if (!flows.length) return null;
  const cents = (v: number) => Math.round(v * 100) / 100;
  const factor = (from: string) => cdi.reduce((f, d) => (d.date >= from ? f * (1 + d.pct / 100) : f), 1);
  const invested = flows.reduce((s, f) => s + Math.max(0, f.amount), 0);
  const returned = flows.reduce((s, f) => s - Math.min(0, f.amount), 0);
  return {
    from: flows.reduce((min, f) => (f.date < min ? f.date : min), flows[0].date),
    invested: cents(invested), returned: cents(returned), marketValue: cents(marketValue),
    atlasGain: cents(marketValue + returned - invested),
    cdiGain: cents(flows.reduce((s, f) => s + f.amount * (factor(f.date) - 1), 0)),
  };
}
