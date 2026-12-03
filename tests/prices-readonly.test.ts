import { afterEach, describe, expect, it, vi } from "vitest";
import { bridgeQuote, loadPrices, readOnlyQuote } from "@/lib/prices";

const envKeys = ["VERCEL", "ATLAS_QUOTES_TOKEN", "ATLAS_QUOTES_PORT", "ATLAS_QUOTES_URL",
  "ATLAS_GATEWAY_URL", "ATLAS_GATEWAY_TOKEN", "ATLAS_GATEWAY_ACCOUNT_ID", "ATLAS_GATEWAY_PROVIDER_ID"] as const;
const original = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of envKeys) {
    const value = original[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

describe("read-only MT5 quote fallback", () => {
  it("is used after the execution quote is unavailable", async () => {
    delete process.env.VERCEL;
    process.env.ATLAS_QUOTES_TOKEN = "q".repeat(48);
    process.env.ATLAS_QUOTES_PORT = "8786";
    process.env.ATLAS_GATEWAY_URL = "http://127.0.0.1:8785";
    process.env.ATLAS_GATEWAY_TOKEN = "g".repeat(48);
    process.env.ATLAS_GATEWAY_ACCOUNT_ID = "test-account";
    process.env.ATLAS_GATEWAY_PROVIDER_ID = "MT5";
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/rpc")) {
        const { method } = JSON.parse(String(init?.body));
        if (method === "capabilities") return Response.json({ providerId: "MT5", documentationUrl: "https://example.test/mt5", verifiedAt: "2026-12-01T12:00:00.000Z",
          cashEquities: true, overnight: false, fractionalLots: false, orderKinds: ["LIMIT"], clientOrderLookup: true,
          nativeIdempotency: false, completeAccountReconciliation: true, cloudAuthorized: false });
        if (method === "account") return Response.json({ accountId: "test-account", currency: "BRL", mode: "REAL", cashOnly: true, observedAt: "2026-12-01T12:00:00.000Z" });
        if (method === "quote") return Response.json({ code: "GATEWAY_SYMBOL_NOT_ALLOWED" }, { status: 409 });
      }
      expect(String(input)).toBe("http://127.0.0.1:8786/quote?symbol=CMIG4");
      return Response.json({ symbol: "CMIG4", last: 11.25, quotedAt: "2026-12-01T12:00:00.000Z" });
    });
    vi.stubGlobal("fetch", transport);
    await expect(bridgeQuote("CMIG4")).resolves.toEqual({ price: 11.25, at: "2026-12-01T12:00:00.000Z" });
    expect(transport).toHaveBeenCalledTimes(4);
    const [, init] = transport.mock.calls.at(-1)!;
    expect(init?.method).toBe("GET");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${process.env.ATLAS_QUOTES_TOKEN}`);
  });

  it("never calls the local reader on Vercel", async () => {
    process.env.VERCEL = "1";
    process.env.ATLAS_QUOTES_TOKEN = "q".repeat(48);
    const transport = vi.fn();
    await expect(readOnlyQuote("CMIG4", transport as typeof fetch)).resolves.toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });

  it("uses the independent reader from loadPrices even when the execution gateway is unconfigured", async () => {
    delete process.env.VERCEL;
    delete process.env.ATLAS_GATEWAY_URL;
    delete process.env.ATLAS_GATEWAY_TOKEN;
    delete process.env.ATLAS_GATEWAY_ACCOUNT_ID;
    delete process.env.ATLAS_GATEWAY_PROVIDER_ID;
    process.env.ATLAS_QUOTES_TOKEN = "q".repeat(48);
    const transport = vi.fn(async () => Response.json({ symbol: "CMIG4", last: 11.25, quotedAt: "2026-12-01T12:00:00.000Z" }));
    vi.stubGlobal("fetch", transport);
    const query: Record<string, unknown> = { select: () => query, eq: () => query,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [{ ticker: "CMIG4" }], error: null }).then(resolve) };
    const db = { from: vi.fn(() => query) } as never;
    await expect(loadPrices(db, "owner")).resolves.toMatchObject({ source: "MT5", prices: { CMIG4: { price: 11.25 } } });
    expect(transport).toHaveBeenCalledOnce();
  });

  it("rejects invalid symbols and non-loopback endpoints", async () => {
    delete process.env.VERCEL;
    process.env.ATLAS_QUOTES_TOKEN = "q".repeat(48);
    const transport = vi.fn();
    await expect(readOnlyQuote("CMIG4/", transport as typeof fetch)).resolves.toBeNull();
    process.env.ATLAS_QUOTES_URL = "http://192.168.1.2:8786";
    await expect(readOnlyQuote("CMIG4", transport as typeof fetch)).resolves.toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects mismatched or malformed replies", async () => {
    delete process.env.VERCEL;
    process.env.ATLAS_QUOTES_TOKEN = "q".repeat(48);
    const transport = vi.fn(async () => Response.json({ symbol: "VIVT3", last: 11.25, quotedAt: "invalid" }));
    await expect(readOnlyQuote("CMIG4", transport as typeof fetch)).resolves.toBeNull();
  });
});
