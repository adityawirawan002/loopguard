import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { PassThrough } from "node:stream";

import worker, {
  CHAINS,
  extractAddress,
  classifyAssetClass,
  classifyLoanSymbol,
  computeLoopNetApr,
  normalizePendleMarket,
  normalizeMorphoMarket,
  evaluateLoopRisk,
  buildBorrowBenchmarks,
  buildLoopYields,
  buildUtilizationRisks,
  filterYields,
  loadSnapshot,
  signKey,
  verifyKey,
  signCheckoutToken,
  verifyCheckoutToken,
  verifyBasePayment,
  verifySolanaPayment,
  validateAlertInput,
  collectMatchingAlerts,
  formatDiscordEmbed,
  formatTelegramHtml,
  scheduled,
  escHtml,
  escapeXml,
  renderLoopGuardRssXml,
  renderLoopGuardJsonFeed,
  __resetSnapshotCache,
  __resetMemoryStore,
  resetX402FeePayerCache
} from "../dist/worker.mjs";

import {
  parseCliArgs,
  forwardJsonRpc,
  startStdioBridge
} from "../bin/loopguard-mcp.mjs";

const TEST_SECRET = "test-loopguard-hmac-secret-2026";
const PAY_BASE = "0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_SOL = "AWLoj1kvKdq5BGWVa4BVhUyyp7RUpwYDBS6sfUdHa8DA";
const USDC_SOL = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function createMockKv() {
  const store = new Map();
  return {
    store,
    async get(key) {
      const entry = store.get(key);
      return entry ? entry.value : null;
    },
    async put(key, value, opts = {}) {
      store.set(key, { value: String(value), opts });
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ prefix = "" } = {}) {
      const keys = [];
      for (const name of store.keys()) {
        if (name.startsWith(prefix)) keys.push({ name });
      }
      return { keys, list_complete: true };
    }
  };
}

function futureIso(daysFromNow) {
  return new Date(Date.now() + daysFromNow * 86_400_000).toISOString();
}

