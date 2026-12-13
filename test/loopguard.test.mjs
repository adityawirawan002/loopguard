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
  verifyBasePayment,
  verifySolanaPayment,
  validateAlertInput,
  collectMatchingAlerts,
  formatDiscordEmbed,
  formatTelegramHtml,
  scheduled,
  __resetSnapshotCache,
  __resetMemoryStore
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

  it("verifies Base & Solana USDC /api/activate and enforces KV idempotent replay protection", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const baseTx = "0x" + "a".repeat(64);
    const solSig = "5" + "B".repeat(87);
    const paddedPayTo = "0x" + "0".repeat(24) + PAY_BASE.slice(2).toLowerCase();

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
                      topics: [TRANSFER_TOPIC, "0x" + "0".repeat(64), paddedPayTo],
                      data: "0x" + (25_000_000n).toString(16).padStart(64, "0")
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
                result: { timestamp: "0x" + (nowSec - 60).toString(16) }
              }),
              { status: 200 }
            );
          }
        }
        if (u.includes("solana")) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                slot: 300000000,
                blockTime: nowSec - 45,
                meta: {
                  err: null,
                  preTokenBalances: [{ mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: "1000000" } }],
                  postTokenBalances: [{ mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: "10000000" } }]
                }
              }
            }),
            { status: 200 }
          );
        }
        return null;
      }
    });

    const kv = createMockKv();
    const env = { SIGNING_SECRET: TEST_SECRET, LOOPGUARD_KV: kv };

    const r1 = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", txHash: baseTx })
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

    const r2 = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", txHash: baseTx })
      }),
      env
    );
    const b2 = await r2.json();
    assert.equal(r2.status, 200);
    assert.equal(b2.replayed, true);
    assert.equal(b2.apiKey, b1.apiKey);

    await kv.put(
      `tx:base:${baseTx}`,
      JSON.stringify({ apiKey: b1.apiKey, exp: nowSec - 10, tier: "pro" })
    );
    const rExpired = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", txHash: baseTx })
      }),
      env
    );
    assert.equal(rExpired.status, 409);

    const rSol = await worker.fetch(
      new Request("https://yield.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "solana", txHash: solSig })
      }),
      env
    );
    assert.equal(rSol.status, 200);
    const bSol = await rSol.json();
    assert.equal(bSol.tier, "pass");
    assert.equal(bSol.expiresInDays, 7);
    assert.equal(bSol.amountUsdc, 9);
    const verified = await verifyKey(bSol.apiKey, TEST_SECRET);
    assert.equal(verified.ok, true);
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
});
