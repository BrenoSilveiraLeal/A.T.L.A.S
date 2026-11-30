import { access, readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

const DEFAULT_LOCAL_URL = "http://127.0.0.1:3000";

function parseLocalUrl(value) {
  let url;
  try { url = new URL(value ?? ""); }
  catch { throw new Error("Configure ATLAS_APP_URL com uma origem HTTP local, por exemplo http://127.0.0.1:3000."); }
  const port = Number(url.port);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Configure ATLAS_APP_URL com uma origem HTTP local, por exemplo http://127.0.0.1:3000.");
  }
  return { origin: url.origin, port };
}

export function validateLocalConfiguration(env) {
  parseLocalUrl(env.ATLAS_APP_URL);
  // Real money runs only here (next to MetaTrader) and must be stated explicitly; the owner's
  // panel switch and the bridge's own execution switch are still required on top of this.
  if (!["true", "false"].includes(env.LIVE_TRADING_ENABLED)) throw new Error("Defina LIVE_TRADING_ENABLED=false (ou true para dinheiro real).");
  if (!env.CRON_SECRET || env.CRON_SECRET.length < 32 || /[\r\n]/.test(env.CRON_SECRET)) {
    throw new Error("Configure um CRON_SECRET de pelo menos 32 caracteres.");
  }
  for (const name of ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY", "ATLAS_OWNER_ID"]) {
    if (!env[name]) throw new Error(`Configuração obrigatória ausente: ${name}.`);
  }
  if (env.SESSION_COOKIE_SECURE !== "false") throw new Error("Configure SESSION_COOKIE_SECURE=false somente para esta origem HTTP local.");
  return env;
}

// The caller awaits each tick before scheduling another. Never log bodies, IDs,
// headers, URLs from errors or provider messages: they can contain private data.
export async function tickLocalScheduler(secret, signal, transport = fetch, baseUrl = DEFAULT_LOCAL_URL) {
  try {
    const response = await transport(`${baseUrl}/api/cron`, {
      method: "POST", headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]), redirect: "error",
    });
    if (!response.ok) return { status: "HTTP_ERROR", httpStatus: response.status };
    const result = await response.json();
    if (!result || !Array.isArray(result.jobs) || result.jobs.length > 3 ||
        result.jobs.some((job) => !job || !["SUCCEEDED", "FAILED"].includes(job.status))) {
      return { status: "INVALID_RESPONSE" };
    }
    if (result.skipped === "RECENT_TICK") return { status: "RECENT_TICK", completed: 0, failed: 0 };
    return {
      status: "OK", completed: result.jobs.filter((job) => job.status === "SUCCEEDED").length,
      failed: result.jobs.filter((job) => job.status === "FAILED").length,
    };
  } catch { return { status: signal.aborted ? "STOPPED" : "UNAVAILABLE" }; }
}

// One headline per call; the local model may take minutes on a CPU. Never logs titles.
export async function tickNewsAi(secret, signal, transport = fetch, baseUrl = DEFAULT_LOCAL_URL) {
  try {
    const response = await transport(`${baseUrl}/api/news-ai`, {
      method: "POST", headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(240000)]), redirect: "error",
    });
    if (!response.ok) return { status: "HTTP_ERROR", httpStatus: response.status };
    const result = await response.json();
    return ["DISABLED", "IDLE", "READ"].includes(result?.status) ? { status: result.status } : { status: "INVALID_RESPONSE" };
  } catch { return { status: signal.aborted ? "STOPPED" : "UNAVAILABLE" }; }
}

async function newsAiLoop(secret, signal, baseUrl) {
  while (!signal.aborted) {
    const result = await tickNewsAi(secret, signal, fetch, baseUrl);
    if (signal.aborted || result.status === "DISABLED") return;
    if (result.status === "READ") console.log(JSON.stringify({ component: "news-ai", status: "READ" }));
    const wait = result.status === "READ" ? 5000 : result.status === "IDLE" ? 60000 : 120000;
    await delay(wait, undefined, { signal }).catch(() => {});
  }
}

// Real-money tick (the server answers OFF unless every switch is on). Logs only the status.
export async function tickLive(secret, signal, transport = fetch, baseUrl = DEFAULT_LOCAL_URL) {
  try {
    const response = await transport(`${baseUrl}/api/live`, {
      method: "POST", headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]), redirect: "error",
    });
    if (!response.ok) return { status: "HTTP_ERROR", httpStatus: response.status };
    const result = await response.json();
    return typeof result?.status === "string" ? { status: result.status } : { status: "INVALID_RESPONSE" };
  } catch { return { status: signal.aborted ? "STOPPED" : "UNAVAILABLE" }; }
}