function buildMockFixtures() {
  const ptUsd3 = "0x1111111111111111111111111111111111111111";
  const ptReUsd = "0x2222222222222222222222222222222222222222";
  const ptInv = "0x3333333333333333333333333333333333333333";
  const ptWstEth = "0x4444444444444444444444444444444444444444";
  const ptBase = "0x5555555555555555555555555555555555555555";
  const ptArb = "0x6666666666666666666666666666666666666666";

  const pendleEth = {
    markets: [
      {
        name: "USD3",
        address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        expiry: futureIso(90),
        pt: `1-${ptUsd3}`,
        yt: "1-0x0000000000000000000000000000000000000001",
        details: {
          liquidity: 4_500_000,
          impliedApy: 0.16,
          underlyingApy: 0.12,
          aggregatedApy: 0.13,
          pendleApy: 0.005,
          maxBoostedApy: 0.15
        },
        isPrime: true,
        isNew: false,
        categoryIds: ["stables", "rwa"]
      },
      {
        name: "reUSD",
        address: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        expiry: futureIso(120),
        pt: `1-${ptReUsd}`,
        yt: "1-0x0000000000000000000000000000000000000002",
        details: {
          liquidity: 3_200_000,
          impliedApy: 0.11,
          aggregatedApy: 0.085,
          pendleApy: 0.004,
          maxBoostedApy: 0.09
        },
        isPrime: false,
        isNew: false,
        categoryIds: ["stables"]
      },
      {
        name: "lowYieldUSD",
        address: "0xcccccccccccccccccccccccccccccccccccccccc",
        expiry: futureIso(10),
        pt: `1-${ptInv}`,
        yt: "1-0x0000000000000000000000000000000000000003",
        details: {
          liquidity: 850_000,
          impliedApy: 0.04,
          aggregatedApy: 0.045,
          pendleApy: 0.0,
          maxBoostedApy: 0.045
        },
        isPrime: false,
        isNew: false,
        categoryIds: ["stables"]
      },
      {
        name: "wstETH",
        address: "0xdddddddddddddddddddddddddddddddddddddddd",
        expiry: futureIso(180),
        pt: `1-${ptWstEth}`,
        yt: "1-0x0000000000000000000000000000000000000004",
        details: {
          liquidity: 8_000_000,
          impliedApy: 0.036,
          aggregatedApy: 0.031,
          pendleApy: 0.002,
          maxBoostedApy: 0.035
        },
        isPrime: true,
        isNew: false,
        categoryIds: ["eth", "blue-chips"]
      }
    ]
  };

  const pendleBase = {
    markets: [
      {
        name: "yUTY",
        address: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        expiry: futureIso(45),
        pt: `8453-${ptBase}`,
        yt: "8453-0x0000000000000000000000000000000000000005",
        details: {
          liquidity: 220_000,
          impliedApy: 0.145,
          aggregatedApy: 0.12,
          pendleApy: 0.0,
          maxBoostedApy: 0.12
        },
        isPrime: false,
        isNew: true,
        categoryIds: ["stables"]
      },
      {
        name: "tinyPool",
        address: "0xffffffffffffffffffffffffffffffffffffffff",
        expiry: futureIso(60),
        pt: "8453-0x7777777777777777777777777777777777777777",
        yt: "8453-0x0000000000000000000000000000000000000006",
        details: {
          liquidity: 25_000,
          impliedApy: 0.32,
          aggregatedApy: 0.25,
          pendleApy: 0.0,
          maxBoostedApy: 0.25
        },
        isPrime: false,
        isNew: false,
        categoryIds: ["stables"]
      }
    ]
  };

  const pendleArb = {
    markets: [
      {
        name: "sUSDai",
        address: "0x9999999999999999999999999999999999999999",
        expiry: futureIso(75),
        pt: `42161-${ptArb}`,
        yt: "42161-0x0000000000000000000000000000000000000007",
        details: {
          liquidity: 2_900_000,
          impliedApy: 0.125,
          aggregatedApy: 0.11,
          pendleApy: 0.003,
          maxBoostedApy: 0.115
        },
        isPrime: false,
        isNew: false,
        categoryIds: ["stables", "rwa"]
      }
    ]
  };

  const morphoTop = [
    {
      uniqueKey: "0x0001",
      lltv: "860000000000000000",
      morphoBlue: { chain: { id: 1, network: "Ethereum" } },
      loanAsset: { symbol: "USDC", address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", decimals: 6 },
      collateralAsset: { symbol: "cbBTC", address: "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf", decimals: 8 },
      state: {
        borrowApy: 0.045,
        netBorrowApy: 0.045,
        supplyApy: 0.038,
        utilization: 0.83,
        supplyAssetsUsd: 200_000_000,
        borrowAssetsUsd: 166_000_000,
        liquidityAssetsUsd: 34_000_000
      }
    },
    {
      uniqueKey: "0x0002",
      lltv: "945000000000000000",
      morphoBlue: { chain: { id: 1, network: "Ethereum" } },
      loanAsset: { symbol: "WETH", address: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", decimals: 18 },
      collateralAsset: { symbol: "wstETH", address: "0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0", decimals: 18 },
      state: {
        borrowApy: 0.022,
        netBorrowApy: 0.022,
        supplyApy: 0.017,
        utilization: 0.78,
        supplyAssetsUsd: 150_000_000,
        borrowAssetsUsd: 117_000_000,
        liquidityAssetsUsd: 33_000_000
      }
    },
    {
      uniqueKey: "0x0003",
      lltv: "860000000000000000",
      morphoBlue: { chain: { id: 8453, network: "Base" } },
      loanAsset: { symbol: "USDC", address: USDC_BASE, decimals: 6 },
      collateralAsset: { symbol: "cbBTC", address: "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf", decimals: 8 },
      state: {
        borrowApy: 0.05,
        netBorrowApy: 0.05,
        supplyApy: 0.043,
        utilization: 0.895,
        supplyAssetsUsd: 90_000_000,
        borrowAssetsUsd: 80_550_000,
        liquidityAssetsUsd: 9_450_000
      }
    }
  ];

  const morphoArb = [
    {
      uniqueKey: "0x0004",
      lltv: "860000000000000000",
      morphoBlue: { chain: { id: 42161, network: "Arbitrum" } },
      loanAsset: { symbol: "USDC", address: "0xaf88d065e77c8cc2239327c5edb3a432268e5831", decimals: 6 },
      collateralAsset: { symbol: "WBTC", address: "0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f", decimals: 8 },
      state: {
        borrowApy: 0.04,
        netBorrowApy: 0.04,
        supplyApy: 0.035,
        utilization: 0.885,
        supplyAssetsUsd: 5_000_000,
        borrowAssetsUsd: 4_425_000,
        liquidityAssetsUsd: 575_000
      }
    }
  ];

  const morphoPt = [
    {
      uniqueKey: "0xpt01",
      lltv: "860000000000000000",
      morphoBlue: { chain: { id: 1, network: "Ethereum" } },
      loanAsset: { symbol: "USDC", address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", decimals: 6 },
      collateralAsset: { symbol: "PT-USD3-2027", address: ptUsd3, decimals: 18 },
      state: {
        borrowApy: 0.07,
        netBorrowApy: 0.07,
        supplyApy: 0.055,
        utilization: 0.72,
        supplyAssetsUsd: 12_500_000,
        borrowAssetsUsd: 9_000_000,
        liquidityAssetsUsd: 3_500_000
      }
    },
    {
      uniqueKey: "0xpt02",
      lltv: "915000000000000000",
      morphoBlue: { chain: { id: 1, network: "Ethereum" } },
      loanAsset: { symbol: "USDC", address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", decimals: 6 },
      collateralAsset: { symbol: "PT-reUSD-2027", address: ptReUsd, decimals: 18 },
      state: {
        borrowApy: 0.068,
        netBorrowApy: 0.068,
        supplyApy: 0.061,
        utilization: 0.925,
        supplyAssetsUsd: 22_000_000,
        borrowAssetsUsd: 20_350_000,
        liquidityAssetsUsd: 1_650_000
      }
    },
    {
      uniqueKey: "0xpt03",
      lltv: "860000000000000000",
      morphoBlue: { chain: { id: 1, network: "Ethereum" } },
      loanAsset: { symbol: "USDC", address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", decimals: 6 },
      collateralAsset: { symbol: "PT-lowYieldUSD-2026", address: ptInv, decimals: 18 },
      state: {
        borrowApy: 0.085,
        netBorrowApy: 0.085,
        supplyApy: 0.074,
        utilization: 0.89,
        supplyAssetsUsd: 4_000_000,
        borrowAssetsUsd: 3_560_000,
        liquidityAssetsUsd: 440_000
      }
    }
  ];

  return { pendleEth, pendleBase, pendleArb, morphoTop, morphoArb, morphoPt };
}

function installMockFetch({ extraHandler } = {}) {
  const fx = buildMockFixtures();
  const calls = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, method: init.method || "GET", body: init.body });

    if (extraHandler) {
      const handled = await extraHandler(u, init);
      if (handled) return handled;
    }

    if (u.includes("/core/v1/1/markets/active")) {
      return new Response(JSON.stringify(fx.pendleEth), { status: 200 });
    }
    if (u.includes("/core/v1/8453/markets/active")) {
      return new Response(JSON.stringify(fx.pendleBase), { status: 200 });
    }
    if (u.includes("/core/v1/42161/markets/active")) {
      return new Response(JSON.stringify(fx.pendleArb), { status: 200 });
    }
    if (u.includes("blue-api.morpho.org/graphql")) {
      return new Response(
        JSON.stringify({
          data: {
            top: { items: fx.morphoTop },
            arb: { items: fx.morphoArb },
            pt: { items: fx.morphoPt }
          }
        }),
        { status: 200 }
      );
    }

    throw new Error(`Unexpected unmocked fetch: ${u}`);
  };

  return {
    calls,
    restore() {
      globalThis.fetch = originalFetch;
    }
  };
}

describe("LoopGuard math, normalization, and risk engine", () => {
  it("extracts addresses and classifies asset & loan families", () => {
    assert.equal(
      extractAddress("1-0xB253EFF1104802B97AC7E3AC9FDD73AECE295A2C"),
      "0xb253eff1104802b97ac7e3ac9fdd73aece295a2c"
    );
    assert.equal(classifyAssetClass("wstETH", ["eth"]), "eth");
    assert.equal(classifyAssetClass("hBTC", []), "btc");
    assert.equal(classifyAssetClass("sUSDai", ["stables", "rwa"]), "stable");
    assert.equal(classifyLoanSymbol("USDC"), "stable");
    assert.equal(classifyLoanSymbol("WETH"), "eth");
    assert.equal(classifyLoanSymbol("WBTC"), "btc");
  });

  it("computes leveraged PT-loop Net APR L*pt - (L-1)*borrow accurately", () => {
    assert.equal(computeLoopNetApr(16, 7, 3), 34);
    assert.equal(computeLoopNetApr(16, 7, 5), 52);
    assert.equal(computeLoopNetApr(4, 8.5, 3), -5);
    assert.equal(computeLoopNetApr(4, 8.5, 5), -14);
  });

  it("normalizes Pendle v2 active and flat market shapes", () => {
    const nowMs = Date.parse("2026-12-13T12:00:00.000Z");
    const m = normalizePendleMarket(
      {
        name: "USD3",
        address: "0x1111111111111111111111111111111111111111",
        expiry: "2027-01-12T12:00:00.000Z",
        pt: "1-0x2222222222222222222222222222222222222222",
        yt: "1-0x3333333333333333333333333333333333333333",
        details: {
          liquidity: 4_545_100,
          impliedApy: 0.1537,
          underlyingApy: 0.121,
          aggregatedApy: 0.1313,
          pendleApy: 0.004
        },
        categoryIds: ["stables"]
      },
      1,
      nowMs
    );
    assert.equal(m.chain, "ethereum");
    assert.equal(m.daysToMaturity, 30);
    assert.equal(m.impliedApy, 15.37);
    assert.equal(m.underlyingApy, 12.1);
    assert.equal(m.fixedMinusUnderlyingSpread, 3.27);
    assert.equal(m.ptAddress, "0x2222222222222222222222222222222222222222");

    const flat = normalizePendleMarket(
      {
        simpleName: "sUSDai",
        address: "0x4444444444444444444444444444444444444444",
        expiry: "2027-01-22T12:00:00.000Z",
        pt: { address: "0x5555555555555555555555555555555555555555" },
        impliedApy: 0.1156,
        underlyingApy: 0.1117,
        liquidity: { usd: 2_893_681 }
      },
      42161,
      nowMs
    );
    assert.equal(flat.chain, "arbitrum");
    assert.equal(flat.daysToMaturity, 40);
    assert.equal(flat.liquidityUsd, 2_893_681);
  });

  it("flags UTILIZATION_SPIKE, LOOP_INVERTED, MATURITY_SOON, and scores deterministically", () => {
    const safe = evaluateLoopRisk({
      impliedApy: 16,
      borrowApy: 7,
      loop3xNetApr: 34,
      liquidityUsd: 4_500_000,
      daysToMaturity: 90,
      utilizationPct: 72,
      borrowSource: "morpho_pt_direct"
    });
    assert.equal(safe.riskLevel, "SAFE");
    assert.deepEqual(safe.riskFlags, []);
    assert.ok(safe.yieldScore >= 70 && safe.yieldScore <= 100);

    const danger = evaluateLoopRisk({
      impliedApy: 4,
      borrowApy: 8.5,
      loop3xNetApr: -5,
      liquidityUsd: 850_000,
      daysToMaturity: 10,
      utilizationPct: 89,
      borrowSource: "morpho_pt_direct"
    });
    assert.equal(danger.riskLevel, "DANGER");
    assert.equal(danger.isInverted, true);
    assert.ok(danger.riskFlags.includes("LOOP_INVERTED"));
    assert.ok(danger.riskFlags.includes("UTILIZATION_SPIKE"));
    assert.ok(danger.riskFlags.includes("MATURITY_SOON"));
    assert.ok(danger.yieldScore < safe.yieldScore);
  });

  it("matches direct Morpho PT collateral markets and falls back to chain borrow benchmarks", () => {
    const fx = buildMockFixtures();
    const pendle = [
      ...fx.pendleEth.markets.map((m) => normalizePendleMarket(m, 1)),
      ...fx.pendleBase.markets.map((m) => normalizePendleMarket(m, 8453)),
      ...fx.pendleArb.markets.map((m) => normalizePendleMarket(m, 42161))
    ];
    const morpho = [...fx.morphoTop, ...fx.morphoArb, ...fx.morphoPt].map(normalizeMorphoMarket);
    const { yields } = buildLoopYields(pendle, morpho);

    const usd3 = yields.find((y) => y.name === "USD3");
    assert.equal(usd3.borrowSource, "morpho_pt_direct");
    assert.equal(usd3.borrowApy, 7);
    assert.equal(usd3.loop3xNetApr, 34);
    assert.equal(usd3.riskLevel, "SAFE");

    const reUsd = yields.find((y) => y.name === "reUSD");
    assert.equal(reUsd.borrowSource, "morpho_pt_direct");
    assert.equal(reUsd.morphoUtilizationPct, 92.5);
    assert.equal(reUsd.riskLevel, "DANGER");
    assert.ok(reUsd.riskFlags.includes("UTILIZATION_SPIKE"));

    const arb = yields.find((y) => y.name === "sUSDai");
    assert.equal(arb.borrowSource, "morpho_chain_benchmark");
    assert.equal(arb.borrowApy, 4);
    assert.equal(arb.loop3xNetApr, 29.5);

    const wstEth = yields.find((y) => y.name === "wstETH");
    assert.equal(wstEth.borrowAsset, "WETH");
    assert.equal(wstEth.borrowApy, 2.2);

    const highRisks = buildUtilizationRisks(morpho, { minSupplyUsd: 100_000, minUtilization: 88 });
    assert.equal(highRisks.length, 4);
    assert.equal(highRisks[0].utilizationPct, 92.5);
  });
});

describe("LoopGuard HTTP routes, billing, alerts, cron, and MCP", () => {
  let mock;

  beforeEach(() => {
    __resetSnapshotCache();
    __resetMemoryStore();
    resetX402FeePayerCache();
  });

  afterEach(() => {
    if (mock) {
      mock.restore();
      mock = null;
    }
  });

  it("serves dashboard with Glama backlink and sibling links, plus discovery docs", async () => {
    const res = await worker.fetch(new Request("https://yield.monis.dpdns.org/"), {});
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('href="https://glama.ai/mcp/connectors/io.github.adityawirawan002/loopguard"'));
    assert.ok(html.includes("FundingRadar"));
    assert.ok(html.includes("Sharp"));
    assert.ok(html.includes("CrossArb"));
    assert.ok(html.includes("AgentRoute"));
    assert.ok(html.includes("https://route.monis.dpdns.org"));
    assert.ok(html.includes("https://swap.monis.dpdns.org"));
    assert.ok(html.includes("npx @moni73/swap-widget"));
    assert.ok(html.includes("MoniTools"));

    const health = await (
      await worker.fetch(new Request("https://yield.monis.dpdns.org/api/health"), {
        SIGNING_SECRET: TEST_SECRET
      })
    ).json();
    assert.equal(health.ok, true);
    assert.equal(health.service, "loopguard");
    assert.equal(health.version, "1.0.0");
    assert.equal(health.signingSecret, true);
    assert.equal(health.chains.length, 3);

    const serverJson = await (
      await worker.fetch(new Request("https://yield.monis.dpdns.org/server.json"), {})
    ).json();
    assert.equal(serverJson.name, "io.github.adityawirawan002/loopguard");
    assert.ok(
      serverJson.description.length <= 100,
      `server.json description too long: ${serverJson.description.length}`
    );

    for (const path of ["/openapi.json", "/llms.txt", "/robots.txt", "/sitemap.xml", "/favicon.svg"]) {
      const r = await worker.fetch(new Request(`https://yield.monis.dpdns.org${path}`), {});
      assert.equal(r.status, 200, `${path} should return 200`);
    }
  });

  it("serves free /api/yields and gates /api/pro/yields + CSV export", async () => {
    mock = installMockFetch();
    const env = { SIGNING_SECRET: TEST_SECRET };

    const freeRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/api/yields"), env);
    assert.equal(freeRes.status, 200);
    const freeBody = await freeRes.json();
    assert.equal(freeBody.ok, true);
    assert.equal(freeBody.tier, "free");
    assert.equal(freeBody.yields.some((y) => y.name === "tinyPool"), false);
    assert.ok(freeBody.yields.length >= 5);
    assert.ok(freeBody.utilizationWatch.length >= 3);

    const unauth = await worker.fetch(new Request("https://yield.monis.dpdns.org/api/pro/yields"), env);
    assert.equal(unauth.status, 401);

    const proKey = await signKey(
      { v: 1, t: "pro", exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000) },
      TEST_SECRET
    );
    const proRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/pro/yields?chain=ethereum&directOnly=true", {
        headers: { authorization: `Bearer ${proKey}` }
      }),
      env
    );
    assert.equal(proRes.status, 200);
    const proBody = await proRes.json();
    assert.equal(proBody.tier, "pro");
    assert.ok(proBody.yields.every((y) => y.chain === "ethereum" && y.borrowSource === "morpho_pt_direct"));

    const csvRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/pro/yields?format=csv", {
        headers: { authorization: `Bearer ${proKey}` }
      }),
      env
    );
    assert.equal(csvRes.status, 200);
    assert.ok((csvRes.headers.get("content-type") || "").includes("text/csv"));
    const csv = await csvRes.text();
    assert.ok(csv.startsWith("chain,pool,expiry_date,days_to_maturity,pt_fixed_apy_pct"));
    assert.ok(csv.includes("USD3"));
  });

  it("retries a transient Pendle upstream failure once and returns fresh yields", async () => {
    const ethUrl = CHAINS.ethereum.pendleUrl;
    let ethCalls = 0;
    mock = installMockFetch({
      extraHandler: async (u) => {
        if (u === ethUrl) {
          ethCalls += 1;
          if (ethCalls === 1) {
            return new Response("rate limited", { status: 429 });
          }
        }
        return null;
      }
    });

    const res = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/yields"),
      { SIGNING_SECRET: TEST_SECRET }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.stale, false);
    assert.equal(ethCalls, 2);
    assert.ok(body.yields.length > 0);
  });

  it("falls back to KV last-good snapshot with stale metadata when Pendle is down", async () => {
    const kv = createMockKv();
    const env = { SIGNING_SECRET: TEST_SECRET, LOOPGUARD_KV: kv };
    mock = installMockFetch();

    const fresh = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/yields"),
      env
    );
    assert.equal(fresh.status, 200);
    assert.equal((await fresh.json()).stale, false);
    assert.equal(kv.store.has("snapshot:yields:v1"), true);

    mock.restore();
    mock = null;
    __resetSnapshotCache();
    mock = installMockFetch({
      extraHandler: async () => new Response("upstream down", { status: 503 })
    });

    const stale = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/yields"),
      env
    );
    assert.equal(stale.status, 200);
    const body = await stale.json();
    assert.equal(body.ok, true);
    assert.equal(body.stale, true);
    assert.equal(body.staleSource, "kv");
    assert.ok(body.staleAgeSeconds >= 0);
    assert.ok(body.yields.length > 0);
  });

  it("serves stale in-memory snapshot when Pendle fails after snapshot TTL", async () => {
    mock = installMockFetch();
    const env = { SIGNING_SECRET: TEST_SECRET };
    const realNow = Date.now;
    let offset = 0;
    Date.now = () => realNow() + offset;
    try {
      const fresh = await worker.fetch(
        new Request("https://yield.monis.dpdns.org/api/yields"),
        env
      );
      assert.equal(fresh.status, 200);

      offset = 60_000; // past the 45s snapshot TTL
      mock.restore();
      mock = installMockFetch({
        extraHandler: async () => new Response("upstream down", { status: 503 })
      });

      const stale = await worker.fetch(
        new Request("https://yield.monis.dpdns.org/api/yields"),
        env
      );
      assert.equal(stale.status, 200);
      const body = await stale.json();
      assert.equal(body.ok, true);
      assert.equal(body.stale, true);
      assert.equal(body.staleSource, "memory");
      assert.ok(body.staleAgeSeconds >= 59);
    } finally {
      Date.now = realNow;
    }
  });

  it("guards snapshot KV read/write failures on /api/yields", async () => {
    mock = installMockFetch();
    const badKv = {
      async get() {
        throw new Error("kv get down");
      },
      async put() {
        throw new Error("kv put down");
      }
    };
    const env = { SIGNING_SECRET: TEST_SECRET, LOOPGUARD_KV: badKv };

    const fresh = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/yields"),
      env
    );
    assert.equal(fresh.status, 200);
    assert.equal((await fresh.json()).ok, true);

    __resetSnapshotCache();
    mock.restore();
    mock = installMockFetch({
      extraHandler: async () => new Response("upstream down", { status: 503 })
    });
    const failed = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/yields"),
      env
    );
    assert.equal(failed.status, 502);
    assert.equal((await failed.json()).error, "upstream_unavailable");
  });

  it("degrades gracefully when some Pendle chains and Morpho fail", async () => {
    mock = installMockFetch({
      extraHandler: async (u) => {
        if (
          u.includes("/core/v1/8453/markets/active") ||
          u.includes("/core/v1/42161/markets/active") ||
          u.includes("blue-api.morpho.org/graphql")
        ) {
          return new Response("upstream down", { status: 503 });
        }
        return null;
      }
    });

    const res = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/yields"),
      { SIGNING_SECRET: TEST_SECRET }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.stale, false);
    assert.ok(body.chainsLive.includes("ethereum"));
    assert.equal(body.chainHealth.find((c) => c.id === "base").live, false);
    assert.equal(body.stats.morphoMarketsTracked, 0);
  });

  it("enforces stateless 2-step Base & Solana USDC checkout (0 KV writes) and strict 409 no-leak replay protection", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const buyerBase = "0x1111111111111111111111111111111111111111";
    const buyerSol = "7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV";
    const baseTx = "0x" + "a".repeat(64);
    const solSig = "5" + "B".repeat(87);
    const paddedPayTo = "0x" + "0".repeat(24) + PAY_BASE.slice(2).toLowerCase();
    const padAddr = (addr) => "0x" + "0".repeat(24) + addr.slice(2).toLowerCase();

    const kv = createMockKv();
    const env = { PRO_HMAC_SECRET: TEST_SECRET, SIGNING_SECRET: TEST_SECRET, LOOPGUARD_KV: kv };

    // Fail closed 503 if signing secret unset
    const noSecret = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", plan: "pro30" })
      }),
      {}
    );
    assert.equal(noSecret.status, 503);

    // Step 1: Create Base pro30 checkout (0 KV writes)
    const cBaseRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", plan: "pro30", payerAddress: buyerBase })
      }),
      env
    );
    assert.equal(cBaseRes.status, 201);
    const cBase = await cBaseRes.json();
    assert.equal(cBase.ok, true);
    assert.equal(cBase.chain, "base");
    assert.equal(cBase.plan, "pro30");
    assert.equal(cBase.receiver, PAY_BASE);
    assert.equal(cBase.usdcContract, USDC_BASE);
    assert.equal(cBase.payerAddress, buyerBase);
    assert.ok(cBase.exactAmountMicros >= 25_000_001 && cBase.exactAmountMicros <= 25_009_999);
    assert.equal(kv.store.size, 0, "POST /api/checkout must perform 0 KV writes");

    // Step 1b: Create Solana pass7 checkout (0 KV writes)
    const cSolRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "solana", plan: "pass7", payerAddress: buyerSol })
      }),
      env
    );
    assert.equal(cSolRes.status, 201);
    const cSol = await cSolRes.json();
    assert.equal(cSol.chain, "solana");
    assert.equal(cSol.plan, "pass7");
    assert.equal(cSol.receiver, PAY_SOL);
    assert.equal(cSol.usdcContract, USDC_SOL);
    assert.equal(cSol.payerAddress, buyerSol);
    assert.ok(cSol.exactAmountMicros >= 9_000_001 && cSol.exactAmountMicros <= 9_009_999);
    assert.equal(kv.store.size, 0, "POST /api/checkout must perform 0 KV writes");

    mock = installMockFetch({
      extraHandler: async (u, init) => {
        if (u.includes("base")) {
          const body = JSON.parse(init.body);
          if (body.method === "eth_getTransactionReceipt") {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: {
                  status: "0x1",
                  blockNumber: "0x100",
                  logs: [
                    {
                      address: USDC_BASE,
                      topics: [TRANSFER_TOPIC, padAddr(buyerBase), paddedPayTo],
                      data: "0x" + BigInt(cBase.exactAmountMicros).toString(16).padStart(64, "0")
                    }
                  ]
                }
              }),
              { status: 200 }
            );
          }
          if (body.method === "eth_getBlockByNumber") {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: { timestamp: "0x" + nowSec.toString(16) }
              }),
              { status: 200 }
            );
          }
        }
        if (u.includes("solana")) {
          const delta = BigInt(cSol.exactAmountMicros);
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                slot: 300000000,
                blockTime: nowSec,
                transaction: {
                  message: {
                    accountKeys: [{ pubkey: buyerSol, signer: true, writable: true }]
                  }
                },
                meta: {
                  err: null,
                  preTokenBalances: [
                    { mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: "1000000" } },
                    { mint: USDC_SOL, owner: buyerSol, uiTokenAmount: { amount: "50000000" } }
                  ],
                  postTokenBalances: [
                    { mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: (1_000_000n + delta).toString() } },
                    { mint: USDC_SOL, owner: buyerSol, uiTokenAmount: { amount: (50_000_000n - delta).toString() } }
                  ]
                }
              }
            }),
            { status: 200 }
          );
        }
        return null;
      }
    });

    // Step 2: Activate Base pro30
    const r1 = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: cBase.checkoutToken, chain: "base", txHash: baseTx })
      }),
      env
    );
    assert.equal(r1.status, 200);
    const b1 = await r1.json();
    assert.equal(b1.ok, true);
    assert.equal(b1.tier, "pro");
    assert.equal(b1.expiresInDays, 30);
    assert.equal(b1.replayed, false);
    assert.ok(b1.apiKey.startsWith("loop_"));
    assert.equal(kv.store.get(`tx:base:${baseTx}`).value.includes(b1.apiKey), false, "KV replay record must NOT store apiKey");

    // Replay of same active tx MUST return 409 tx_already_used with ZERO key leakage
    const r2 = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: cBase.checkoutToken, chain: "base", txHash: baseTx })
      }),
      env
    );
    const b2 = await r2.json();
    assert.equal(r2.status, 409);
    assert.equal(b2.error, "tx_already_used");
    assert.equal(b2.apiKey, undefined);
    assert.equal(JSON.stringify(b2).includes("loop_"), false);

    // Step 2b: Activate Solana pass7
    const rSol = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: cSol.checkoutToken, chain: "solana", txHash: solSig })
      }),
      env
    );
    assert.equal(rSol.status, 200);
    const bSol = await rSol.json();
    assert.equal(bSol.tier, "pass");
    assert.equal(bSol.expiresInDays, 7);
    assert.equal(bSol.exactAmountMicros, cSol.exactAmountMicros);
    const verified = await verifyKey(bSol.apiKey, TEST_SECRET);
    assert.equal(verified.ok, true);

    // Replay Solana tx returns 409 without leaking key
    const rSolReplay = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: cSol.checkoutToken, chain: "solana", txHash: solSig })
      }),
      env
    );
    assert.equal(rSolReplay.status, 409);
    const bSolReplay = await rSolReplay.json();
    assert.equal(bSolReplay.error, "tx_already_used");
    assert.equal(bSolReplay.apiKey, undefined);
  });

  it("blocks payment spoofing attacks: unbound activate, tampered/expired token, historical tx, round amount, wrong payer, missing timestamp", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const kv = createMockKv();
    const env = { PRO_HMAC_SECRET: TEST_SECRET, SIGNING_SECRET: TEST_SECRET, LOOPGUARD_KV: kv };
    const buyerBase = "0x3333333333333333333333333333333333333333";
    const attackerBase = "0x4444444444444444444444444444444444444444";
    const buyerSol = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
    const attackerSol = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
    const padAddr = (addr) => "0x" + "0".repeat(24) + addr.slice(2).toLowerCase();
    const paddedTo = padAddr(PAY_BASE);
    const txBase = "0x" + "d".repeat(64);
    const sigSol = "6" + "C".repeat(86);

    // 1. Unbound activate -> 400 checkout_intent_required
    const unboundRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", txHash: txBase })
      }),
      env
    );
    assert.equal(unboundRes.status, 400);
    assert.equal((await unboundRes.json()).error, "checkout_intent_required");

    // 2. Tampered & wrong-secret checkoutToken -> 403 invalid_checkout_token
    const cRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", plan: "pass7", payerAddress: buyerBase })
      }),
      env
    );
    const checkout = await cRes.json();
    const tamperedToken = `${checkout.checkoutToken.slice(0, -3)}AAA`;
    const tamperRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: tamperedToken, txHash: txBase })
      }),
      env
    );
    assert.equal(tamperRes.status, 403);
    assert.equal((await tamperRes.json()).error, "invalid_checkout_token");

    const wrongSecretToken = await signCheckoutToken(
      {
        v: 1,
        id: "pi_deadbeef12345678",
        chain: "base",
        plan: "pass7",
        exactAmountMicros: 9_001_234,
        payerAddress: null,
        iat: nowSec,
        exp: nowSec + 1800,
        n: "1234567890abcdef"
      },
      "wrong-secret"
    );
    const wrongSecretRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: wrongSecretToken, txHash: txBase })
      }),
      env
    );
    assert.equal(wrongSecretRes.status, 403);
    assert.equal((await wrongSecretRes.json()).error, "invalid_checkout_token");

    // 3. Expired checkoutToken -> 410 intent_expired
    const expiredToken = await signCheckoutToken(
      {
        v: 1,
        id: "pi_0011223344556677",
        chain: "base",
        plan: "pass7",
        exactAmountMicros: 9_004_321,
        payerAddress: null,
        iat: nowSec - 3600,
        exp: nowSec - 60,
        n: "abcdef0123456789"
      },
      TEST_SECRET
    );
    const expRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: expiredToken, txHash: txBase })
      }),
      env
    );
    assert.equal(expRes.status, 410);
    assert.equal((await expRes.json()).error, "intent_expired");
    assert.equal((await verifyCheckoutToken(expiredToken, TEST_SECRET, nowSec)).reason, "expired");

    const makeBaseFetch = ({ amt, from, blockTs, failBlock = false }) => async (_url, init) => {
      const rpc = JSON.parse(String(init.body || "{}"));
      if (rpc.method === "eth_getBlockByNumber") {
        if (failBlock) return new Response("err", { status: 500 });
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: blockTs == null ? {} : { timestamp: "0x" + blockTs.toString(16) }
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            status: "0x1",
            blockNumber: "0x100",
            logs: [
              {
                address: USDC_BASE,
                topics: [TRANSFER_TOPIC, padAddr(from), paddedTo],
                data: "0x" + BigInt(amt).toString(16)
              }
            ]
          }
        }),
        { status: 200 }
      );
    };

    // 4. Historical tx predating checkout -> 422 tx_predates_checkout
    const basePredate = await verifyBasePayment(txBase, {
      exactAmountMicros: checkout.exactAmountMicros,
      minTimestamp: nowSec - 15,
      maxTimestamp: nowSec + 2100,
      payerAddress: buyerBase,
      now: nowSec,
      fetchImpl: makeBaseFetch({ amt: checkout.exactAmountMicros, from: buyerBase, blockTs: nowSec - 600 })
    });
    assert.equal(basePredate.ok, false);
    assert.equal(basePredate.status, 422);
    assert.equal(basePredate.code, "tx_predates_checkout");

    // 4b. After checkout expiry -> 422 tx_after_checkout_expiry
    const baseAfter = await verifyBasePayment(txBase, {
      exactAmountMicros: checkout.exactAmountMicros,
      minTimestamp: nowSec - 15,
      maxTimestamp: nowSec + 100,
      payerAddress: buyerBase,
      now: nowSec,
      fetchImpl: makeBaseFetch({ amt: checkout.exactAmountMicros, from: buyerBase, blockTs: nowSec + 500 })
    });
    assert.equal(baseAfter.ok, false);
    assert.equal(baseAfter.status, 422);
    assert.equal(baseAfter.code, "tx_after_checkout_expiry");

    // 4c. Fail closed when Base block timestamp unavailable
    const baseNoTs = await verifyBasePayment(txBase, {
      exactAmountMicros: checkout.exactAmountMicros,
      minTimestamp: nowSec - 15,
      maxTimestamp: nowSec + 2100,
      payerAddress: buyerBase,
      now: nowSec,
      fetchImpl: makeBaseFetch({ amt: checkout.exactAmountMicros, from: buyerBase, blockTs: null, failBlock: true })
    });
    assert.equal(baseNoTs.ok, false);
    assert.equal(baseNoTs.status, 502);

    // 5. Round/wrong amount -> 422 exact_amount_mismatch
    const baseRound = await verifyBasePayment(txBase, {
      exactAmountMicros: checkout.exactAmountMicros,
      minTimestamp: nowSec - 15,
      maxTimestamp: nowSec + 2100,
      payerAddress: buyerBase,
      now: nowSec,
      fetchImpl: makeBaseFetch({ amt: 9_000_000, from: buyerBase, blockTs: nowSec })
    });
    assert.equal(baseRound.ok, false);
    assert.equal(baseRound.status, 422);
    assert.equal(baseRound.code, "exact_amount_mismatch");

    // 6. Wrong payerAddress on Base -> 422 payer_mismatch
    const baseWrongPayer = await verifyBasePayment(txBase, {
      exactAmountMicros: checkout.exactAmountMicros,
      minTimestamp: nowSec - 15,
      maxTimestamp: nowSec + 2100,
      payerAddress: buyerBase,
      now: nowSec,
      fetchImpl: makeBaseFetch({ amt: checkout.exactAmountMicros, from: attackerBase, blockTs: nowSec })
    });
    assert.equal(baseWrongPayer.ok, false);
    assert.equal(baseWrongPayer.status, 422);
    assert.equal(baseWrongPayer.code, "payer_mismatch");

    // 7. Solana exact amount, payer, timestamp, and fail-closed missing blockTime
    const makeSolFetch = ({ delta, sender, feePayer, blockTime }) => async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            slot: 999,
            blockTime,
            transaction: { message: { accountKeys: [{ pubkey: feePayer, signer: true }] } },
            meta: {
              err: null,
              preTokenBalances: [
                { mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: "1000000" } },
                { mint: USDC_SOL, owner: sender, uiTokenAmount: { amount: "50000000" } }
              ],
              postTokenBalances: [
                { mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: (1_000_000n + BigInt(delta)).toString() } },
                { mint: USDC_SOL, owner: sender, uiTokenAmount: { amount: (50_000_000n - BigInt(delta)).toString() } }
              ]
            }
          }
        }),
        { status: 200 }
      );

    const solMismatch = await verifySolanaPayment(sigSol, {
      exactAmountMicros: 9_001_234,
      minTimestamp: nowSec - 15,
      maxTimestamp: nowSec + 2100,
      payerAddress: buyerSol,
      now: nowSec,
      fetchImpl: makeSolFetch({ delta: 9_000_000, sender: buyerSol, feePayer: buyerSol, blockTime: nowSec })
    });
    assert.equal(solMismatch.ok, false);
    assert.equal(solMismatch.status, 422);
    assert.equal(solMismatch.code, "exact_amount_mismatch");

    const solWrongPayer = await verifySolanaPayment(sigSol, {
      exactAmountMicros: 9_001_234,
      minTimestamp: nowSec - 15,
      maxTimestamp: nowSec + 2100,
      payerAddress: buyerSol,
      now: nowSec,
      fetchImpl: makeSolFetch({ delta: 9_001_234, sender: attackerSol, feePayer: attackerSol, blockTime: nowSec })
    });
    assert.equal(solWrongPayer.ok, false);
    assert.equal(solWrongPayer.status, 422);
    assert.equal(solWrongPayer.code, "payer_mismatch");

    const solPredate = await verifySolanaPayment(sigSol, {
      exactAmountMicros: 9_001_234,
      minTimestamp: nowSec - 15,
      maxTimestamp: nowSec + 2100,
      payerAddress: buyerSol,
      now: nowSec,
      fetchImpl: makeSolFetch({ delta: 9_001_234, sender: buyerSol, feePayer: buyerSol, blockTime: nowSec - 600 })
    });
    assert.equal(solPredate.ok, false);
    assert.equal(solPredate.status, 422);
    assert.equal(solPredate.code, "tx_predates_checkout");

    const solNoTime = await verifySolanaPayment(sigSol, {
      exactAmountMicros: 9_001_234,
      minTimestamp: nowSec - 15,
      maxTimestamp: nowSec + 2100,
      payerAddress: buyerSol,
      now: nowSec,
      fetchImpl: makeSolFetch({ delta: 9_001_234, sender: buyerSol, feePayer: buyerSol, blockTime: null })
    });
    assert.equal(solNoTime.ok, false);
    assert.equal(solNoTime.status, 502);
  });

  it("rejects malformed tx hashes and tampered/expired bearer keys cleanly", async () => {
    const badBase = await verifyBasePayment("0x1234");
    assert.equal(badBase.ok, false);
    assert.equal(badBase.code, "invalid_tx_hash");

    const badSol = await verifySolanaPayment("not-valid");
    assert.equal(badSol.ok, false);
    assert.equal(badSol.code, "invalid_tx_hash");

    const expired = await signKey({ v: 1, t: "pass", exp: 1000, iat: 900 }, TEST_SECRET);
    const check = await verifyKey(expired, TEST_SECRET, 2000);
    assert.equal(check.ok, false);
    assert.equal(check.reason, "expired");

    const tampered = `${expired.slice(0, -2)}AA`;
    const checkTamper = await verifyKey(tampered, TEST_SECRET, 950);
    assert.equal(checkTamper.ok, false);
    assert.equal(checkTamper.reason, "bad_signature");
  });

  it("blocks Discord webhook SSRF and runs scheduled() with 6h KV deduplication", async () => {
    for (const badUrl of [
      "http://169.254.169.254/latest/meta-data/",
      "https://evil.example.com/api/webhooks/123/abc",
      "https://discord.com.evil.com/api/webhooks/123/abc",
      "http://discord.com/api/webhooks/123/abc"
    ]) {
      const v = validateAlertInput({ discordWebhookUrl: badUrl });
      assert.equal(v.ok, false, `Expected SSRF block for ${badUrl}`);
      assert.equal(v.code, "invalid_webhook_url");
    }

    const discordHits = [];
    const tgHits = [];
    mock = installMockFetch({
      extraHandler: async (u, init) => {
        if (u.startsWith("https://discord.com/api/webhooks/")) {
          discordHits.push(JSON.parse(init.body));
          return new Response(null, { status: 204 });
        }
        if (u.startsWith("https://api.telegram.org/bot")) {
          tgHits.push(JSON.parse(init.body));
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return null;
      }
    });

    const kv = createMockKv();
    const env = {
      SIGNING_SECRET: TEST_SECRET,
      LOOPGUARD_KV: kv,
      LOOPGUARD_TG_BOT_TOKEN: "123456:fake-bot-token",
      PUBLIC_TG_CHANNEL_ID: "@loopguard_alpha"
    };
    const proKey = await signKey(
      { v: 1, t: "pro", exp: Math.floor(Date.now() / 1000) + 86400, iat: Math.floor(Date.now() / 1000) },
      TEST_SECRET
    );

    const saveRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/pro/alerts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${proKey}`
        },
        body: JSON.stringify({
          discordWebhookUrl: "https://discord.com/api/webhooks/123456789012345678/validToken_abc-123",
          telegramChatId: "-1001234567890",
          minLoopApr: 30,
          minUtilization: 90,
          minLiquidityUsd: 100_000,
          alertOnInversion: true,
          alertOnUtilization: true
        })
      }),
      env
    );
    assert.equal(saveRes.status, 200);

    const testRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/pro/alerts/test", {
        method: "POST",
        headers: { authorization: `Bearer ${proKey}` }
      }),
      env
    );
    assert.equal(testRes.status, 200);
    assert.equal(discordHits.length, 1);
    assert.equal(tgHits.length, 1);

    const tick1 = await scheduled({}, env);
    assert.equal(tick1.ok, true);
    assert.equal(tick1.subscribersChecked, 1);
    assert.equal(tick1.alertsSent, 4);
    assert.equal(tick1.publicChannelPosted, true);

    const discordAfterTick1 = discordHits.length;

    const tick2 = await scheduled({}, env);
    assert.equal(tick2.ok, true);
    assert.equal(tick2.alertsSent, 0);
    assert.equal(tick2.alertsDeduped, 4);
    assert.equal(tick2.publicChannelPosted, false);
    assert.equal(discordHits.length, discordAfterTick1);

    const delRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/pro/alerts", {
        method: "DELETE",
        headers: { authorization: `Bearer ${proKey}` }
      }),
      env
    );
    assert.equal(delRes.status, 200);
  });

  it("exposes 3 Streamable HTTP MCP tools and works with stdio bridge", async () => {
    mock = installMockFetch();
    const env = { SIGNING_SECRET: TEST_SECRET };
    const proKey = await signKey(
      { v: 1, t: "pro", exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000) },
      TEST_SECRET
    );

    const callMcp = async (payload, headers = {}) => {
      const res = await worker.fetch(
        new Request("https://yield.monis.dpdns.org/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(payload)
        }),
        env
      );
      assert.equal(res.status, 200);
      return res.json();
    };

    const init = await callMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    assert.equal(init.result.protocolVersion, "2025-03-26");
    assert.equal(init.result.serverInfo.name, "loopguard");

    const list = await callMcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    assert.deepEqual(
      list.result.tools.map((t) => t.name),
      ["get_pendle_pt_yields", "get_lending_utilization_risks", "get_pro_loop_opportunities"]
    );

    const ptRes = await callMcp({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_pendle_pt_yields", arguments: { chain: "ethereum", limit: 5 } }
    });
    assert.equal(ptRes.result.structuredContent.tier, "free");
    assert.ok(ptRes.result.structuredContent.yields.length >= 3);

    const utilRes = await callMcp({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_lending_utilization_risks", arguments: { minUtilization: 88 } }
    });
    assert.ok(utilRes.result.structuredContent.markets.length >= 3);
    assert.ok(utilRes.result.structuredContent.markets.every((m) => m.utilizationPct >= 88));

    const proDenied = await callMcp({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "get_pro_loop_opportunities", arguments: {} }
    });
    assert.equal(proDenied.error.code, -32001);

    const proOk = await callMcp(
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "get_pro_loop_opportunities", arguments: { minLoop3x: 20 } }
      },
      { authorization: `Bearer ${proKey}` }
    );
    assert.equal(proOk.result.structuredContent.tier, "pro");
    assert.ok(proOk.result.structuredContent.yields.every((y) => y.loop3xNetApr >= 20));

    const parsedArgs = parseCliArgs(["--url=https://yield.monis.dpdns.org/mcp", "--pro-key", proKey], {});
    assert.equal(parsedArgs.endpoint, "https://yield.monis.dpdns.org/mcp");
    assert.equal(parsedArgs.proKey, proKey);

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    let outBuf = "";
    stdout.on("data", (chunk) => {
      outBuf += chunk.toString("utf8");
    });

    const bridge = startStdioBridge({
      input: stdin,
      output: stdout,
      endpoint: "https://yield.monis.dpdns.org/mcp",
      fetchImpl: (url, init) => worker.fetch(new Request(url, init), env)
    });

    stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 10, method: "ping" }) + "\n");
    stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "get_pendle_pt_yields", arguments: { limit: 2 } }
      }) + "\n"
    );
    stdin.end();
    await bridge.done;

    const lines = outBuf.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(lines.length, 2);
    assert.equal(lines[0].id, 10);
    assert.equal(lines[1].id, 11);
    assert.equal(lines[1].result.structuredContent.count, 2);
  });

  it("serves x402 v2+v1 discovery, 402 challenge, fail-closed verify/settle, Base & Solana loops settlement, and replay protection", async () => {
    __resetSnapshotCache();
    __resetMemoryStore();
    resetX402FeePayerCache();

    const kv = createMockKv();
    const env = { LOOPGUARD_KV: kv, PUBLIC_BASE_URL: "https://yield.monis.dpdns.org" };
    const liveFeePayer = "LivePayAIFeePayer11111111111111111111111111";
    const buyerBase = "0x2222222222222222222222222222222222222222";
    const baseTx = "0x" + "ab".repeat(32);
    const solSig = "5SolanaX402SettledSig1111111111111111111111111111111";
    const solSig2 = "5SolanaX402CsvSig11111111111111111111111111111111111";

    let supportedCalls = 0;
    let failSupported = false;
    let verifyResponse = { isValid: true };
    let settleResponse = null;
    let throwOn = null;
    const facilitatorCalls = [];

    const makeJsonRes = (obj, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { "content-type": "application/json" }
      });

    mock = installMockFetch({
      extraHandler: async (u, init) => {
        if (!u.startsWith("https://facilitator.payai.network")) return null;
        const path = new URL(u).pathname;
        if (path === "/supported") {
          supportedCalls += 1;
          if (failSupported) return makeJsonRes({ error: "down" }, 503);
          return makeJsonRes({
            kinds: [
              {
                x402Version: 2,
                scheme: "exact",
                network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
                extra: { feePayer: liveFeePayer }
              }
            ]
          });
        }
        facilitatorCalls.push({
          path,
          body: init?.body ? JSON.parse(init.body) : null
        });
        if (throwOn && path === `/${throwOn}`) {
          throw new Error("facilitator network down");
        }
        if (path === "/verify") {
          return makeJsonRes(verifyResponse);
        }
        if (path === "/settle") {
          return makeJsonRes(
            settleResponse ?? { success: true, transaction: baseTx, payer: buyerBase }
          );
        }
        return makeJsonRes({}, 404);
      }
    });

    // 1) Discovery (0 KV writes, public 300s cache, live /supported feePayer)
    const discRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/.well-known/x402"),
      env
    );
    assert.equal(discRes.status, 200);
    assert.equal(discRes.headers.get("access-control-allow-origin"), "*");
    assert.equal(discRes.headers.get("cache-control"), "public, max-age=300");
    assert.match(discRes.headers.get("access-control-allow-headers"), /PAYMENT-SIGNATURE/);
    assert.match(discRes.headers.get("access-control-allow-headers"), /X-PAYMENT/);
    assert.match(discRes.headers.get("access-control-expose-headers"), /PAYMENT-REQUIRED/);
    assert.match(discRes.headers.get("access-control-expose-headers"), /PAYMENT-RESPONSE/);
    assert.match(discRes.headers.get("access-control-expose-headers"), /X-PAYMENT-RESPONSE/);
    assert.equal(kv.store.size, 0, "Discovery must perform 0 KV writes");
    assert.equal(supportedCalls, 1);

    const disc = await discRes.json();
    assert.equal(disc.x402Version, 2);
    assert.equal(disc.feePayer, liveFeePayer);
    assert.deepEqual(disc.resources, ["https://yield.monis.dpdns.org/api/x402/loops"]);
    assert.equal(disc.endpoints.length, 1);
    assert.equal(disc.endpoints[0].price.amountAtomic, "10000");
    assert.equal(disc.endpoints[0].price.amountUsd, "0.01");
    assert.equal(disc.endpoints[0].accepts.length, 2);
    assert.equal(disc.endpoints[0].accepts[0].network, "eip155:8453");
    assert.equal(disc.endpoints[0].accepts[0].amount, "10000");
    assert.equal(disc.endpoints[0].accepts[0].asset, USDC_BASE);
    assert.equal(disc.endpoints[0].accepts[0].payTo, PAY_BASE);
    assert.deepEqual(
      {
        name: disc.endpoints[0].accepts[0].extra.name,
        version: disc.endpoints[0].accepts[0].extra.version
      },
      { name: "USD Coin", version: "2" }
    );
    assert.equal(
      disc.endpoints[0].accepts[1].network,
      "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"
    );
    assert.equal(disc.endpoints[0].accepts[1].amount, "10000");
    assert.equal(disc.endpoints[0].accepts[1].asset, USDC_SOL);
    assert.equal(disc.endpoints[0].accepts[1].payTo, PAY_SOL);
    assert.equal(disc.endpoints[0].accepts[1].extra.feePayer, liveFeePayer);

    // 2) No payment header -> 402 + base64 PAYMENT-REQUIRED (0 KV writes)
    const chalRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops"),
      env
    );
    assert.equal(chalRes.status, 402);
    const chalHeader = chalRes.headers.get("payment-required");
    assert.ok(chalHeader, "402 response must include PAYMENT-REQUIRED header");
    const decodedHeader = JSON.parse(Buffer.from(chalHeader, "base64").toString("utf8"));
    const chalBody = await chalRes.json();
    assert.equal(chalBody.x402Version, 2);
    assert.equal(chalBody.resource.url, "https://yield.monis.dpdns.org/api/x402/loops");
    assert.equal(chalBody.accepts.length, 2);
    assert.equal(chalBody.accepts[0].amount, "10000");
    assert.equal(chalBody.accepts[1].amount, "10000");
    assert.deepEqual(decodedHeader, chalBody);
    assert.equal(kv.store.size, 0, "402 challenge must perform 0 KV writes");
    assert.equal(facilitatorCalls.length, 0);

    // 3) Malformed base64 & unsupported network -> 402
    const badB64Res = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops", {
        headers: { "PAYMENT-SIGNATURE": "%%%not-base64%%%" }
      }),
      env
    );
    assert.equal(badB64Res.status, 402);
    assert.equal((await badB64Res.json()).error, "invalid_payment_payload");

    const badNetHeader = Buffer.from(
      JSON.stringify({ x402Version: 2, network: "eip155:137", payload: {} })
    ).toString("base64");
    const badNetRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops", {
        headers: { "PAYMENT-SIGNATURE": badNetHeader }
      }),
      env
    );
    assert.equal(badNetRes.status, 402);
    assert.equal((await badNetRes.json()).error, "unsupported_network");

    // 4) Fail-closed verify (invalid, then network error) -> 402, 0 KV writes
    const baseSigHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        accepted: { network: "eip155:8453", scheme: "exact" },
        payload: { signature: "0xdeadbeef", payer: buyerBase }
      })
    ).toString("base64");

    verifyResponse = { isValid: false, invalidReason: "invalid_signature" };
    const verifyFailRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(verifyFailRes.status, 402);
    assert.equal((await verifyFailRes.json()).error, "payment_verification_failed");
    assert.equal(kv.store.size, 0, "Failed verify must perform 0 KV writes");

    throwOn = "verify";
    const verifyThrowRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(verifyThrowRes.status, 402);
    assert.equal((await verifyThrowRes.json()).error, "payment_verification_failed");
    throwOn = null;

    // 5) Fail-closed settle (failure, missing tx, network error) -> 402, 0 KV writes
    verifyResponse = { isValid: true };
    settleResponse = { success: false, errorReason: "insufficient_funds" };
    const settleFailRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(settleFailRes.status, 402);
    assert.equal((await settleFailRes.json()).error, "payment_settlement_failed");

    settleResponse = { success: true };
    const missingTxRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(missingTxRes.status, 402);
    assert.equal((await missingTxRes.json()).error, "payment_settlement_failed");
    assert.equal(kv.store.size, 0, "Failed settle must perform 0 KV writes");

    throwOn = "settle";
    const settleThrowRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(settleThrowRes.status, 402);
    assert.equal((await settleThrowRes.json()).error, "payment_settlement_failed");
    throwOn = null;
    settleResponse = null;

    // 6) Valid Base v2 -> 200 + full Pro dataset + PAYMENT-RESPONSE
    facilitatorCalls.length = 0;
    const baseRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops?minLiquidityUsd=0", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(baseRes.status, 200);
    assert.equal(baseRes.headers.get("cache-control"), "no-store");
    assert.equal(facilitatorCalls.length, 2);
    assert.equal(facilitatorCalls[0].path, "/verify");
    assert.equal(facilitatorCalls[1].path, "/settle");
    assert.equal(facilitatorCalls[0].body.x402Version, 2);
    assert.equal(facilitatorCalls[0].body.paymentRequirements.amount, "10000");
    assert.equal(facilitatorCalls[0].body.paymentRequirements.network, "eip155:8453");
    assert.equal(facilitatorCalls[0].body.paymentRequirements.asset, USDC_BASE);
    assert.equal(facilitatorCalls[0].body.paymentRequirements.payTo, PAY_BASE);
    const baseReceiptHdr = baseRes.headers.get("payment-response");
    assert.ok(baseReceiptHdr, "200 response must include PAYMENT-RESPONSE header");
    const baseReceipt = JSON.parse(Buffer.from(baseReceiptHdr, "base64").toString("utf8"));
    assert.equal(baseReceipt.success, true);
    assert.equal(baseReceipt.transaction, baseTx);
    assert.equal(baseReceipt.amount, "10000");
    assert.equal(baseReceipt.asset, USDC_BASE);
    assert.equal(baseReceipt.payTo, PAY_BASE);

    const baseBody = await baseRes.json();
    assert.equal(baseBody.ok, true);
    assert.equal(baseBody.tier, "pro");
    assert.equal(baseBody.access, "x402");
    assert.equal(baseBody.paymentMethod, "x402");
    assert.equal(baseBody.payment.chain, "base");
    assert.equal(baseBody.payment.transaction, baseTx);
    assert.equal(baseBody.payment.amountAtomic, "10000");
    assert.equal(baseBody.payment.amountUsdc, 0.01);
    assert.ok(baseBody.yields.length >= 5);
    assert.ok(baseBody.yields.some((y) => y.name === "tinyPool"));
    assert.ok(
      baseBody.yields.every(
        (y) => typeof y.loop3xNetApr === "number" && typeof y.loop5xNetApr === "number"
      )
    );
    assert.ok(baseBody.utilizationWatch.length >= 3);
    assert.ok(
      baseBody.utilizationWatch.every(
        (m) => typeof m.utilizationPct === "number" && typeof m.riskLevel === "string"
      )
    );
    assert.equal(baseBody.upgrade, undefined);
    assert.equal(kv.store.size, 1);

    // 7) Replay of the same settled Base txHash -> 409 tx_already_used
    const replayRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(replayRes.status, 409);
    const replayBody = await replayRes.json();
    assert.equal(replayBody.error, "tx_already_used");
    assert.equal(replayBody.yields, undefined);
    assert.equal(kv.store.size, 1);

    // 8) Valid Solana v1 (legacy X-PAYMENT) -> 200 + full Pro dataset + receipts
    const solV1Header = Buffer.from(
      JSON.stringify({
        x402Version: 1,
        network: "solana",
        payload: { transaction: "base64-signed-sol-tx" }
      })
    ).toString("base64");
    settleResponse = {
      success: true,
      transaction: solSig,
      payer: "SolPayerWallet1111111111111111111111111111"
    };
    facilitatorCalls.length = 0;
    const solRes = await worker.fetch(
      new Request(
        "https://yield.monis.dpdns.org/api/x402/loops?chain=ethereum&directOnly=true",
        { headers: { "X-PAYMENT": solV1Header } }
      ),
      env
    );
    assert.equal(solRes.status, 200);
    assert.equal(facilitatorCalls[0].body.x402Version, 1);
    assert.equal(facilitatorCalls[0].body.paymentRequirements.maxAmountRequired, "10000");
    assert.equal(facilitatorCalls[0].body.paymentRequirements.network, "solana");
    assert.equal(facilitatorCalls[0].body.paymentRequirements.asset, USDC_SOL);
    assert.equal(facilitatorCalls[0].body.paymentRequirements.payTo, PAY_SOL);
    assert.equal(
      facilitatorCalls[0].body.paymentRequirements.extra.feePayer,
      liveFeePayer
    );
    assert.ok(solRes.headers.get("payment-response"));
    assert.ok(solRes.headers.get("x-payment-response"));
    const solBody = await solRes.json();
    assert.equal(solBody.payment.chain, "solana");
    assert.equal(solBody.payment.version, 1);
    assert.equal(solBody.payment.transaction, solSig);
    assert.equal(solBody.payment.amountAtomic, "10000");
    assert.ok(
      solBody.yields.every(
        (y) => y.chain === "ethereum" && y.borrowSource === "morpho_pt_direct"
      )
    );
    assert.equal(kv.store.size, 2);

    // 9) CSV export with PAYMENT-RESPONSE header
    settleResponse = { success: true, transaction: solSig2 };
    const csvRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/x402/loops?format=csv", {
        headers: { "X-PAYMENT": solV1Header }
      }),
      env
    );
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get("content-type"), /text\/csv/);
    assert.ok(csvRes.headers.get("payment-response"));
    assert.ok(csvRes.headers.get("x-payment-response"));
    assert.match(await csvRes.text(), /^chain,pool,expiry_date/);

    // 10) Discovery falls back to the static PayAI feePayer when /supported fails
    resetX402FeePayerCache();
    failSupported = true;
    const fallbackDisc = await (
      await worker.fetch(new Request("https://yield.monis.dpdns.org/.well-known/x402"), env)
    ).json();
    assert.equal(fallbackDisc.feePayer, "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww");

    // 11) Landing page mentions x402 agent billing
    const landingHtml = await (
      await worker.fetch(new Request("https://yield.monis.dpdns.org/"), env)
    ).text();
    assert.match(landingHtml, /Automated Agent Billing \(x402\)/);
    assert.match(landingHtml, /\/\.well-known\/x402/);
    assert.match(landingHtml, /\/api\/x402\/loops/);
    assert.match(landingHtml, /\$0\.01 USDC/);
  });

  it("passes bundle budget, zero-dependency, and manifest checks", () => {
    const distPath = new URL("../dist/worker.mjs", import.meta.url);
    const manifestPath = new URL("../dist/manifest.json", import.meta.url);
    const stats = statSync(distPath);
    assert.ok(stats.size < 450 * 1024, `dist/worker.mjs exceeded 450 KB: ${stats.size}`);
    const code = readFileSync(distPath, "utf8");
    assert.equal(/^\s*import\s/m.test(code), false);
    assert.equal(/\brequire\s*\(/.test(code), false);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.exportsFetch, true);
    assert.equal(manifest.exportsScheduled, true);
    assert.equal(manifest.zeroRuntimeDependencies, true);
  });

  it("serves programmatic SEO /pendle-morpho-loops, clean CSP, robots.txt, sitemap.xml, and / canonical+JSON-LD", async () => {
    assert.equal(
      escHtml(`<script>alert("x" & 'y')</script>`),
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;"
    );

    // Root page CSP, canonical, inline SVG favicon, and SoftwareApplication JSON-LD
    const rootRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/"), {});
    assert.equal(rootRes.status, 200);
    const rootCsp = rootRes.headers.get("content-security-policy") || "";
    assert.match(rootCsp, /script-src[^;]*https:\/\/static\.cloudflareinsights\.com/);
    assert.match(rootCsp, /connect-src[^;]*https:\/\/cloudflareinsights\.com/);
    const rootHtml = await rootRes.text();
    assert.ok(rootHtml.includes('<link rel="canonical" href="https://yield.monis.dpdns.org/">'));
    assert.ok(rootHtml.includes('"@type": "SoftwareApplication"'));
    assert.ok(rootHtml.includes('href="data:image/svg+xml,'));

    // /favicon.ico returns 200 SVG (zero 404s)
    const favIcoRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/favicon.ico"), {});
    assert.equal(favIcoRes.status, 200);
    assert.match(favIcoRes.headers.get("content-type") || "", /image\/svg\+xml/);

    // /robots.txt
    const robotsRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/robots.txt"), {});
    assert.equal(robotsRes.status, 200);
    const robotsTxt = await robotsRes.text();
    assert.ok(robotsTxt.includes("User-agent: *"));
    assert.ok(robotsTxt.includes("Sitemap: https://yield.monis.dpdns.org/sitemap.xml"));

    // /sitemap.xml
    const sitemapRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/sitemap.xml"), {});
    assert.equal(sitemapRes.status, 200);
    assert.match(sitemapRes.headers.get("content-type") || "", /application\/xml/);
    const sitemapXml = await sitemapRes.text();
    assert.ok(sitemapXml.includes('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(sitemapXml.includes("<loc>https://yield.monis.dpdns.org/</loc>"));
    assert.ok(sitemapXml.includes("<loc>https://yield.monis.dpdns.org/pendle-morpho-loops</loc>"));
    assert.ok(sitemapXml.includes("<loc>https://yield.monis.dpdns.org/llms.txt</loc>"));

    // /pendle-morpho-loops with mocked live Pendle + Morpho snapshot
    mock = installMockFetch();
    const seoRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/pendle-morpho-loops"),
      { SIGNING_SECRET: TEST_SECRET }
    );
    assert.equal(seoRes.status, 200);
    assert.match(seoRes.headers.get("content-type") || "", /text\/html/);
    const seoCsp = seoRes.headers.get("content-security-policy") || "";
    assert.match(seoCsp, /script-src[^;]*https:\/\/static\.cloudflareinsights\.com/);
    assert.match(seoCsp, /connect-src[^;]*https:\/\/cloudflareinsights\.com/);
    const seoHtml = await seoRes.text();
    assert.ok(seoHtml.includes("<title>Pendle v2 PT"));
    assert.ok(seoHtml.includes('<meta name="description"'));
    assert.ok(seoHtml.includes('<link rel="canonical" href="https://yield.monis.dpdns.org/pendle-morpho-loops">'));
    assert.ok(seoHtml.includes('property="og:title"'));
    assert.ok(seoHtml.includes('"@type":"WebApplication"'));
    assert.ok(seoHtml.includes("Swap/Bridge Collateral via AgentRoute"));
    assert.ok(seoHtml.includes("https://route.monis.dpdns.org/?src=loopguard-seo"));
    assert.ok(seoHtml.includes("https://adityawirawan002.github.io/cross-chain-swap-widget/"));
    assert.ok(seoHtml.includes("npx @moni73/swap-widget"));
    assert.ok(seoHtml.includes("Morpho Blue Utilization Watch"));
  });
});

describe("LoopGuard LIVE read-only smoke test (Pendle v2 + Morpho Blue)", () => {
  it("fetches live Ethereum/Base/Arbitrum Pendle PT yields & Morpho Blue utilization risks", async () => {
    __resetSnapshotCache();
    const snapshot = await loadSnapshot({});
    assert.ok(snapshot.chainsLive.includes("ethereum"), "Expected live Ethereum Pendle markets");
    assert.ok(snapshot.chainsLive.includes("base"), "Expected live Base Pendle markets");
    assert.ok(snapshot.chainsLive.includes("arbitrum"), "Expected live Arbitrum Pendle markets");
    assert.ok(snapshot.stats.pendleMarketsTotal >= 30, `Expected >=30 Pendle markets, got ${snapshot.stats.pendleMarketsTotal}`);
    assert.ok(snapshot.stats.morphoMarketsTracked >= 50, `Expected >=50 Morpho markets, got ${snapshot.stats.morphoMarketsTracked}`);
    assert.ok(snapshot.stats.liquidPendleMarkets >= 10, "Expected >=10 liquid Pendle markets");
    assert.ok(snapshot.utilizationRisks.length >= 5, "Expected >=5 live Morpho markets >=80% utilization");

    const top5Yields = filterYields(snapshot.yields, { minLiquidityUsd: 100_000 }).slice(0, 5);
    assert.equal(top5Yields.length, 5);
    for (const y of top5Yields) {
      assert.ok(Number.isFinite(y.impliedApy));
      assert.ok(Number.isFinite(y.loop3xNetApr));
      assert.ok(Number.isFinite(y.loop5xNetApr));
      assert.ok(y.yieldScore >= 0 && y.yieldScore <= 100);
    }

    const top5Risks = snapshot.utilizationRisks.slice(0, 5);
    console.log(
      "\n[LIVE SMOKE] Pendle markets:",
      snapshot.stats.pendleMarketsTotal,
      "| Morpho markets:",
      snapshot.stats.morphoMarketsTracked,
      "| Direct PT matches:",
      snapshot.stats.directMorphoPtMatches
    );
    console.log(
      "[LIVE TOP 5 PT LOOPS]:\n" +
        top5Yields
          .map(
            (y, i) =>
              `  ${i + 1}. ${y.name} (${y.chainLabel}) | PT Fixed=${y.impliedApy.toFixed(2)}% | Borrow=${y.borrowApy.toFixed(2)}% (${y.borrowSource === "morpho_pt_direct" ? "Direct Morpho" : "Chain Bench"}) | 3x=${y.loop3xNetApr.toFixed(2)}% | 5x=${y.loop5xNetApr.toFixed(2)}% | Liq=$${Math.round(y.liquidityUsd).toLocaleString()} | ${Math.round(y.daysToMaturity)}d | ${y.riskLevel} (${y.yieldScore})`
          )
          .join("\n")
    );
    console.log(
      "[LIVE TOP 5 UTILIZATION RISKS]:\n" +
        top5Risks
          .map(
            (m, i) =>
              `  ${i + 1}. ${m.pair} (${m.chainLabel}) | Util=${m.utilizationPct.toFixed(1)}% | Borrow=${m.borrowApy.toFixed(2)}% | Supply=$${Math.round(m.supplyUsd).toLocaleString()} | Liq=$${Math.round(m.liquidityUsd).toLocaleString()} | ${m.riskLevel}`
          )
          .join("\n")
    );
  });

  it("GET and HEAD /a94e7c3f8b214d609e5f1a3c7d82b4e6.txt serve IndexNow key", async () => {
    const getRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/a94e7c3f8b214d609e5f1a3c7d82b4e6.txt"), {});
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(await getRes.text(), "a94e7c3f8b214d609e5f1a3c7d82b4e6");

    const headRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/a94e7c3f8b214d609e5f1a3c7d82b4e6.txt", { method: "HEAD" }), {});
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal((await headRes.text()).length, 0);
  });

  it("Programmatic SEO /strategies/<slug> 10 strategies, sitemap (>=13 URLs), 404 noindex & XSS escaping", async () => {
    const expectedSlugs = [
      "usde-pendle-morpho",
      "susde-morpho-ethereum",
      "wsteth-aave-base",
      "cbeth-morpho-base",
      "weeth-aave-arbitrum",
      "cbbtc-aave-base",
      "usdc-morpho-base",
      "jitosol-kamino-solana",
      "msol-marginfi-solana",
      "sol-drift-loop"
    ];
    const solanaSlugs = new Set(["jitosol-kamino-solana", "msol-marginfi-solana", "sol-drift-loop"]);

    const smRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/sitemap.xml"), {});
    assert.equal(smRes.status, 200);
    const smXml = await smRes.text();
    const locs = [...smXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    assert.ok(locs.length >= 13, `Expected >=13 sitemap URLs, got ${locs.length}`);
    for (const slug of expectedSlugs) {
      assert.ok(
        locs.includes(`https://yield.monis.dpdns.org/strategies/${slug}`),
        `Missing /strategies/${slug} in sitemap.xml`
      );
    }

    const mock = installMockFetch();
    try {
      for (const slug of expectedSlugs) {
        const res = await worker.fetch(
          new Request(`https://yield.monis.dpdns.org/strategies/${slug}`),
          { SIGNING_SECRET: TEST_SECRET }
        );
        assert.equal(res.status, 200, `Expected 200 for /strategies/${slug}`);
        assert.match(res.headers.get("content-type") || "", /text\/html/);
        const csp = res.headers.get("content-security-policy") || "";
        assert.match(csp, /script-src[^;]*https:\/\/static\.cloudflareinsights\.com/);
        const html = await res.text();
        assert.ok(html.includes(`<link rel="canonical" href="https://yield.monis.dpdns.org/strategies/${slug}">`));
        assert.ok(html.includes('"@type":"WebPage"'), `${slug} missing WebPage JSON-LD`);
        assert.ok(html.includes('"@type":"FAQPage"'), `${slug} missing FAQPage JSON-LD`);
        assert.ok(html.includes('href="data:image/svg+xml,'), `${slug} missing inline SVG favicon`);
        assert.ok(html.includes("Liquidation Buffer"), `${slug} missing liquidation buffer breakdown`);
        assert.ok(html.includes("Breakeven Borrow"), `${slug} missing breakeven borrow formula`);
        const expectedBridge = solanaSlugs.has(slug)
          ? "https://route.monis.dpdns.org/bridge/base-to-solana"
          : "https://route.monis.dpdns.org/bridge/ethereum-to-base";
        assert.ok(html.includes(expectedBridge), `${slug} missing expected AgentRoute bridge URL ${expectedBridge}`);
        assert.ok(html.includes("https://swap.monis.dpdns.org/"), `${slug} missing MoniSwap CTA`);
        assert.ok(html.includes("https://funding.monis.dpdns.org/"), `${slug} missing Funding Carry CTA`);
        assert.ok(html.includes('href="/pendle-morpho-loops"'), `${slug} missing hub link`);
        for (const other of expectedSlugs) {
          assert.ok(html.includes(`href="/strategies/${other}"`), `${slug} missing cross-link to /strategies/${other}`);
        }
      }

      const headRes = await worker.fetch(
        new Request("https://yield.monis.dpdns.org/strategies/usde-pendle-morpho", { method: "HEAD" }),
        { SIGNING_SECRET: TEST_SECRET }
      );
      assert.equal(headRes.status, 200);
      assert.equal((await headRes.text()).length, 0);
    } finally {
      mock.restore();
    }

    const xssSlug = encodeURIComponent(`<img src=x onerror=alert(1)>`);
    const badRes = await worker.fetch(new Request(`https://yield.monis.dpdns.org/strategies/${xssSlug}`), {});
    assert.equal(badRes.status, 404);
    assert.match(badRes.headers.get("content-type") || "", /text\/html/);
    const badHtml = await badRes.text();
    assert.ok(badHtml.includes('<meta name="robots" content="noindex, nofollow">'));
    assert.ok(!badHtml.includes("<img src=x onerror=alert(1)>"), "Raw XSS tag leaked into 404 HTML");
    assert.ok(badHtml.includes("&lt;img src=x onerror=alert(1)&gt;"));
  });

  it("serves GET/HEAD /og/default.svg & /og/strategies/<slug>.svg with strict CSP, XSS escaping, and full OG/Twitter meta wiring", async () => {
    const env = { PUBLIC_BASE_URL: "https://yield.monis.dpdns.org" };

    const defRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/og/default.svg"), env);
    assert.equal(defRes.status, 200);
    assert.equal(defRes.headers.get("content-type"), "image/svg+xml; charset=utf-8");
    assert.equal(defRes.headers.get("cache-control"), "public, max-age=300");
    assert.equal(defRes.headers.get("content-security-policy"), "default-src 'none'");
    const defSvg = await defRes.text();
    assert.ok(defSvg.includes('width="1200" height="630" viewBox="0 0 1200 630"'));
    assert.ok(defSvg.includes("LoopGuard"));

    const defHead = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/og/default.svg", { method: "HEAD" }),
      env
    );
    assert.equal(defHead.status, 200);
    assert.equal(defHead.headers.get("content-type"), "image/svg+xml; charset=utf-8");
    assert.equal(defHead.headers.get("content-security-policy"), "default-src 'none'");
    assert.equal((await defHead.text()).length, 0);

    const defPost = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/og/default.svg", { method: "POST" }),
      env
    );
    assert.equal(defPost.status, 405);

    const slugs = [
      "usde-pendle-morpho",
      "susde-morpho-ethereum",
      "wsteth-aave-base",
      "cbeth-morpho-base",
      "weeth-aave-arbitrum",
      "cbbtc-aave-base",
      "usdc-morpho-base",
      "jitosol-kamino-solana",
      "msol-marginfi-solana",
      "sol-drift-loop"
    ];
    assert.equal(slugs.length, 10);
    for (const slug of slugs) {
      const res = await worker.fetch(new Request(`https://yield.monis.dpdns.org/og/strategies/${slug}.svg`), env);
      assert.equal(res.status, 200, `${slug} OG status`);
      assert.equal(res.headers.get("content-type"), "image/svg+xml; charset=utf-8");
      assert.equal(res.headers.get("cache-control"), "public, max-age=300");
      assert.equal(res.headers.get("content-security-policy"), "default-src 'none'");
      const svg = await res.text();
      assert.ok(svg.includes('width="1200" height="630" viewBox="0 0 1200 630"'));
      assert.ok(svg.includes(`yield.monis.dpdns.org/strategies/${slug}`));
    }

    const stratHead = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/og/strategies/usde-pendle-morpho.svg", { method: "HEAD" }),
      env
    );
    assert.equal(stratHead.status, 200);
    assert.equal(stratHead.headers.get("content-type"), "image/svg+xml; charset=utf-8");
    assert.equal((await stratHead.text()).length, 0);

    // Strict XSS escaping on arbitrary slug
    const xss = encodeURIComponent(`<img src=x onerror=alert(1)>`);
    const xssRes = await worker.fetch(new Request(`https://yield.monis.dpdns.org/og/strategies/${xss}.svg`), env);
    assert.equal(xssRes.status, 200);
    assert.equal(xssRes.headers.get("content-security-policy"), "default-src 'none'");
    const xssSvg = await xssRes.text();
    assert.ok(!xssSvg.includes("<img src=x"), "Raw XSS tag leaked into strategy OG SVG");
    assert.ok(xssSvg.includes("&lt;img src=x onerror=alert(1)&gt;"));

    // Meta tag wiring on /, /pendle-morpho-loops, and all 10 /strategies/<slug>
    const mock = installMockFetch();
    try {
      const homeHtml = await (await worker.fetch(new Request("https://yield.monis.dpdns.org/"), env)).text();
      assert.ok(homeHtml.includes('<meta property="og:image" content="https://yield.monis.dpdns.org/og/default.svg">'));
      assert.ok(homeHtml.includes('<meta property="og:image:width" content="1200">'));
      assert.ok(homeHtml.includes('<meta property="og:image:height" content="630">'));
      assert.ok(homeHtml.includes('<meta name="twitter:card" content="summary_large_image">'));
      assert.ok(homeHtml.includes('<meta name="twitter:image" content="https://yield.monis.dpdns.org/og/default.svg">'));

      const hubHtml = await (
        await worker.fetch(new Request("https://yield.monis.dpdns.org/pendle-morpho-loops"), env)
      ).text();
      assert.ok(hubHtml.includes('<meta property="og:image" content="https://yield.monis.dpdns.org/og/default.svg">'));
      assert.ok(hubHtml.includes('<meta property="og:image:width" content="1200">'));
      assert.ok(hubHtml.includes('<meta property="og:image:height" content="630">'));
      assert.ok(hubHtml.includes('<meta name="twitter:card" content="summary_large_image">'));
      assert.ok(hubHtml.includes('<meta name="twitter:image" content="https://yield.monis.dpdns.org/og/default.svg">'));

      for (const slug of slugs) {
        const pageHtml = await (
          await worker.fetch(new Request(`https://yield.monis.dpdns.org/strategies/${slug}`), env)
        ).text();
        const expectedImg = `https://yield.monis.dpdns.org/og/strategies/${slug}.svg`;
        assert.ok(pageHtml.includes(`<meta property="og:image" content="${expectedImg}">`), `${slug} missing og:image`);
        assert.ok(pageHtml.includes('<meta property="og:image:width" content="1200">'), `${slug} missing og:image:width`);
        assert.ok(pageHtml.includes('<meta property="og:image:height" content="630">'), `${slug} missing og:image:height`);
        assert.ok(pageHtml.includes('<meta name="twitter:card" content="summary_large_image">'), `${slug} missing twitter:card`);
        assert.ok(pageHtml.includes(`<meta name="twitter:image" content="${expectedImg}">`), `${slug} missing twitter:image`);
      }
    } finally {
      mock.restore();
    }
  });
});

