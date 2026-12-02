import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";

const env = parseEnv(await readFile(new URL("../.env.local", import.meta.url), "utf8").catch(() => ""));
const base = (env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const owner = env.ATLAS_OWNER_ID ?? "";
if (!base.startsWith("https://") || !key || !owner) {
  console.log("DASH — prontidão (somente leitura)\nBloqueio: configure SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e ATLAS_OWNER_ID em .env.local.");
  process.exit(1);
}

async function get(path, accept = "application/json") {
  try {
    const response = await fetch(`${base}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: accept },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000) });
    const body = await response.text();
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, data: body ? JSON.parse(body) : null };
  } catch { return { ok: false, status: 0 }; }
}
const ownerFilter = `owner_id=eq.${encodeURIComponent(owner)}`;
const [settings, quotes, bars, sessions, observations, openapi, ordersColumns, ledgerColumns, positionsColumns] = await Promise.all([
  get(`dt_settings?select=halted,halt_reason,execution_confirmed_at,execution_config,execution_source_note&${ownerFilter}&limit=1`),
  get(`dt_market_quotes?select=received_at,exchange_at,instrument,provider&${ownerFilter}&order=received_at.desc&limit=1`),
  get(`dt_market_bars?select=updated_at,bucket_at,instrument,provider&${ownerFilter}&provider=eq.PROFITDLL_DAYTRADE&order=updated_at.desc&limit=1`),
  get(`dt_market_history_sessions?select=session_day,instrument&${ownerFilter}&order=session_day.desc&limit=1000`),
  get(`dt_strategy_observations?select=instrument,strategy_version,bar_at,state,blocked_reasons,created_at&${ownerFilter}&order=created_at.desc&limit=8`),
  get("", "application/openapi+json"),
  get("dt_orders?select=simulated,broker_order_id&limit=0"),
  get("dt_ledger?select=simulated&limit=0"),
  get("dt_positions?select=confirmed_by_broker&limit=0"),
]);
const blockers = [];
const report = ["DASH — prontidão (somente leitura)"];
const latest = (result, value) => result.ok && Array.isArray(result.data) && result.data[0] ? value(result.data[0]) : "indisponível";
const age = (at) => { const seconds = (Date.now() - Date.parse(at)) / 1000; return Number.isFinite(seconds) ? `${Math.max(0, Math.round(seconds))} s atrás${seconds >= 0 && seconds < 3 ? " (fresco, <3 s)" : " (fora da janela de 3 s)"}` : "timestamp inválido"; };
const failure = (name, result) => !result.ok ? `REST ${name}: ${result.status ? `HTTP ${result.status}` : "sem resposta de rede"}` : null;
report.push(`Cotação: ${latest(quotes, (q) => `${q.instrument} recebida ${q.received_at} (${age(q.received_at)}; exchange ${q.exchange_at})`)}`);
report.push(`Barra ao vivo: ${latest(bars, (b) => `${b.instrument} gravada ${b.updated_at} (${age(b.updated_at)}; candle ${b.bucket_at})`)}`);
if (!quotes.ok || !bars.ok) blockers.push("diagnóstico de cotação/barra indisponível; conferir tabelas ou API do Supabase");
const sessionRows = sessions.ok && Array.isArray(sessions.data) ? sessions.data : [];
const uniqueSessions = new Set(sessionRows.map((row) => row.session_day));
report.push(`Pregões históricos importados: ${uniqueSessions.size}${sessions.ok ? "" : " (consulta indisponível)"}`);
if (!sessions.ok) blockers.push("não foi possível consultar dt_market_history_sessions");
for (const result of [failure("dt_market_quotes", quotes), failure("dt_market_bars", bars), failure("dt_market_history_sessions", sessions)]) if (result) report.push(result);

const configFields = ["capitalBudget", "marginPerContract", "brokeragePerContract", "exchangeFeesPerContract", "slippageTicks",
  "maxLossPerTrade", "maxLossPerDay", "maxExposure", "lastEntry", "flatBy", "sourceNote", "confirmSource"];
const cfg = settings.ok && Array.isArray(settings.data) ? settings.data[0] : null;
if (!cfg) {
  report.push("Configuração dt_settings: indisponível");
  if (!settings.ok) report.push(failure("dt_settings", settings));
  blockers.push("linha de dt_settings ausente ou tabela/colunas indisponíveis");
} else {
  const config = cfg.execution_config && typeof cfg.execution_config === "object" ? cfg.execution_config : {};
  const missing = configFields.filter((field) => config[field] === null || config[field] === undefined || config[field] === "");
  if (config.confirmSource !== true && !missing.includes("confirmSource")) missing.push("confirmSource (precisa ser true)");
  if (!cfg.execution_confirmed_at) missing.push("execution_confirmed_at");
  if (config.sourceNote !== cfg.execution_source_note) missing.push("execution_source_note (não corresponde a sourceNote)");
  report.push(`Halted: ${Boolean(cfg.halted)}${cfg.halt_reason ? `; motivo: ${String(cfg.halt_reason).slice(0, 100)}` : ""}`);
  report.push(`Confirmação de execução: ${cfg.execution_confirmed_at ?? "ausente"}`);
  report.push(`execution_config: ${Object.keys(config).length ? "preenchida parcialmente/completa" : "vazia"}; campos faltantes: ${missing.length ? missing.join(", ") : "nenhum"}`);
  if (cfg.halted) blockers.push("bloqueio manual do DASH ativo; o proprietário decide quando liberar");
  if (!cfg.execution_confirmed_at || missing.length) blockers.push(`proprietário: confirmar custos, limites e horários; faltam ${missing.join(", ") || "execution_confirmed_at"}`);
}
const obsRows = observations.ok && Array.isArray(observations.data) ? observations.data : [];
report.push("Observações recentes:");
if (obsRows.length) for (const row of obsRows) report.push(`- ${row.instrument} ${row.bar_at}: ${row.state}; bloqueios: ${JSON.stringify(row.blocked_reasons ?? [])}`);
else report.push(`- ${observations.ok ? "nenhuma observação" : "consulta indisponível"}`);
if (!observations.ok) blockers.push("não foi possível consultar dt_strategy_observations");
if (!observations.ok) report.push(failure("dt_strategy_observations", observations));

const paths = openapi.ok ? Object.keys(openapi.data?.paths ?? {}) : [];
const expected = ["/dt_settings", "/dt_market_quotes", "/dt_market_bars", "/dt_market_history_sessions", "/dt_strategy_observations", "/rpc/dt_apply_paper_bar", "/rpc/dt_accept_market_quote"];
const missingApi = expected.filter((path) => !paths.includes(path));
report.push(`API/migrations (OpenAPI REST, sinais parciais): ${openapi.ok ? (missingApi.length ? `faltam ${missingApi.join(", ")}` : "tabelas e RPCs esperados expostos") : "introspecção indisponível"}`);
if (!openapi.ok) report.push(failure("OpenAPI", openapi));
const paperSchema = [ordersColumns, ledgerColumns, positionsColumns];
const schemaNames = ["dt_orders(simulated, broker_order_id)", "dt_ledger(simulated)", "dt_positions(confirmed_by_broker)"];
const missingSchema = paperSchema.flatMap((item, index) => item.ok ? [] : item.status === 400 || item.status === 404 ? [schemaNames[index]] : [`${schemaNames[index]} (não verificável: REST ${item.status || "sem resposta"})`]);
report.push(`Colunas paper-only previstas na migration: ${paperSchema.every((item) => item.ok) ? "presentes" : missingSchema.join(", ")}`);
report.push("Nota: a REST/OpenAPI não revela constraints nem versões de corpos PL/pgSQL; confirme o histórico de migrations no painel/CLI antes do backtest.");
if (!openapi.ok || missingApi.length || missingSchema.some((item) => /não verificável|^dt_/.test(item))) blockers.push("verificar/aplicar as migrations DASH e confirmar o schema pelo histórico do projeto");

if (blockers.length) {
  report.push("\nBLOQUEIOS:");
  for (const item of [...new Set(blockers)]) report.push(`- ${item}`);
  report.push("\nVEREDITO: NÃO PRONTO PARA BACKTEST");
} else {
  report.push("\nVEREDITO: PRONTO PARA BACKTEST (não executado por este relatório)");
}
console.log(report.join("\n"));
if (blockers.length) process.exitCode = 2;
