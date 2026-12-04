import { loadNews } from "@/lib/news";
import { loadContribution, mutateContribution } from "@/lib/contribution";
import { loadLive, mutateLive } from "@/lib/live-view";
import { loadCosts } from "@/lib/costs";
import { loadDividendAgenda, confirmDividendReceipt } from "@/lib/dividend-agenda";
import { cdiSince } from "@/lib/benchmark";
import { loadLiveCompare } from "@/lib/live-compare";
import { z } from "zod";
import { ApiError, requireOwner } from "@/lib/auth";
import { adminClient } from "@/lib/supabase";
import { checkOrigin, failure, json, readBody } from "@/lib/http";
import { readiness } from "@/lib/readiness";
import { riskConfigSchema } from "@/lib/risk-config";
import { normalizeHealth } from "@/lib/health";
import { loadPortfolioHistory } from "@/lib/portfolio";
import { loadPaper, mutatePaper } from "@/lib/paper";
import { readBrokerLive } from "@/lib/broker-live";
import { loadControls, mutateControls } from "@/lib/controls";
import { agentLevels } from "@/lib/levels";
import {
  configureAgent,
  publishObservationStrategy,
} from "@/lib/agent-config";
import { CvmProviderError } from "@/providers/cvm";
import { cachedCompanyHealth } from "@/lib/company-health";
import { loadPrices } from "@/lib/prices";
import { notify } from "@/lib/notify";
import { readScout } from "@/lib/forecast";
import { recentMeetings } from "@/lib/meeting";
import {
  readQuote,
  readHistory,
  readSearch,
  readMacro,
  readNews,
  readFundamentals,
} from "@/lib/data";

export const runtime = "nodejs";
export const maxDuration = 60;

const tickerSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{3,12}$/);
const decimal = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/);
const readable: Record<string, string> = {
  agents: "agents",
  assets: "assets",
  orders: "orders",
  decisions: "decisions",
  news: "news_articles",
  treasury: "treasury_transactions",
  audit: "audit_logs",
  meetings: "meetings",
  positions: "positions",
  snapshots: "portfolio_snapshots",
  risk: "risk_profiles",
  ledger: "ledger_entries",
  health: "system_health",
  strategies: "strategies",
  "strategy-versions": "strategy_versions",
};
type RouteContext = { params: Promise<{ resource: string }> };
export async function GET(request: Request, context: RouteContext) {
  try {
    const { db, user } = await requireOwner();
    const { resource } = await context.params;
    const url = new URL(request.url);
    if (resource === "readiness")
      return json({ liveEnabled: false, gates: readiness() });
    if (resource === "paper") return json(await loadPaper(adminClient(), user.id));
    if (resource === "broker-live") return json(await readBrokerLive(user.id));
    if (resource === "controls") return json(await loadControls(adminClient(), user.id));
    if (resource === "benchmark")
      return json(await cdiSince(z.iso.date().parse(url.searchParams.get("from"))));
    if (resource === "contribution") return json(await loadContribution(adminClient(), user.id));
    if (resource === "live") return json(await loadLive(adminClient(), user.id));
    if (resource === "live-compare") return json(await loadLiveCompare(adminClient(), user.id));
    if (resource === "dividends") return json(await loadDividendAgenda(adminClient(), user.id));
    if (resource === "costs") return json(await loadCosts(adminClient(), user.id));
    if (resource === "notifications") {
      const rows = await adminClient().from("notifications").select("id,level,title,body,read_at,created_at").eq("owner_id", user.id)
        .order("created_at", { ascending: false }).limit(30);
      if (rows.error) throw new Error("NOTIFICATIONS_UNAVAILABLE");
      return json({ rows: rows.data, unread: rows.data.filter((r) => !r.read_at).length });
    }
    if (resource === "scout") return json(await readScout(adminClient(), user.id) ?? { at: null, rows: [] });
    if (resource === "meeting") return json({ meetings: await recentMeetings(adminClient(), user.id, 7) });
    if (resource === "prices") return json(await loadPrices(adminClient(), user.id));
    if (resource === "company-health") return json(await cachedCompanyHealth(adminClient(), user.id) ?? {});
    if (resource === "news-tv") {
      const ticker = url.searchParams.get("ticker");
      return json(await loadNews(adminClient(), user.id, ticker === null ? undefined : tickerSchema.parse(ticker)));
    }
    if (resource === "levels")
      return json(await agentLevels(adminClient(), tickerSchema.parse(url.searchParams.get("ticker"))));
    if (resource === "accounting") {
      const { data, error } = await adminClient().rpc(
        "get_accounting_snapshot",
        { p_owner_id: user.id },
      );
      if (error) throw error;
      return json(data);
    }
    if (resource === "portfolio-history") {
      const accountId = z.uuid().nullable().parse(url.searchParams.get("accountId"));
      return json(await loadPortfolioHistory(adminClient(), user.id, accountId));
    }
    if (resource === "quote")
      return json(
        await readQuote(tickerSchema.parse(url.searchParams.get("ticker"))),
      );
    if (resource === "history")
      return json(
        await readHistory(tickerSchema.parse(url.searchParams.get("ticker"))),
      );
    if (resource === "search")
      return json(
        await readSearch(
          z.string().min(1).max(50).parse(url.searchParams.get("q")),
        ),
      );
    if (resource === "macro") return json(await readMacro());
    if (resource === "news-feed") return json(await readNews());
    if (resource === "fundamentals") {
      const query = z
        .object({
          cvmCode: z
            .string()
            .trim()
            .regex(/^\d{1,6}$/),
          year: z.coerce
            .number()
            .int()
            .min(2010)
            .max(new Date().getUTCFullYear()),
          scope: z.enum(["CONSOLIDATED", "INDIVIDUAL"]),
        })
        .parse(Object.fromEntries(url.searchParams));
      return json(await readFundamentals(query));
    }
    if (resource === "system") {
      const { data, error } = await db
        .from("system_state")
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return json(data);
    }
    const table = readable[resource];
    if (!table) throw new ApiError(404, "NOT_FOUND", "Recurso não encontrado.");
    const sortBy =
      (
        {
          health: "checked_at",
          news: "published_at",
          positions: "reconciled_at",
        } as Record<string, string>
      )[resource] ?? "created_at";
    const { data, error } = await db
      .from(table)
      .select("*")
      .order(sortBy, { ascending: false })
      .limit(200);
    if (error) throw error;
    return json(
      resource === "health" ? data.map((row) => normalizeHealth(row)) : data,
    );
  } catch (error) {
    if (error instanceof CvmProviderError) {
      const status =
        error.code === "INVALID_INPUT"
          ? 400
          : error.code === "NOT_FOUND"
            ? 404
            : 503;
      return failure(
        new ApiError(
          status,
          `CVM_${error.code}`,
          status === 400
            ? "Confira o código CVM, o exercício e o escopo."
            : status === 404
              ? "Demonstração não encontrada para o código CVM, exercício e escopo informados."
              : "Não foi possível obter e validar a demonstração da CVM. Nenhum valor foi substituído. Tente novamente mais tarde.",
        ),
      );
    }
    return failure(error);
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    checkOrigin(request);
    const { user } = await requireOwner();
    const { resource } = await context.params;
    const body = await readBody(request);
    const admin = adminClient();
    if (resource === "kill") {
      z.object({ reason: z.string().min(5).max(500) }).parse(body);
      const { data, error } = await admin.rpc("set_kill_switch", {
        p_owner_id: user.id,
        p_enabled: true,
        p_reason: "Parada manual pelo proprietário",
      });
      if (error) throw error;
      const paper = await admin.rpc("paper_set_paused", { p_owner_id: user.id, p_paused: true });
      // A paper account is optional; a missing account does not weaken the live kill switch.
      const paperPaused = !paper.error || paper.error.message.includes("ATLAS_PAPER_ACCOUNT_REQUIRED");
      return json({
        state: data,
        paperPaused,
        cancellation: "BROKER_NOT_CONFIGURED",
        message:
          `Novas ordens reais bloqueadas. ${paperPaused ? "Ordens virtuais abertas canceladas e simulação pausada." : "Não foi possível pausar a simulação; verifique a carteira virtual."} Cancelamentos na corretora não puderam ser confirmados; confira o canal oficial. Posições preservadas.`,
      });
    }
    const rate = await admin.rpc("consume_rate_limit", {
      p_key: `owner:${user.id}`,
      p_limit: 60,
      p_window_seconds: 60,
    });
    if (rate.error) throw rate.error;
    if (!rate.data)
      throw new ApiError(
        429,
        "RATE_LIMITED",
        "Aguarde antes de enviar outra alteração.",
      );
    if (resource === "strategies")
      return json(await publishObservationStrategy(user.id, body), 201);
    if (resource === "paper") return json(await mutatePaper(admin, user.id, body));
    if (resource === "agent-config")
      return json(await configureAgent(user.id, body));
    if (resource === "assets") {
      const input = z
        .object({
          ticker: tickerSchema,
          company: z.string().trim().min(1).max(120),
          sector: z.string().trim().min(1).max(80),
        })
        .parse(body);
      const { data, error } = await admin
        .from("assets")
        .insert({
          owner_id: user.id,
          ticker: input.ticker,
          company_name: input.company,
          sector: input.sector,
        })
        .select()
        .single();
      if (error) throw error;
      return json(data, 201);
    }
    if (resource === "risk") {
      const input = riskConfigSchema.parse(body);
      const { data, error } = await admin
        .from("risk_profiles")
        .insert({
          owner_id: user.id,
          name: input.name,
          limits: input.limits,
          configured: true,
        })
        .select()
        .single();
      if (error) throw error;
      return json(data, 201);
    }
    if (resource === "agents") {
      const input = z
        .object({
          assetId: z.uuid(),
          name: z.string().trim().min(2).max(60),
          avatar: z.enum(["analyst", "researcher", "strategist"]),
          budget: decimal,
          interval: z.number().int().min(300).max(86400),
        })
        .parse(body);
      const { data, error } = await admin.rpc("create_agent", {
        p_owner_id: user.id,
        p_asset_id: input.assetId,
        p_name: input.name,
        p_avatar: input.avatar,
        p_budget: input.budget,
        p_interval_seconds: input.interval,
      });
      if (error) throw error;
      return json(data, 201);
    }
    if (resource === "controls") return json(await mutateControls(admin, user.id, body));
    if (resource === "contribution") return json(await mutateContribution(admin, user.id, body));
    if (resource === "live") return json(await mutateLive(admin, user.id, body));
    if (resource === "dividends") return json(await confirmDividendReceipt(admin, user.id, body));
    if (resource === "notifications" && (body as { action?: string } | null)?.action === "test") {
      await notify({ level: "info", email: true, title: "Teste de aviso do ATLAS", lines: ["Se você recebeu este e-mail, os avisos estão funcionando."] });
      return json({ ok: true, email: Boolean(process.env.RESEND_API_KEY) });
    }
    if (resource === "notifications") {
      const done = await admin.from("notifications").update({ read_at: new Date().toISOString() }).eq("owner_id", user.id).is("read_at", null);
      if (done.error) throw new Error("NOTIFICATIONS_UNAVAILABLE");
      return json({ ok: true });
    }
    if (resource === "agent-state") {
      const input = z
        .object({ id: z.uuid(), enabled: z.boolean() })
        .parse(body);
      const { data, error } = await admin.rpc("update_agent_enabled", {
        p_owner_id: user.id,
        p_agent_id: input.id,
        p_enabled: input.enabled,
      });
      if (error) throw error;
      return json(data);
    }
    if (
      resource === "live" ||
      resource === "orders" ||
      resource === "withdraw" ||
      resource === "deposit"
    ) {
      return json(
        {
          error:
            "Integração oficial ainda não habilitada. Nenhuma ordem ou transferência foi enviada.",
          code: "PROVIDER_NOT_CERTIFIED",
          gates: readiness(),
        },
        409,
      );
    }
    throw new ApiError(404, "NOT_FOUND", "Ação não encontrada.");
  } catch (error) {
    return failure(error);
  }
}