describe("Root JSON-RPC MCP capture and HEAD /mcp", () => {
  it("routes POST / JSON-RPC initialize + tools/list to MCP, returns 200 on GET/HEAD /mcp, /health, and /.well-known/glama.json, while non-JSON POST / and PUT /mcp stay 405", async () => {
    const env = { SIGNING_SECRET: TEST_SECRET };
    const initRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      }),
      env
    );
    assert.equal(initRes.status, 200);
    const initBody = await initRes.json();
    assert.equal(initBody.jsonrpc, "2.0");
    assert.equal(initBody.id, 1);
    assert.ok(initBody.result?.protocolVersion);

    const listRes = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })
      }),
      env
    );
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.ok(Array.isArray(listBody.result?.tools) && listBody.result.tools.length > 0);

    const nonJsonPost = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "a=1"
      }),
      env
    );
    assert.equal(nonJsonPost.status, 405);

    const headMcp = await worker.fetch(new Request("https://yield.monis.dpdns.org/mcp", { method: "HEAD" }), env);
    assert.equal(headMcp.status, 200);
    assert.equal(headMcp.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(headMcp.headers.get("access-control-allow-origin"), "*");
    assert.equal(await headMcp.text(), "");

    const getMcp = await worker.fetch(new Request("https://yield.monis.dpdns.org/mcp", { method: "GET" }), env);
    assert.equal(getMcp.status, 200);
    assert.equal(getMcp.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(getMcp.headers.get("access-control-allow-origin"), "*");
    const mcpMeta = await getMcp.json();
    assert.equal(mcpMeta.ok, true);
    assert.equal(mcpMeta.protocol, "mcp-jsonrpc-2.0");
    assert.equal(mcpMeta.endpoint, "https://yield.monis.dpdns.org/mcp");
    assert.equal(mcpMeta.method, "POST");
    assert.equal(mcpMeta.serverInfo?.name, "loopguard");
    assert.equal(mcpMeta.toolsCount, 3);
    assert.equal(mcpMeta.tools?.length, 3);

    const putMcp = await worker.fetch(new Request("https://yield.monis.dpdns.org/mcp", { method: "PUT" }), env);
    assert.equal(putMcp.status, 405);

    const getHealth = await worker.fetch(new Request("https://yield.monis.dpdns.org/health"), env);
    assert.equal(getHealth.status, 200);
    assert.equal(getHealth.headers.get("access-control-allow-origin"), "*");
    const healthBody = await getHealth.json();
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.service, "loopguard");

    const headHealth = await worker.fetch(new Request("https://yield.monis.dpdns.org/health", { method: "HEAD" }), env);
    assert.equal(headHealth.status, 200);
    assert.equal(headHealth.headers.get("access-control-allow-origin"), "*");
    assert.equal(await headHealth.text(), "");

    const getGlama = await worker.fetch(new Request("https://yield.monis.dpdns.org/.well-known/glama.json"), env);
    assert.equal(getGlama.status, 200);
    assert.equal(getGlama.headers.get("access-control-allow-origin"), "*");
    const glamaBody = await getGlama.json();
    assert.deepEqual(glamaBody.maintainers, ["adityawirawan002"]);

    const headGlama = await worker.fetch(new Request("https://yield.monis.dpdns.org/.well-known/glama.json", { method: "HEAD" }), env);
    assert.equal(headGlama.status, 200);
    assert.equal(headGlama.headers.get("access-control-allow-origin"), "*");
    assert.equal(await headGlama.text(), "");
  });
});