async function liveLoop(secret, signal, baseUrl) {
  let last = "";
  while (!signal.aborted) {
    const result = await tickLive(secret, signal, fetch, baseUrl);
    if (signal.aborted) return;
    if (result.status !== last) { console.log(JSON.stringify({ component: "live", status: result.status })); last = result.status; }
    const fast = ["CHECKED", "MONITORING", "IDLE"].includes(result.status);
    await delay(fast ? 20000 : 300000, undefined, { signal }).catch(() => {});
  }
}

async function requireAvailablePort(port) {
  await new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once("error", () => reject(new Error(`A porta ${port} está ocupada. Encerre o servidor ATLAS anterior ou escolha outra porta em ATLAS_APP_URL.`)));
    probe.listen(port, "127.0.0.1", () => probe.close(resolvePort));
  });
}

export async function runLocal() {
  let env;
  try { env = validateLocalConfiguration(parseEnv(await readFile(".env.local", "utf8"))); }
  catch (error) {
    console.error(error.code === "ENOENT" ? "Configure .env.local antes de iniciar o ATLAS." : error.message);
    process.exitCode = 1; return;
  }
  const { origin: baseUrl, port } = parseLocalUrl(env.ATLAS_APP_URL);
  const lowDiskBuild = await access(".next-low-disk/BUILD_ID").then(() => true, () => false);
  const buildDir = lowDiskBuild ? ".next-low-disk" : ".next";
  try { await access(`${buildDir}/BUILD_ID`); }
  catch { console.error("Execute npm run build antes de npm run local."); process.exitCode = 1; return; }
  try { await requireAvailablePort(port); }
  catch (error) { console.error(error.message); process.exitCode = 1; return; }
  const controller = new AbortController();
  let server;
  let serverExited = false;
  const stop = () => {
    controller.abort();
    if (server && !serverExited) server.kill("SIGTERM");
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await new Promise((ready, reject) => {
      let readySeen = false;
      let startupOutput = "";
      const timer = setTimeout(() => reject(new Error(`O servidor não iniciou em 30 segundos na porta ${port}.`)), 30000);
      const fail = () => { clearTimeout(timer); reject(new Error(`Não foi possível iniciar o servidor local. Confira o build e a porta ${port}.`)); };
      server = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], {
        cwd: process.cwd(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, ...env, ...(lowDiskBuild ? { ATLAS_LOW_DISK_BUILD: "true" } : {}), NODE_ENV: "production", FORCE_COLOR: "0" },
      });
      server.once("error", fail);
      server.once("exit", () => {
        serverExited = true;
        if (!controller.signal.aborted) process.exitCode = 1;
        controller.abort();
        if (!readySeen) fail();
      });
      server.stderr.on("data", () => {});
      server.stdout.on("data", (chunk) => {
        if (readySeen) return;
        startupOutput = (startupOutput + chunk.toString()).slice(-4096);
        if (/Ready in \d/.test(startupOutput)) {
          readySeen = true; clearTimeout(timer); ready();
        }
      });
    });
    console.log(`ATLAS disponível em ${baseUrl}. Análises locais a cada 60 segundos; Ctrl+C encerra o programa.`);
    void liveLoop(env.CRON_SECRET, controller.signal, baseUrl);
    if (env.ATLAS_NEWS_AI) { console.log(`Leitura de notícias por IA ligada (${env.ATLAS_NEWS_AI}).`); void newsAiLoop(env.CRON_SECRET, controller.signal, baseUrl); }
    while (!controller.signal.aborted) {
      const started = Date.now();
      const result = await tickLocalScheduler(env.CRON_SECRET, controller.signal, fetch, baseUrl);
      if (controller.signal.aborted) break;
      console.log(JSON.stringify({ component: "local-scheduler", ...result }));
      await delay(Math.max(0, 60000 - (Date.now() - started)), undefined, { signal: controller.signal }).catch(() => {});
    }
  } catch {
    if (!controller.signal.aborted) { console.error(`Inicialização local indisponível. Confira npm run build e a porta ${port}.`); process.exitCode = 1; }
  } finally {
    stop();
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runLocal();