describe("Live RSS 2.0 (/feed.xml) and JSON Feed 1.1 (/feed.json)", () => {
  it("serves RSS 2.0 & JSON Feed 1.1 with strict XML escaping, <=25 items, AgentRoute mention, graceful fallback, and HTML <link rel=alternate>", async () => {
    assert.equal(
      escapeXml(`PT & Morpho <kink> "95%" 'danger'\u0007`),
      "PT &amp; Morpho &lt;kink&gt; &quot;95%&quot; &apos;danger&apos;"
    );

    const syntheticYields = Array.from({ length: 24 }, (_, i) => ({
      id: `eth:0xpt${i}`,
      name: i === 0 ? `PT-USDe <fixed> & "top" 'yield'` : `PT-Asset-${i}`,
      chain: "ethereum",
      chainLabel: "Ethereum",
      impliedApy: 18.5 - i * 0.2,
      borrowApy: 6.2,
      borrowAsset: "USDC",
      morphoPair: "PT-USDe/USDC",
      loopSpread1x: 12.3,
      loop3xNetApr: 43.1,
      loop5xNetApr: 67.7,
      liquidityUsd: 1_500_000,
      daysToMaturity: 90,
      riskLevel: "SAFE"
    }));
    const syntheticUtils = Array.from({ length: 10 }, (_, i) => ({
      id: `eth:0xmorpho${i}`,
      marketId: `0xmorpho${i}`,
      chain: "ethereum",
      chainLabel: "Ethereum",
      pair: i === 0 ? "PT-sUSDe/USDC" : `Asset${i}/USDC`,
      collateralSymbol: i === 0 ? "PT-sUSDe" : `Asset${i}`,
      loanSymbol: "USDC",
      utilizationPct: 95.4 - i * 0.5,
      borrowApy: 24.5,
      lltvPct: 91.5,
      supplyUsd: 5_000_000,
      liquidityUsd: 220_000,
      riskLevel: "DANGER"
    }));
    const syntheticSnapshot = {
      fetchedAt: "2026-12-25T20:00:00.000Z",
      yields: syntheticYields,
      utilizationRisks: syntheticUtils
    };

    const xml = renderLoopGuardRssXml(syntheticSnapshot, "https://yield.monis.dpdns.org");
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(xml.includes('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">'));
    assert.ok(
      xml.includes('<atom:link href="https://yield.monis.dpdns.org/feed.xml" rel="self" type="application/rss+xml"/>')
    );
    assert.equal((xml.match(/<item>/g) || []).length, 25, "RSS feed must cap at 25 items");
    assert.ok(xml.includes("PT-USDe &lt;fixed&gt; &amp; &quot;top&quot; &apos;yield&apos;"));
    assert.ok(!xml.includes("<fixed>"), "Raw XML tag leaked into LoopGuard RSS");
    assert.ok(xml.includes("MORPHO UTIL DANGER"), "Feed must include Morpho Blue utilization alerts");
    assert.ok(xml.includes("https://yield.monis.dpdns.org/strategies/usde-pendle-morpho"));
    assert.ok(xml.includes("https://yield.monis.dpdns.org/pendle-morpho-loops"));
    assert.ok(xml.includes("https://route.monis.dpdns.org/"));

    const feedJson = renderLoopGuardJsonFeed(syntheticSnapshot, "https://yield.monis.dpdns.org");
    assert.equal(feedJson.version, "https://jsonfeed.org/version/1.1");
    assert.equal(feedJson.feed_url, "https://yield.monis.dpdns.org/feed.json");
    assert.equal(feedJson.home_page_url, "https://yield.monis.dpdns.org/");
    assert.equal(feedJson.items.length, 25);
    assert.ok(feedJson.items.some((it) => it.tags.includes("yield-loop")));
    assert.ok(feedJson.items.some((it) => it.tags.includes("utilization-alert")));
    assert.ok(feedJson.items[0].content_text.includes("https://route.monis.dpdns.org/"));

    // HTTP GET, HEAD, 405, and graceful upstream outage fallback (never 500)
    const env = { SIGNING_SECRET: TEST_SECRET };
    const origFetch = globalThis.fetch;
    __resetSnapshotCache();
    globalThis.fetch = async () => {
      throw new Error("Simulated Pendle/Morpho upstream outage");
    };
    try {
      const rssRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/feed.xml"), env);
      assert.equal(rssRes.status, 200);
      assert.equal(rssRes.headers.get("content-type"), "application/rss+xml; charset=utf-8");
      assert.equal(rssRes.headers.get("access-control-allow-origin"), "*");
      assert.equal(rssRes.headers.get("cache-control"), "public, max-age=120, s-maxage=120");
      const rssBody = await rssRes.text();
      assert.equal((rssBody.match(/<item>/g) || []).length, 1, "Fallback RSS must include 1 item");
      assert.ok(rssBody.includes("https://yield.monis.dpdns.org/pendle-morpho-loops"));
      assert.ok(rssBody.includes("https://route.monis.dpdns.org/"));

      const headRss = await worker.fetch(new Request("https://yield.monis.dpdns.org/feed.xml", { method: "HEAD" }), env);
      assert.equal(headRss.status, 200);
      assert.equal(headRss.headers.get("content-type"), "application/rss+xml; charset=utf-8");
      assert.equal(headRss.headers.get("access-control-allow-origin"), "*");
      assert.equal(headRss.headers.get("cache-control"), "public, max-age=120, s-maxage=120");
      assert.equal(await headRss.text(), "");

      const jsonRes = await worker.fetch(new Request("https://yield.monis.dpdns.org/feed.json"), env);
      assert.equal(jsonRes.status, 200);
      assert.equal(jsonRes.headers.get("content-type"), "application/feed+json; charset=utf-8");
      assert.equal(jsonRes.headers.get("access-control-allow-origin"), "*");
      assert.equal(jsonRes.headers.get("cache-control"), "public, max-age=120, s-maxage=120");
      const jsonBody = await jsonRes.json();
      assert.equal(jsonBody.version, "https://jsonfeed.org/version/1.1");
      assert.equal(jsonBody.items.length, 1);
      assert.ok(jsonBody.items[0].content_text.includes("https://route.monis.dpdns.org/"));

      const headJson = await worker.fetch(new Request("https://yield.monis.dpdns.org/feed.json", { method: "HEAD" }), env);
      assert.equal(headJson.status, 200);
      assert.equal(headJson.headers.get("content-type"), "application/feed+json; charset=utf-8");
      assert.equal(headJson.headers.get("access-control-allow-origin"), "*");
      assert.equal(headJson.headers.get("cache-control"), "public, max-age=120, s-maxage=120");
      assert.equal(await headJson.text(), "");

      const postRss = await worker.fetch(new Request("https://yield.monis.dpdns.org/feed.xml", { method: "POST" }), env);
      assert.equal(postRss.status, 405);
      const postJson = await worker.fetch(new Request("https://yield.monis.dpdns.org/feed.json", { method: "POST" }), env);
      assert.equal(postJson.status, 405);

      for (const route of ["/", "/pendle-morpho-loops", "/strategies/usde-pendle-morpho", "/strategies/susde-morpho-ethereum"]) {
        const html = await (await worker.fetch(new Request(`https://yield.monis.dpdns.org${route}`), env)).text();
        assert.ok(
          html.includes('rel="alternate" type="application/rss+xml"') &&
            html.includes('href="https://yield.monis.dpdns.org/feed.xml"'),
          `${route} missing RSS alternate link`
        );
        assert.ok(
          html.includes('rel="alternate" type="application/feed+json"') &&
            html.includes('href="https://yield.monis.dpdns.org/feed.json"'),
          `${route} missing JSON Feed alternate link`
        );
      }
    } finally {
      globalThis.fetch = origFetch;
      __resetSnapshotCache();
    }
  });

  it("Wave 43B: adds simulatorUrl and bridgeUrl to get_pendle_pt_yields and get_lending_utilization_risks MCP tools", async () => {
    const mockFetch = installMockFetch();
    __resetSnapshotCache();
    const env = { SIGNING_SECRET: TEST_SECRET, LOOPGUARD_KV: createMockKv() };
    try {
      const callMcp = async (id, name, args) => {
        const res = await worker.fetch(
          new Request("https://yield.monis.dpdns.org/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
          }),
          env
        );
        assert.equal(res.status, 200);
        return (await res.json()).result.structuredContent;
      };

      const pt = await callMcp(431, "get_pendle_pt_yields", { chain: "ethereum", limit: 5 });
      assert.equal(pt.tier, "free");
      assert.equal(pt.simulatorUrl, "https://yield.monis.dpdns.org/");
      assert.equal(pt.bridgeUrl, "https://route.monis.dpdns.org/");

      const util = await callMcp(432, "get_lending_utilization_risks", { minUtilization: 88 });
      assert.equal(util.tier, "free");
      assert.equal(util.simulatorUrl, "https://yield.monis.dpdns.org/");
      assert.equal(util.bridgeUrl, "https://route.monis.dpdns.org/");
    } finally {
      mockFetch.restore();
      __resetSnapshotCache();
    }
  });
});
