/**
 * LoopGuard — Pendle PT Fixed-Yield & Multi-Chain DeFi Lending Loop / Risk Radar
 * Zero-runtime-dependency Cloudflare Worker.
 *
 * Data: 100% public, read-only Pendle v2 API (Ethereum, Base, Arbitrum) +
 * Morpho Blue GraphQL API (live borrow APY, LLTV, and utilization rates).
 * Billing: self-verifying on-chain USDC passes (Base + Solana) — $9/7d, $25/30d.
 * Auth: stateless HMAC-SHA256 bearer keys (`loop_...`).
 *
 * This file is inlined by scripts/build.mjs. The only build marker is the
 * PAGE_HTML assignment below.
 */

const VERSION = "1.0.0";
const SERVICE = "loopguard";
const BASE_URL = "https://yield.monis.dpdns.org";
const USER_AGENT = `LoopGuard/1.0 (+${BASE_URL})`;
const KEY_PREFIX = "loop_";

export const CHAINS = {
  ethereum: {
    id: "ethereum",
    chainId: 1,
    label: "Ethereum",
    shortLabel: "ETH",
    pendleUrl: "https://api-v2.pendle.finance/core/v1/1/markets/active",
    appUrl: "https://app.pendle.finance/trade/markets"
  },
  base: {
    id: "base",
    chainId: 8453,
    label: "Base",
    shortLabel: "BASE",
    pendleUrl: "https://api-v2.pendle.finance/core/v1/8453/markets/active",
    appUrl: "https://app.pendle.finance/trade/markets"
  },
  arbitrum: {
    id: "arbitrum",
    chainId: 42161,
    label: "Arbitrum",
    shortLabel: "ARB",
    pendleUrl: "https://api-v2.pendle.finance/core/v1/42161/markets/active",
    appUrl: "https://app.pendle.finance/trade/markets"
  }
};

const CHAIN_BY_ID = new Map(Object.values(CHAINS).map((c) => [c.chainId, c]));

const MORPHO_GRAPHQL_URL = "https://blue-api.morpho.org/graphql";

const MORPHO_COMBINED_QUERY = `query LoopGuardMarkets {
  top: markets(
    first: 80
    orderBy: SupplyAssetsUsd
    orderDirection: Desc
    where: { chainId_in: [1, 8453, 42161], listed: true }
  ) {
    items {
      uniqueKey: marketId
      lltv
      morphoBlue { chain { id network } }
      loanAsset { symbol address decimals }
      collateralAsset { symbol address decimals }
      state {
        borrowApy
        netBorrowApy
        supplyApy
        utilization
        supplyAssetsUsd
        borrowAssetsUsd
        liquidityAssetsUsd
      }
    }
  }
  arb: markets(
    first: 25
    orderBy: SupplyAssetsUsd
    orderDirection: Desc
    where: { chainId_in: [42161], listed: true }
  ) {
    items {
      uniqueKey: marketId
      lltv
      morphoBlue { chain { id network } }
      loanAsset { symbol address decimals }
      collateralAsset { symbol address decimals }
      state {
        borrowApy
        netBorrowApy
        supplyApy
        utilization
        supplyAssetsUsd
        borrowAssetsUsd
        liquidityAssetsUsd
      }
    }
  }
  pt: markets(
    first: 60
    orderBy: SupplyAssetsUsd
    orderDirection: Desc
    where: { chainId_in: [1, 8453, 42161], listed: true, search: "PT-" }
  ) {
    items {
      uniqueKey: marketId
      lltv
      morphoBlue { chain { id network } }
      loanAsset { symbol address decimals }
      collateralAsset { symbol address decimals }
      state {
        borrowApy
        netBorrowApy
        supplyApy
        utilization
        supplyAssetsUsd
        borrowAssetsUsd
        liquidityAssetsUsd
      }
    }
  }
}`;

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_BASE = "0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C";
const USDC_SOL = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PAY_SOL = "AWLoj1kvKdq5BGWVa4BVhUyyp7RUpwYDBS6sfUdHa8DA";

const BASE_RPCS = [
  "https://base.publicnode.com",
  "https://mainnet.base.org",
  "https://base.llamarpc.com"
];
const SOL_RPCS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
  "https://solana.api.pocket.network"
];

const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const USDC_DECIMALS = 6;
const MIN_PASS_RAW = 9_000_000n; // 9 USDC
const PRO_RAW = 25_000_000n; // 25 USDC
const PASS_DAYS = 7;
const PRO_DAYS = 30;
const TX_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const CHECKOUT_TTL_SECONDS = 1800; // 30 minutes
const CHECKOUT_MIN_TS_SKEW_SECONDS = 15;
const CHECKOUT_MAX_TS_GRACE_SECONDS = 300;
const BASE_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const X402_FACILITATOR_URL = "https://facilitator.payai.network";
export const X402_FALLBACK_FEE_PAYER = "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww";
export const X402_BASE_NETWORK_V2 = "eip155:8453";
export const X402_BASE_NETWORK_V1 = "base";
export const X402_SOL_NETWORK_V2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const X402_SOL_NETWORK_V1 = "solana";
export const X402_BASE_ASSET_EXTRA = Object.freeze({ name: "USD Coin", version: "2" });
export const X402_MAX_TIMEOUT_SECONDS = 120;
export const X402_FEE_PAYER_TTL_MS = 5 * 60 * 1000;
export const X402_LOOPS_PRICE_ATOMIC = "10000";
export const X402_LOOPS_PRICE_USDC = 0.01;
const X402_LOOPS_PATH = "/api/x402/loops";
const X402_REPLAY_PREFIX = "x402:tx:";

const DEFAULT_MIN_LIQUIDITY_USD = 100_000;
const UTILIZATION_WATCH_PCT = 80;
const UTILIZATION_DANGER_PCT = 88;
const MATURITY_SOON_DAYS = 14;
const MAX_SANE_APY_PCT = 500;
const SNAPSHOT_CACHE_KEY = "snapshot:yields:v1";
const SNAPSHOT_STALE_MAX_MS = 6 * 60 * 60 * 1000;
const SNAPSHOT_KV_TTL_SECONDS = 6 * 60 * 60;
const SNAPSHOT_KV_WRITE_MIN_MS = 60_000;
const SNAPSHOT_BUDGET_MS = 22_000;
const SNAPSHOT_RETRY_DELAY_MS = 250;

const PLANS = [
  {
    id: "pass7",
    name: "7-Day Pass",
    priceUsd: 9,
    days: PASS_DAYS,
    raw: "9000000",
    blurb: "Top 100 Pendle PT loops, full Morpho risk matrix, CSV export, Pro MCP, and 5-min Discord/Telegram alerts for 7 days."
  },
  {
    id: "pro30",
    name: "Pro 30",
    priceUsd: 25,
    days: PRO_DAYS,
    raw: "25000000",
    blurb: "Full 30-day DeFi yield & utilization risk desk with real-time 5-minute loop alerts. Best value."
  }
];

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
  "access-control-allow-headers":
    "content-type,authorization,mcp-protocol-version,PAYMENT-SIGNATURE,X-PAYMENT",
  "access-control-expose-headers": "PAYMENT-REQUIRED,PAYMENT-RESPONSE,X-PAYMENT-RESPONSE",
  "access-control-max-age": "86400"
};

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "public, max-age=60",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com; img-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

const OG_SVG_HEADERS = {
  "content-type": "image/svg+xml; charset=utf-8",
  "cache-control": "public, max-age=300",
  "content-security-policy": "default-src 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cross-origin-opener-policy": "same-origin"
};

const RSS_FEED_HEADERS = {
  "content-type": "application/rss+xml; charset=utf-8",
  "cache-control": "public, max-age=120, s-maxage=120",
  "access-control-allow-origin": "*",
  "x-content-type-options": "nosniff"
};

const JSON_FEED_HEADERS = {
  "content-type": "application/feed+json; charset=utf-8",
  "cache-control": "public, max-age=120, s-maxage=120",
  "access-control-allow-origin": "*",
  "x-content-type-options": "nosniff"
};

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function toNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function formatUsd(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function formatPct(n) {
  const v = Number(n || 0);
  return `${v.toFixed(2)}%`;
}

function formatSignedPct(n) {
  const v = Number(n || 0);
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}%`;
}

function formatUsdcRaw(raw) {
  return (Number(raw) / 10 ** USDC_DECIMALS).toFixed(2);
}

function formatMicrosToUsdc(micros) {
  const n = typeof micros === "bigint" ? micros : BigInt(micros);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, "0");
  return `${neg ? "-" : ""}${whole.toString()}.${frac}`;
}

function randomHex(byteLength = 8) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomMicroSuffix() {
  const buf = new Uint32Array(1);
  const range = 9999;
  const limit = 0x100000000 - (0x100000000 % range);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return (buf[0] % range) + 1; // 1..9999 ($0.000001..$0.009999)
  }
}

function resolvePlan(planInput) {
  const raw =
    planInput === undefined || planInput === null ? "" : String(planInput).trim().toLowerCase();
  if (!raw || raw === "pass7" || raw === "pass") return PLANS[0];
  if (raw === "pro30" || raw === "pro") return PLANS[1];
  return null;
}

function getCheckoutSecret(env) {
  const s = env?.PRO_HMAC_SECRET || env?.SIGNING_SECRET || "";
  return typeof s === "string" ? s.trim() : "";
}

function getApiKeySecret(env) {
  const s = env?.SIGNING_SECRET || env?.PRO_HMAC_SECRET || "";
  return typeof s === "string" ? s.trim() : "";
}

function b64urlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < arr.length; i += 1) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(text) {
  const pad = text.length % 4 ? "=".repeat(4 - (text.length % 4)) : "";
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function timingSafeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hmacSha256(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return new Uint8Array(signature);
}

async function hmacSha256Verify(secret, message, signatureBytes) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    new TextEncoder().encode(message)
  );
}

async function sha256Hex(message) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/* ------------------------------------------------------------------ */
/* KV abstraction with local in-memory fallback                        */
/* ------------------------------------------------------------------ */

const memoryKv = new Map();

export function __resetMemoryStore() {
  memoryKv.clear();
}

function isKvBound(env) {
  return Boolean(env && env.LOOPGUARD_KV && typeof env.LOOPGUARD_KV.get === "function");
}

function storageMode(env) {
  return isKvBound(env) ? "kv" : "memory";
}

function memGet(key) {
  const entry = memoryKv.get(key);
  if (!entry) return null;
  if (entry.expiresAt && entry.expiresAt <= Date.now()) {
    memoryKv.delete(key);
    return null;
  }
  return entry.value;
}

function memPut(key, value, expirationTtl) {
  const expiresAt =
    Number.isFinite(expirationTtl) && expirationTtl > 0
      ? Date.now() + expirationTtl * 1000
      : null;
  memoryKv.set(key, { value: String(value), expiresAt });
}

async function kvGet(env, key) {
  if (isKvBound(env)) {
    return env.LOOPGUARD_KV.get(key);
  }
  return memGet(key);
}

async function kvPut(env, key, value, options = {}) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  if (isKvBound(env)) {
    const opts = {};
    if (Number.isFinite(options.expirationTtl) && options.expirationTtl > 0) {
      opts.expirationTtl = Math.max(60, Math.floor(options.expirationTtl));
    }
    await env.LOOPGUARD_KV.put(key, serialized, opts);
    return;
  }
  memPut(key, serialized, options.expirationTtl);
}

async function kvDelete(env, key) {
  if (isKvBound(env)) {
    if (typeof env.LOOPGUARD_KV.delete === "function") {
      await env.LOOPGUARD_KV.delete(key);
    }
    return;
  }
  memoryKv.delete(key);
}

async function kvListKeys(env, prefix) {
  if (isKvBound(env) && typeof env.LOOPGUARD_KV.list === "function") {
    const names = [];
    let cursor;
    let guard = 0;
    do {
      const page = await env.LOOPGUARD_KV.list(cursor ? { prefix, cursor } : { prefix });
      for (const k of Array.isArray(page?.keys) ? page.keys : []) {
        if (k?.name) names.push(k.name);
      }
      cursor = page?.list_complete ? null : page?.cursor || null;
      guard += 1;
    } while (cursor && guard < 50);
    return names;
  }
  const names = [];
  const nowMs = Date.now();
  for (const [key, entry] of memoryKv.entries()) {
    if (entry.expiresAt && entry.expiresAt <= nowMs) {
      memoryKv.delete(key);
      continue;
    }
    if (key.startsWith(prefix)) names.push(key);
  }
  return names;
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
      ...CORS,
      ...extraHeaders
    }
  });
}

function textResponse(body, contentType, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": `${contentType}; charset=utf-8`,
      "x-content-type-options": "nosniff",
      ...CORS,
      ...extraHeaders
    }
  });
}

function errorResponse(status, code, message, details) {
  const body = { ok: false, error: code, message };
  if (details !== undefined) body.details = details;
  return jsonResponse(body, status, { "cache-control": "no-store" });
}

async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  if (text.length > 64 * 1024) {
    throw Object.assign(new Error("Request body too large"), {
      status: 413,
      code: "payload_too_large"
    });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("Body must be valid JSON"), {
      status: 400,
      code: "invalid_json"
    });
  }
}

async function fetchJson(url, options = {}) {
  const doFetch = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const retries = options.retries ?? 0;
  const retryDelayMs = options.retryDelayMs ?? SNAPSHOT_RETRY_DELAY_MS;
  const deadline = options.deadline ?? null;
  for (let attempt = 0; ; attempt += 1) {
    let attemptTimeout = timeoutMs;
    if (deadline !== null) {
      const remaining = deadline - Date.now();
      if (remaining <= 250) {
        const err = new Error("Upstream deadline exceeded");
        err.status = 504;
        err.transient = true;
        throw err;
      }
      attemptTimeout = Math.min(timeoutMs, remaining);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), attemptTimeout);
    try {
      const res = await doFetch(url, {
        method: options.method || "GET",
        headers: {
          accept: "application/json",
          "user-agent": USER_AGENT,
          ...(options.headers || {})
        },
        body: options.body,
        signal: controller.signal
      });
      if (!res.ok) {
        const err = new Error(`Upstream ${res.status}`);
        err.status = res.status;
        err.transient = res.status === 429 || res.status >= 500;
        throw err;
      }
      return await res.json();
    } catch (error) {
      const retryable =
        error?.transient === true ||
        error?.name === "AbortError" ||
        error?.name === "TypeError" ||
        (error?.status === undefined && !(error instanceof SyntaxError));
      const budgetLeft = deadline === null ? Infinity : deadline - Date.now();
      if (attempt >= retries || !retryable || budgetLeft <= 500) throw error;
      const jitter = Math.floor(Math.random() * Math.max(1, retryDelayMs));
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(retryDelayMs, 100) + jitter)
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

async function rpcRaw(url, method, params, fetchImpl) {
  const payload = await fetchJson(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    timeoutMs: 9000,
    fetchImpl
  });
  if (payload?.error) {
    throw new Error(payload.error.message || `RPC error ${payload.error.code}`);
  }
  return payload?.result ?? null;
}

async function rpcFirst(urls, method, params, fetchImpl) {
  let lastError;
  for (const url of urls) {
    try {
      return await rpcRaw(url, method, params, fetchImpl);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("All RPC endpoints failed");
}

/* ------------------------------------------------------------------ */
/* Stateless HMAC-SHA256 bearer keys (`loop_...`)                      */
/* ------------------------------------------------------------------ */

export async function signKey(payload, secret) {
  if (!secret) throw new Error("SIGNING_SECRET is not configured");
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = b64urlEncode(await hmacSha256(secret, body));
  return `${KEY_PREFIX}${body}.${sig}`;
}

export async function verifyKey(token, secret, now = nowSec()) {
  if (!secret || typeof token !== "string" || !token.startsWith(KEY_PREFIX)) {
    return { ok: false, reason: "malformed" };
  }
  const rest = token.slice(KEY_PREFIX.length);
  const dot = rest.indexOf(".");
  if (dot <= 0 || dot !== rest.lastIndexOf(".")) {
    return { ok: false, reason: "malformed" };
  }
  const body = rest.slice(0, dot);
  const sigText = rest.slice(dot + 1);
  let provided;
  try {
    provided = b64urlDecode(sigText);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const expected = await hmacSha256(secret, body);
  if (!timingSafeEqual(provided, expected)) {
    return { ok: false, reason: "bad_signature" };
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!payload || typeof payload.exp !== "number" || !payload.t) {
    return { ok: false, reason: "malformed" };
  }
  if (payload.exp <= now) {
    return { ok: false, reason: "expired", payload };
  }
  return { ok: true, payload };
}

async function authenticate(request, env) {
  const header = request.headers.get("authorization") || "";
  const match = header.match(/^Bearer\s+(loop_[A-Za-z0-9_\-.]+)$/i);
  if (!match) {
    return {
      ok: false,
      status: 401,
      code: "unauthorized",
      message:
        "Pro key required. Send Authorization: Bearer loop_... or activate a pass at POST /api/activate."
    };
  }
  const secret = getApiKeySecret(env);
  if (!secret) {
    return {
      ok: false,
      status: 503,
      code: "signing_not_configured",
      message: "Pro authentication is not configured on this deployment."
    };
  }
  const result = await verifyKey(match[1], secret);
  if (!result.ok) {
    return {
      ok: false,
      status: 401,
      code: result.reason === "expired" ? "key_expired" : "invalid_key",
      message:
        result.reason === "expired"
          ? "This LoopGuard pass has expired. Activate a new pass at POST /api/activate."
          : "This LoopGuard key is invalid or tampered."
    };
  }
  return { ok: true, payload: result.payload, key: match[1] };
}

/* ------------------------------------------------------------------ */
/* Stateless HMAC-SHA256 Signed Checkout Intents (0 KV writes)         */
/* ------------------------------------------------------------------ */

export async function signCheckoutToken(payload, secret) {
  if (!secret) throw new Error("Checkout signing secret is not configured");
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = b64urlEncode(await hmacSha256(secret, body));
  return `${body}.${sig}`;
}

export async function verifyCheckoutToken(token, secret, now = nowSec()) {
  if (!secret || typeof token !== "string") {
    return { ok: false, reason: "invalid" };
  }
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) {
    return { ok: false, reason: "malformed" };
  }
  const body = token.slice(0, dot);
  const sigText = token.slice(dot + 1);
  if (!body || !sigText) {
    return { ok: false, reason: "malformed" };
  }
  let sigBytes;
  try {
    sigBytes = b64urlDecode(sigText);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  let valid = false;
  try {
    valid = await hmacSha256Verify(secret, body, sigBytes);
  } catch {
    return { ok: false, reason: "invalid_signature" };
  }
  if (!valid) {
    return { ok: false, reason: "invalid_signature" };
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (
    !payload ||
    typeof payload !== "object" ||
    payload.v !== 1 ||
    typeof payload.id !== "string" ||
    !payload.id.startsWith("pi_") ||
    (payload.chain !== "base" && payload.chain !== "solana") ||
    typeof payload.plan !== "string" ||
    !Number.isSafeInteger(payload.exactAmountMicros) ||
    typeof payload.iat !== "number" ||
    !Number.isFinite(payload.iat) ||
    typeof payload.exp !== "number" ||
    !Number.isFinite(payload.exp) ||
    typeof payload.n !== "string" ||
    !payload.n
  ) {
    return { ok: false, reason: "malformed" };
  }
  const planObj = resolvePlan(payload.plan);
  if (!planObj || planObj.id !== payload.plan) {
    return { ok: false, reason: "malformed" };
  }
  const baseMicros = Number(planObj.raw);
  if (payload.exactAmountMicros <= baseMicros || payload.exactAmountMicros > baseMicros + 9999) {
    return { ok: false, reason: "malformed" };
  }
  if (payload.payerAddress !== null && payload.payerAddress !== undefined) {
    if (typeof payload.payerAddress !== "string") return { ok: false, reason: "malformed" };
    if (payload.chain === "base" && !BASE_ADDRESS_RE.test(payload.payerAddress)) {
      return { ok: false, reason: "malformed" };
    }
    if (payload.chain === "solana" && !SOLANA_ADDRESS_RE.test(payload.payerAddress)) {
      return { ok: false, reason: "malformed" };
    }
  }
  if (now > payload.exp) {
    return { ok: false, reason: "expired", payload };
  }
  return { ok: true, payload, plan: planObj };
}

/* ------------------------------------------------------------------ */
/* Pendle PT & Morpho Blue Normalization + Loop Analytics Engine       */
/* ------------------------------------------------------------------ */

/**
 * Strip Pendle `<chainId>-0x...` token IDs to a lowercase EVM address.
 */
export function extractAddress(raw) {
  if (!raw) return "";
  if (typeof raw === "object" && raw.address) {
    return String(raw.address).trim().toLowerCase();
  }
  const s = String(raw).trim();
  const dash = s.lastIndexOf("-");
  const candidate = dash >= 0 ? s.slice(dash + 1) : s;
  return /^0x[0-9a-fA-F]{40}$/.test(candidate) ? candidate.toLowerCase() : s.toLowerCase();
}

/**
 * Classify a Pendle pool into asset family ("eth" | "btc" | "stable" | "other")
 * so fallback Morpho borrow benchmarks use the matching debt asset.
 */
export function classifyAssetClass(name = "", categoryIds = []) {
  const cats = new Set((Array.isArray(categoryIds) ? categoryIds : []).map((c) => String(c).toLowerCase()));
  const n = String(name || "").toLowerCase();
  if (cats.has("btc") || /\b(w?btc|cb?btc|lbtc|ebtc|hbtc|tbtc|solvbtc|unibtc)\b/i.test(n)) {
    return "btc";
  }
  if (cats.has("eth") || /(^|[^a-z])(w?steth|w?eth|eeth|weeth|rseth|ezeth|rsweth|pufeth|meth|cbeth|oseth)([^a-z]|$)/i.test(n)) {
    return "eth";
  }
  if (
    cats.has("stables") ||
    cats.has("rwa") ||
    /(usd|dai|gho|frax|lvl|crvusd|usde|usdc|usdt|usds|usr|susd|reusd|yuty|fxsave)/i.test(n)
  ) {
    return "stable";
  }
  return "other";
}

/**
 * Classify a Morpho loanAsset symbol into debt family ("eth" | "btc" | "stable" | "other").
 */
export function classifyLoanSymbol(symbol = "") {
  const s = String(symbol || "").toUpperCase();
  if (/^(USDC|USDT|USDT0|USDS|USDE|DAI|USDG|GHO|PYUSD|CRVUSD|FRXUSD|APXUSD|REUSD|USR|EURC|EURCV)$/.test(s)) {
    return "stable";
  }
  if (/^(WETH|ETH|WSTETH|CBETH|RETH)$/.test(s)) {
    return "eth";
  }
  if (/^(WBTC|CBBTC|LBTC|TBTC)$/.test(s)) {
    return "btc";
  }
  return "other";
}

/**
 * Convert decimal rate (0.1537) to percentage (15.37) safely.
 */
function decimalToPct(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  const pct = n * 100;
  return round2(clamp(pct, -MAX_SANE_APY_PCT, MAX_SANE_APY_PCT));
}

/**
 * Compute leveraged PT-loop Net APR:
 *   loopNetApr = L * ptFixedApy - (L - 1) * borrowApy
 */
export function computeLoopNetApr(ptFixedApyPct, borrowApyPct, leverage = 3) {
  const pt = Number(ptFixedApyPct);
  const borrow = Number(borrowApyPct);
  const L = Number(leverage);
  if (!Number.isFinite(pt) || !Number.isFinite(borrow) || !Number.isFinite(L) || L < 1) {
    return 0;
  }
  return round2(L * pt - (L - 1) * borrow);
}

/**
 * Normalize a raw Pendle v2 market object (supports both `/markets/active`
 * nested `details` shape and `/markets?is_active=true` flat shape).
 */
export function normalizePendleMarket(raw, chainId, nowMs = Date.now()) {
  if (!raw || typeof raw !== "object") return null;
  const chain = CHAIN_BY_ID.get(Number(chainId));
  if (!chain) return null;

  const address = extractAddress(raw.address);
  if (!address) return null;

  const details = raw.details && typeof raw.details === "object" ? raw.details : {};
  const name = String(raw.simpleName || raw.proSymbol || raw.name || "").trim();
  if (!name) return null;

  const expiry = String(raw.expiry || "");
  const expiryMs = Date.parse(expiry);
  if (!Number.isFinite(expiryMs)) return null;
  const daysToMaturity = round2((expiryMs - nowMs) / 86_400_000);
  if (daysToMaturity <= 0) return null;

  const impliedRaw = details.impliedApy ?? raw.impliedApy;
  const underlyingRaw =
    details.underlyingApy ??
    raw.underlyingApy ??
    details.aggregatedApy ??
    raw.aggregatedApy ??
    0;
  const aggregatedRaw = details.aggregatedApy ?? raw.aggregatedApy ?? underlyingRaw;
  const pendleApyRaw = details.pendleApy ?? raw.pendleApy ?? 0;
  const maxBoostedRaw = details.maxBoostedApy ?? raw.maxBoostedApy ?? aggregatedRaw;
  const liqRaw =
    typeof details.liquidity === "number"
      ? details.liquidity
      : typeof raw.liquidity === "number"
        ? raw.liquidity
        : raw.liquidity?.usd ?? 0;

  const impliedApy = decimalToPct(impliedRaw);
  const underlyingApy = decimalToPct(underlyingRaw);
  const aggregatedApy = decimalToPct(aggregatedRaw);
  const pendleApy = decimalToPct(pendleApyRaw);
  const maxBoostedApy = decimalToPct(maxBoostedRaw);
  const liquidityUsd = round2(Math.max(0, toNum(liqRaw)));
  const fixedMinusUnderlyingSpread = round2(impliedApy - underlyingApy);

  const categoryIds = Array.isArray(raw.categoryIds)
    ? raw.categoryIds.map((c) => String(c))
    : [];
  const ptAddress = extractAddress(raw.pt);
  const ytAddress = extractAddress(raw.yt);
  const assetClass = classifyAssetClass(name, categoryIds);

  return {
    id: `${chain.id}:${address}`,
    chain: chain.id,
    chainId: chain.chainId,
    chainLabel: chain.label,
    name,
    marketAddress: address,
    ptAddress,
    ytAddress,
    expiry,
    expiryDate: expiry.slice(0, 10),
    daysToMaturity,
    impliedApy,
    underlyingApy,
    fixedMinusUnderlyingSpread,
    aggregatedApy,
    pendleApy,
    maxBoostedApy,
    liquidityUsd,
    isPrime: Boolean(raw.isPrime),
    isNew: Boolean(raw.isNew),
    categoryIds,
    assetClass,
    pendleUrl: `https://app.pendle.finance/trade/markets/${address}/swap?view=pt&chain=${chain.id}`
  };
}

/**
 * Normalize a Morpho Blue GraphQL market record into a risk & borrow benchmark object.
 */
export function normalizeMorphoMarket(raw) {
  if (!raw || typeof raw !== "object") return null;
  const chainId = Number(raw.morphoBlue?.chain?.id ?? raw.chainId);
  const chain = CHAIN_BY_ID.get(chainId);
  if (!chain) return null;

  const marketId = String(raw.uniqueKey || raw.marketId || "").toLowerCase();
  if (!marketId) return null;

  const state = raw.state && typeof raw.state === "object" ? raw.state : {};
  const loanSymbol = String(raw.loanAsset?.symbol || "").trim();
  const loanAddress = extractAddress(raw.loanAsset?.address);
  const collateralSymbol = String(raw.collateralAsset?.symbol || "IDLE").trim();
  const collateralAddress = extractAddress(raw.collateralAsset?.address);
  if (!loanSymbol) return null;

  const lltvRaw = Number(raw.lltv || 0);
  const lltvPct = lltvRaw > 1e12 ? round2((lltvRaw / 1e18) * 100) : round2(lltvRaw * 100);
  const borrowApy = decimalToPct(state.borrowApy ?? state.netBorrowApy ?? 0);
  const netBorrowApy = decimalToPct(state.netBorrowApy ?? state.borrowApy ?? 0);
  const supplyApy = decimalToPct(state.supplyApy ?? 0);
  const utilizationPct = round2(clamp(toNum(state.utilization) * 100, 0, 100));
  const supplyUsd = round2(Math.max(0, toNum(state.supplyAssetsUsd)));
  const borrowUsd = round2(Math.max(0, toNum(state.borrowAssetsUsd)));
  const liquidityUsd = round2(Math.max(0, toNum(state.liquidityAssetsUsd)));
  const isPtCollateral = /^PT-/i.test(collateralSymbol);
  const loanClass = classifyLoanSymbol(loanSymbol);

  const riskFlags = [];
  if (utilizationPct >= UTILIZATION_DANGER_PCT) {
    riskFlags.push("UTILIZATION_SPIKE");
  } else if (utilizationPct >= UTILIZATION_WATCH_PCT) {
    riskFlags.push("UTILIZATION_WATCH");
  }
  if (borrowApy >= 15) {
    riskFlags.push("HIGH_BORROW_APY");
  }

  const riskLevel =
    utilizationPct >= UTILIZATION_DANGER_PCT
      ? "DANGER"
      : utilizationPct >= UTILIZATION_WATCH_PCT || borrowApy >= 12
        ? "WATCH"
        : "SAFE";

  return {
    id: `${chain.id}:${marketId}`,
    marketId,
    protocol: "Morpho Blue",
    chain: chain.id,
    chainId: chain.chainId,
    chainLabel: chain.label,
    pair: `${collateralSymbol}/${loanSymbol}`,
    collateralSymbol,
    collateralAddress,
    loanSymbol,
    loanAddress,
    loanClass,
    isPtCollateral,
    lltvPct,
    borrowApy,
    netBorrowApy,
    supplyApy,
    utilizationPct,
    supplyUsd,
    borrowUsd,
    liquidityUsd,
    riskLevel,
    riskFlags,
    morphoUrl: `https://app.morpho.org/${chain.id}/market/${marketId}`
  };
}

/**
 * Evaluate deterministic loop risk flags, riskLevel (SAFE | WATCH | DANGER),
 * and 0-100 yieldScore for a Pendle PT pool paired with borrow cost.
 */
export function evaluateLoopRisk({
  impliedApy,
  borrowApy,
  loop3xNetApr,
  liquidityUsd,
  daysToMaturity,
  utilizationPct = null,
  borrowSource = "morpho_chain_benchmark"
}) {
  const riskFlags = [];
  const inverted = Number(borrowApy) > Number(impliedApy);
  const utilDanger = utilizationPct !== null && Number(utilizationPct) >= UTILIZATION_DANGER_PCT;
  const utilWatch =
    utilizationPct !== null &&
    Number(utilizationPct) >= UTILIZATION_WATCH_PCT &&
    Number(utilizationPct) < UTILIZATION_DANGER_PCT;
  const maturitySoon = Number(daysToMaturity) < MATURITY_SOON_DAYS;
  const lowLiquidity = Number(liquidityUsd) < DEFAULT_MIN_LIQUIDITY_USD;

  if (inverted) riskFlags.push("LOOP_INVERTED");
  if (utilDanger) riskFlags.push("UTILIZATION_SPIKE");
  else if (utilWatch) riskFlags.push("UTILIZATION_WATCH");
  if (maturitySoon) riskFlags.push("MATURITY_SOON");
  if (lowLiquidity) riskFlags.push("LOW_LIQUIDITY");

  let riskLevel = "SAFE";
  if (inverted || utilDanger) {
    riskLevel = "DANGER";
  } else if (utilWatch || maturitySoon || lowLiquidity) {
    riskLevel = "WATCH";
  }

  // Deterministic yieldScore (0-100):
  // - 3x loop net APR strength: up to 50 pts (log curve, 0 if negative)
  // - Liquidity depth: up to 25 pts ($10K -> $50M log scale)
  // - Maturity runway: up to 15 pts (sweet spot 30-180d)
  // - Direct Morpho PT market bonus: +10 pts (vs +4 pts chain benchmark)
  // - Risk penalties: inverted (-40), utilization spike (-22), watch (-8), maturity soon (-12)
  const posLoop = Math.max(0, Number(loop3xNetApr || 0));
  const yieldPts =
    posLoop > 0
      ? clamp((50 * Math.log1p(posLoop / 10)) / Math.log1p(50 / 10), 0, 50)
      : 0;
  const liqPts =
    Number(liquidityUsd) > 0
      ? clamp((Math.log10(Math.max(10_000, Number(liquidityUsd))) - 4) * 6.75, 0, 25)
      : 0;
  const days = Math.max(0, Number(daysToMaturity || 0));
  const maturityPts =
    days >= 30 ? clamp(15 - Math.max(0, days - 240) * 0.02, 8, 15) : clamp((days / 30) * 12, 0, 12);
  const matchPts = borrowSource === "morpho_pt_direct" ? 10 : 4;

  let penalty = 0;
  if (inverted) penalty += 40;
  if (utilDanger) penalty += 22;
  else if (utilWatch) penalty += 8;
  if (maturitySoon) penalty += 12;
  if (lowLiquidity) penalty += 10;

  const yieldScore = Math.round(clamp(yieldPts + liqPts + maturityPts + matchPts - penalty, 0, 100));

  return {
    riskLevel,
    riskFlags,
    isInverted: inverted,
    yieldScore
  };
}

/**
 * Compute weighted-median / liquidity-weighted Morpho Blue borrow benchmarks per
 * (chain, loanClass) so Pendle PT pools without a direct PT Morpho market get
 * an accurate live chain borrow benchmark.
 */
export function buildBorrowBenchmarks(morphoMarkets) {
  const buckets = new Map();
  for (const m of morphoMarkets) {
    if (!m || m.supplyUsd < 100_000 || m.borrowApy <= 0) continue;
    const key = `${m.chain}:${m.loanClass}`;
    const list = buckets.get(key) || [];
    list.push(m);
    buckets.set(key, list);
  }

  const benchmarks = new Map();
  for (const [key, list] of buckets.entries()) {
    // Prefer non-PT blue-chip liquid lending markets for chain baseline borrow APY
    const liquid = list.filter((m) => !m.isPtCollateral && m.supplyUsd >= 250_000);
    const pool = liquid.length ? liquid : list;
    let weightSum = 0;
    let weightedBorrow = 0;
    let weightedUtil = 0;
    let topMarket = pool[0];
    for (const m of pool) {
      const w = Math.sqrt(Math.max(1, m.supplyUsd));
      weightSum += w;
      weightedBorrow += m.borrowApy * w;
      weightedUtil += m.utilizationPct * w;
      if (m.supplyUsd > (topMarket?.supplyUsd || 0)) topMarket = m;
    }
    benchmarks.set(key, {
      borrowApy: round2(weightedBorrow / Math.max(1, weightSum)),
      utilizationPct: round2(weightedUtil / Math.max(1, weightSum)),
      loanSymbol: topMarket?.loanSymbol || (key.endsWith(":eth") ? "WETH" : key.endsWith(":btc") ? "WBTC" : "USDC"),
      sampleMarkets: pool.length
    });
  }

  // Conservative static fallback if an entire chain/class had zero Morpho liquidity
  const defaults = {
    stable: { borrowApy: 5.5, utilizationPct: 78, loanSymbol: "USDC", sampleMarkets: 0 },
    eth: { borrowApy: 2.6, utilizationPct: 75, loanSymbol: "WETH", sampleMarkets: 0 },
    btc: { borrowApy: 1.5, utilizationPct: 65, loanSymbol: "WBTC", sampleMarkets: 0 },
    other: { borrowApy: 5.5, utilizationPct: 78, loanSymbol: "USDC", sampleMarkets: 0 }
  };

  return {
    get(chain, assetClass) {
      const cls = assetClass === "other" ? "stable" : assetClass;
      return (
        benchmarks.get(`${chain}:${cls}`) ||
        benchmarks.get(`${chain}:stable`) ||
        benchmarks.get(`ethereum:${cls}`) ||
        benchmarks.get("ethereum:stable") ||
        defaults[cls] ||
        defaults.stable
      );
    },
    toObject() {
      const out = {};
      for (const [k, v] of benchmarks.entries()) out[k] = v;
      return out;
    }
  };
}

/**
 * Combine Pendle PT markets with exact Morpho Blue PT collateral markets (matched
 * by chainId + ptAddress) or chain-level Morpho borrow benchmarks.
 */
export function buildLoopYields(pendleMarkets, morphoMarkets) {
  const ptMarketsByAddr = new Map();
  for (const m of morphoMarkets) {
    if (!m.collateralAddress) continue;
    const k = `${m.chain}:${m.collateralAddress}`;
    const arr = ptMarketsByAddr.get(k) || [];
    arr.push(m);
    ptMarketsByAddr.set(k, arr);
  }
  for (const arr of ptMarketsByAddr.values()) {
    arr.sort((a, b) => b.supplyUsd - a.supplyUsd);
  }

  const benchmarks = buildBorrowBenchmarks(morphoMarkets);
  const rows = [];

  for (const p of pendleMarkets) {
    const directMatches = ptMarketsByAddr.get(`${p.chain}:${p.ptAddress}`) || [];
    // Prefer direct Morpho market with >= $50K supply; otherwise pick largest direct or benchmark
    const direct = directMatches.find((m) => m.supplyUsd >= 50_000) || directMatches[0] || null;
    const bench = benchmarks.get(p.chain, p.assetClass);

    const useDirect = Boolean(direct);
    const borrowApy = useDirect ? direct.borrowApy : bench.borrowApy;
    const borrowAsset = useDirect ? direct.loanSymbol : bench.loanSymbol;
    const borrowSource = useDirect ? "morpho_pt_direct" : "morpho_chain_benchmark";
    const morphoUtilizationPct = useDirect ? direct.utilizationPct : bench.utilizationPct;
    const morphoLltvPct = useDirect ? direct.lltvPct : null;
    const morphoSupplyUsd = useDirect ? direct.supplyUsd : null;
    const morphoLiquidityUsd = useDirect ? direct.liquidityUsd : null;
    const morphoMarketId = useDirect ? direct.marketId : null;
    const morphoPair = useDirect ? direct.pair : `Est. ${p.chainLabel} ${borrowAsset} Borrow`;

    const loopSpread1x = round2(p.impliedApy - borrowApy);
    const loop3xNetApr = computeLoopNetApr(p.impliedApy, borrowApy, 3);
    const loop5xNetApr = computeLoopNetApr(p.impliedApy, borrowApy, 5);

    const risk = evaluateLoopRisk({
      impliedApy: p.impliedApy,
      borrowApy,
      loop3xNetApr,
      liquidityUsd: p.liquidityUsd,
      daysToMaturity: p.daysToMaturity,
      utilizationPct: useDirect ? direct.utilizationPct : null,
      borrowSource
    });

    rows.push({
      ...p,
      borrowApy,
      borrowAsset,
      borrowSource,
      morphoPair,
      morphoMarketId,
      morphoUtilizationPct,
      morphoLltvPct,
      morphoSupplyUsd,
      morphoLiquidityUsd,
      loopSpread1x,
      loop3xNetApr,
      loop5xNetApr,
      riskLevel: risk.riskLevel,
      riskFlags: risk.riskFlags,
      isInverted: risk.isInverted,
      yieldScore: risk.yieldScore
    });
  }

  rows.sort((a, b) => {
    if (b.yieldScore !== a.yieldScore) return b.yieldScore - a.yieldScore;
    if (b.loop3xNetApr !== a.loop3xNetApr) return b.loop3xNetApr - a.loop3xNetApr;
    return b.liquidityUsd - a.liquidityUsd;
  });

  return { yields: rows, benchmarks: benchmarks.toObject() };
}

export function buildUtilizationRisks(morphoMarkets, { minSupplyUsd = 100_000, minUtilization = 75 } = {}) {
  return morphoMarkets
    .filter((m) => m.supplyUsd >= minSupplyUsd && m.utilizationPct >= minUtilization)
    .sort((a, b) => {
      if (b.utilizationPct !== a.utilizationPct) return b.utilizationPct - a.utilizationPct;
      if (b.borrowApy !== a.borrowApy) return b.borrowApy - a.borrowApy;
      return b.supplyUsd - a.supplyUsd;
    });
}

export function filterYields(
  yields,
  {
    chain = "",
    minLiquidityUsd = DEFAULT_MIN_LIQUIDITY_USD,
    minApy = -999,
    minLoop3x = null,
    risk = "",
    directOnly = false,
    search = ""
  } = {}
) {
  const c = String(chain || "").trim().toLowerCase();
  const r = String(risk || "").trim().toUpperCase();
  const q = String(search || "").trim().toLowerCase();
  const minLiq = Number.isFinite(Number(minLiquidityUsd)) ? Math.max(0, Number(minLiquidityUsd)) : 0;
  const minImplied = Number.isFinite(Number(minApy)) ? Number(minApy) : -999;
  const hasMinLoop3x = minLoop3x !== null && minLoop3x !== undefined && minLoop3x !== "" && Number.isFinite(Number(minLoop3x));

  return yields.filter((row) => {
    if (c && c !== "all" && row.chain !== c) return false;
    if (row.liquidityUsd < minLiq) return false;
    if (row.impliedApy < minImplied) return false;
    if (hasMinLoop3x && row.loop3xNetApr < Number(minLoop3x)) return false;
    if (r && r !== "ALL" && row.riskLevel !== r) return false;
    if (directOnly && row.borrowSource !== "morpho_pt_direct") return false;
    if (q) {
      const hay = `${row.name} ${row.chainLabel} ${row.morphoPair} ${row.borrowAsset} ${row.categoryIds.join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/* ------------------------------------------------------------------ */
/* Live Snapshot Loader + In-Memory Cache                              */
/* ------------------------------------------------------------------ */

let snapshotCache = { at: 0, promise: null, data: null, lastKvWriteAt: 0 };

export function __resetSnapshotCache() {
  snapshotCache = { at: 0, promise: null, data: null, lastKvWriteAt: 0 };
}

async function timedFetch(label, fn) {
  const t0 = Date.now();
  try {
    const data = await fn();
    return { label, ok: true, ms: Date.now() - t0, data };
  } catch (error) {
    return {
      label,
      ok: false,
      ms: Date.now() - t0,
      error: String(error?.message || error).slice(0, 140)
    };
  }
}

export async function loadSnapshot(env = {}) {
  const nowMs = Date.now();
  const deadline = nowMs + SNAPSHOT_BUDGET_MS;
  const fetchedAt = new Date(nowMs).toISOString();

  const [ethRes, baseRes, arbRes, morphoRes] = await Promise.all([
    timedFetch("pendle_ethereum", () =>
      fetchJson(CHAINS.ethereum.pendleUrl, {
        timeoutMs: 8500,
        retries: 1,
        retryDelayMs: SNAPSHOT_RETRY_DELAY_MS,
        deadline
      })
    ),
    timedFetch("pendle_base", () =>
      fetchJson(CHAINS.base.pendleUrl, {
        timeoutMs: 8500,
        retries: 1,
        retryDelayMs: SNAPSHOT_RETRY_DELAY_MS,
        deadline
      })
    ),
    timedFetch("pendle_arbitrum", () =>
      fetchJson(CHAINS.arbitrum.pendleUrl, {
        timeoutMs: 8500,
        retries: 1,
        retryDelayMs: SNAPSHOT_RETRY_DELAY_MS,
        deadline
      })
    ),
    timedFetch("morpho_blue", () =>
      fetchJson(MORPHO_GRAPHQL_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: MORPHO_COMBINED_QUERY }),
        timeoutMs: 9000,
        retries: 1,
        retryDelayMs: SNAPSHOT_RETRY_DELAY_MS,
        deadline
      })
    )
  ]);

  const pendleMarkets = [];
  const countsByChain = { ethereum: 0, base: 0, arbitrum: 0 };

  const pendleFeeds = [
    [1, "ethereum", ethRes],
    [8453, "base", baseRes],
    [42161, "arbitrum", arbRes]
  ];

  for (const [chainId, chainKey, res] of pendleFeeds) {
    if (!res.ok) continue;
    const rawList = Array.isArray(res.data?.markets)
      ? res.data.markets
      : Array.isArray(res.data?.results)
        ? res.data.results
        : [];
    for (const item of rawList) {
      const normalized = normalizePendleMarket(item, chainId, nowMs);
      if (normalized) {
        pendleMarkets.push(normalized);
        countsByChain[chainKey] += 1;
      }
    }
  }

  if (pendleMarkets.length === 0) {
    throw new Error("No live Pendle v2 markets responded across Ethereum, Base, or Arbitrum.");
  }

  const morphoDedup = new Map();
  if (morphoRes.ok && morphoRes.data?.data) {
    const groups = [
      morphoRes.data.data.top?.items,
      morphoRes.data.data.arb?.items,
      morphoRes.data.data.pt?.items,
      morphoRes.data.data.markets?.items
    ];
    for (const arr of groups) {
      if (!Array.isArray(arr)) continue;
      for (const raw of arr) {
        const norm = normalizeMorphoMarket(raw);
        if (norm) morphoDedup.set(norm.id, norm);
      }
    }
  }
  const morphoMarkets = Array.from(morphoDedup.values());

  const { yields, benchmarks } = buildLoopYields(pendleMarkets, morphoMarkets);
  const liquidYields = filterYields(yields, { minLiquidityUsd: DEFAULT_MIN_LIQUIDITY_USD });
  const utilizationRisks = buildUtilizationRisks(morphoMarkets, {
    minSupplyUsd: 100_000,
    minUtilization: UTILIZATION_WATCH_PCT
  });
  const dangerUtilizationCount = utilizationRisks.filter(
    (m) => m.utilizationPct >= UTILIZATION_DANGER_PCT
  ).length;
  const invertedCount = liquidYields.filter((y) => y.isInverted).length;
  const directPtMatches = yields.filter((y) => y.borrowSource === "morpho_pt_direct").length;

  const topLiquid = liquidYields[0] || yields[0] || null;
  const topRisk = utilizationRisks[0] || null;

  const chainHealth = Object.values(CHAINS).map((c) => ({
    id: c.id,
    chainId: c.chainId,
    label: c.label,
    live: countsByChain[c.id] > 0,
    pendleMarkets: countsByChain[c.id] || 0,
    morphoMarkets: morphoMarkets.filter((m) => m.chain === c.id).length
  }));

  return {
    fetchedAt,
    chainsLive: chainHealth.filter((c) => c.live).map((c) => c.id),
    chainHealth,
    upstreams: [ethRes, baseRes, arbRes, morphoRes].map((r) => ({
      feed: r.label,
      ok: r.ok,
      ms: r.ms,
      ...(r.error ? { error: r.error } : {})
    })),
    stats: {
      chainsLive: chainHealth.filter((c) => c.live).length,
      pendleMarketsTotal: pendleMarkets.length,
      liquidPendleMarkets: liquidYields.length,
      morphoMarketsTracked: morphoMarkets.length,
      directMorphoPtMatches: directPtMatches,
      utilizationWatchCount: utilizationRisks.length,
      utilizationDangerCount: dangerUtilizationCount,
      invertedLoopsCount: invertedCount,
      topPtFixedApy: topLiquid ? topLiquid.impliedApy : 0,
      topLoop3xApr: topLiquid ? topLiquid.loop3xNetApr : 0,
      topPoolName: topLiquid ? `${topLiquid.name} (${topLiquid.chainLabel})` : null,
      highestUtilizationPct: topRisk ? topRisk.utilizationPct : 0
    },
    model: {
      formula: "loopNetApr(L) = L * ptFixedApy - (L - 1) * borrowApy",
      defaultMinLiquidityUsd: DEFAULT_MIN_LIQUIDITY_USD,
      utilizationWatchPct: UTILIZATION_WATCH_PCT,
      utilizationDangerPct: UTILIZATION_DANGER_PCT,
      maturitySoonDays: MATURITY_SOON_DAYS,
      note:
        "Direct Morpho Blue PT collateral markets are matched by exact on-chain PT address; other Pendle pools benchmark against liquidity-weighted Morpho Blue borrow APY on the same chain. Excludes swap slippage, gas, and liquidation penalties."
    },
    benchmarks,
    yields,
    morphoMarkets,
    utilizationRisks
  };
}

function staleSnapshot(data, ageMs, source) {
  const ageSeconds = Math.max(0, Math.round((Number.isFinite(ageMs) ? ageMs : 0) / 1000));
  return {
    ...data,
    stale: true,
    staleAgeSeconds: ageSeconds,
    staleSource: source
  };
}

async function readKvSnapshot(env) {
  if (!isKvBound(env)) return null;
  try {
    const raw = await kvGet(env, SNAPSHOT_CACHE_KEY);
    if (!raw) return null;
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray(parsed.yields) ||
      !parsed.stats ||
      typeof parsed.stats !== "object"
    ) {
      return null;
    }
    const fetchedAtMs = Date.parse(String(parsed.fetchedAt || ""));
    if (!Number.isFinite(fetchedAtMs)) return null;
    const ageMs = Date.now() - fetchedAtMs;
    if (ageMs < 0 || ageMs > SNAPSHOT_STALE_MAX_MS) return null;
    return { data: parsed, ageMs };
  } catch {
    return null;
  }
}

async function writeKvSnapshot(env, data) {
  if (!isKvBound(env)) return;
  try {
    await kvPut(env, SNAPSHOT_CACHE_KEY, data, {
      expirationTtl: SNAPSHOT_KV_TTL_SECONDS
    });
  } catch {
    /* last-good snapshot persistence is best-effort */
  }
}

async function getSnapshot(env, { allowStale = true, persist = true } = {}) {
  const ttlMs = Math.max(10, Number(env.SNAPSHOT_TTL_SECONDS || 45)) * 1000;
  const now = Date.now();
  if (snapshotCache.data && now - snapshotCache.at < ttlMs) {
    return snapshotCache.data;
  }
  if (!snapshotCache.promise) {
    snapshotCache.promise = loadSnapshot(env).then(
      (data) => {
        snapshotCache = {
          at: Date.now(),
          promise: null,
          data,
          lastKvWriteAt: snapshotCache.lastKvWriteAt
        };
        return data;
      },
      (error) => {
        snapshotCache.promise = null;
        throw error;
      }
    );
  }

  try {
    const data = await snapshotCache.promise;
    if (persist && isKvBound(env)) {
      const writeNow = Date.now();
      if (writeNow - snapshotCache.lastKvWriteAt >= SNAPSHOT_KV_WRITE_MIN_MS) {
        snapshotCache.lastKvWriteAt = writeNow;
        await writeKvSnapshot(env, data);
      }
    }
    return data;
  } catch (error) {
    if (!allowStale) throw error;
    if (snapshotCache.data) {
      const ageMs = Date.now() - snapshotCache.at;
      if (ageMs <= SNAPSHOT_STALE_MAX_MS) {
        return staleSnapshot(snapshotCache.data, ageMs, "memory");
      }
    }
    const kvSnapshot = await readKvSnapshot(env);
    if (kvSnapshot) {
      return staleSnapshot(kvSnapshot.data, kvSnapshot.ageMs, "kv");
    }
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* On-chain USDC Payment Verification (Base ERC-20 & Solana SPL)       */
/* ------------------------------------------------------------------ */

function paymentFail(status, code, message, details) {
  return { ok: false, status, code, message, details };
}

export async function verifyBasePayment(
  txHash,
  {
    exactAmountMicros = null,
    minTimestamp = null,
    maxTimestamp = null,
    payerAddress = null,
    now = nowSec(),
    fetchImpl = null
  } = {}
) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return paymentFail(
      400,
      "invalid_tx_hash",
      "Base transaction hash must be 0x followed by 64 hex characters."
    );
  }

  let receipt;
  try {
    receipt = await rpcFirst(BASE_RPCS, "eth_getTransactionReceipt", [txHash], fetchImpl);
  } catch {
    return paymentFail(
      502,
      "rpc_unavailable",
      "Base RPC is unavailable right now. Try again in a moment."
    );
  }
  if (!receipt) {
    return paymentFail(404, "tx_not_found", "Transaction not found on Base mainnet.");
  }
  if (String(receipt.status).toLowerCase() !== "0x1") {
    return paymentFail(422, "tx_failed", "This transaction reverted on-chain.");
  }

  const expectedPayer = payerAddress ? String(payerAddress).trim().toLowerCase() : null;
  let total = 0n;
  let matchedPayerTotal = 0n;
  const senders = new Set();
  for (const log of Array.isArray(receipt.logs) ? receipt.logs : []) {
    if (String(log.address || "").toLowerCase() !== USDC_BASE.toLowerCase()) continue;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (String(topics[0] || "").toLowerCase() !== TRANSFER_TOPIC) continue;
    if (topics.length < 3) continue;
    const from = `0x${String(topics[1]).slice(-40).toLowerCase()}`;
    const to = `0x${String(topics[2]).slice(-40).toLowerCase()}`;
    if (to !== PAY_BASE.toLowerCase()) continue;
    try {
      const val = BigInt(log.data || "0x0");
      if (val > 0n) {
        total += val;
        senders.add(from);
        if (expectedPayer && from === expectedPayer) {
          matchedPayerTotal += val;
        }
      }
    } catch {
      /* ignore malformed log */
    }
  }

  if (total === 0n) {
    return paymentFail(
      422,
      "wrong_recipient",
      "No USDC Transfer to the LoopGuard Base payTo address was found in this transaction."
    );
  }
  if (exactAmountMicros !== null && exactAmountMicros !== undefined) {
    const expected = BigInt(exactAmountMicros);
    if (total !== expected) {
      return paymentFail(
        422,
        "exact_amount_mismatch",
        `Received ${formatMicrosToUsdc(total)} USDC; expected exact checkout amount ${formatMicrosToUsdc(expected)} USDC.`,
        {
          amountMicros: total.toString(),
          expectedAmountMicros: expected.toString(),
          amountUsdc: formatMicrosToUsdc(total),
          expectedAmountUsdc: formatMicrosToUsdc(expected)
        }
      );
    }
  } else if (total < MIN_PASS_RAW) {
    return paymentFail(
      402,
      "insufficient_amount",
      `Received ${formatUsdcRaw(total)} USDC; the minimum pass is 9 USDC ($9 / 7 days).`,
      { amountUsdc: Number(total) / 10 ** USDC_DECIMALS, requiredUsdc: 9 }
    );
  }

  if (expectedPayer && matchedPayerTotal !== total) {
    return paymentFail(
      422,
      "payer_mismatch",
      "Base USDC sender does not match the checkout payerAddress.",
      { expectedPayer, observedSenders: Array.from(senders) }
    );
  }

  const requireTimestamp =
    (minTimestamp !== null && minTimestamp !== undefined) ||
    (maxTimestamp !== null && maxTimestamp !== undefined);
  let timestamp = 0;
  try {
    const block = await rpcFirst(
      BASE_RPCS,
      "eth_getBlockByNumber",
      [receipt.blockNumber, false],
      fetchImpl
    );
    if (block?.timestamp) timestamp = Number(BigInt(block.timestamp));
  } catch {
    timestamp = 0;
  }
  if (requireTimestamp && !timestamp) {
    return paymentFail(
      502,
      "block_timestamp_unavailable",
      "Could not verify Base block timestamp for checkout window. Try again shortly."
    );
  }
  if (timestamp) {
    if (minTimestamp !== null && minTimestamp !== undefined && timestamp < minTimestamp) {
      return paymentFail(
        422,
        "tx_predates_checkout",
        "Transaction predates this checkout session. Generate a checkout first, then send USDC.",
        { timestamp, minTimestamp }
      );
    }
    if (maxTimestamp !== null && maxTimestamp !== undefined && timestamp > maxTimestamp) {
      return paymentFail(
        422,
        "tx_after_checkout_expiry",
        "Transaction occurred after this checkout session expired.",
        { timestamp, maxTimestamp }
      );
    }
    if (!requireTimestamp) {
      const age = now - timestamp;
      if (age > TX_MAX_AGE_SECONDS) {
        return paymentFail(
          422,
          "tx_too_old",
          "This transaction is older than 30 days and cannot activate a new pass."
        );
      }
      if (age < -300) {
        return paymentFail(422, "tx_in_future", "Transaction timestamp is in the future.");
      }
    }
  }

  return {
    ok: true,
    chain: "base",
    txHash: txHash.toLowerCase(),
    amountUsdc: Number(total) / 10 ** USDC_DECIMALS,
    amountRaw: total.toString(),
    amountMicros: Number(total),
    payerAddress: expectedPayer || Array.from(senders)[0] || null,
    blockNumber: receipt.blockNumber,
    timestamp: timestamp || null
  };
}

export async function verifySolanaPayment(
  signature,
  {
    exactAmountMicros = null,
    minTimestamp = null,
    maxTimestamp = null,
    payerAddress = null,
    now = nowSec(),
    fetchImpl = null
  } = {}
) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) {
    return paymentFail(
      400,
      "invalid_tx_hash",
      "Solana signature must be base58 and 64–88 characters long."
    );
  }

  let tx;
  try {
    tx = await rpcFirst(
      SOL_RPCS,
      "getTransaction",
      [
        signature,
        {
          encoding: "jsonParsed",
          maxSupportedTransactionVersion: 0,
          commitment: "confirmed"
        }
      ],
      fetchImpl
    );
  } catch {
    return paymentFail(
      502,
      "rpc_unavailable",
      "Solana RPC is unavailable right now. Try again in a moment."
    );
  }
  if (!tx) {
    return paymentFail(404, "tx_not_found", "Transaction not found on Solana mainnet.");
  }
  if (tx.meta?.err) {
    return paymentFail(422, "tx_failed", "This transaction failed on-chain.");
  }

  const pre = Array.isArray(tx.meta?.preTokenBalances) ? tx.meta.preTokenBalances : [];
  const post = Array.isArray(tx.meta?.postTokenBalances) ? tx.meta.postTokenBalances : [];
  const balanceByOwner = (balances) => {
    const map = new Map();
    for (const balance of balances) {
      if (String(balance.mint || "") !== USDC_SOL) continue;
      const owner = String(balance.owner || "");
      if (!owner) continue;
      const rawStr = String(balance.uiTokenAmount?.amount ?? "0").trim();
      if (!/^\d+$/.test(rawStr)) continue;
      map.set(owner, (map.get(owner) || 0n) + BigInt(rawStr));
    }
    return map;
  };

  const preByOwner = balanceByOwner(pre);
  const postByOwner = balanceByOwner(post);
  const delta = (postByOwner.get(PAY_SOL) || 0n) - (preByOwner.get(PAY_SOL) || 0n);
  if (delta <= 0n) {
    return paymentFail(
      422,
      "wrong_recipient",
      "No positive USDC balance delta to the LoopGuard Solana payTo address was found."
    );
  }
  if (exactAmountMicros !== null && exactAmountMicros !== undefined) {
    const expected = BigInt(exactAmountMicros);
    if (delta !== expected) {
      return paymentFail(
        422,
        "exact_amount_mismatch",
        `Received ${formatMicrosToUsdc(delta)} USDC; expected exact checkout amount ${formatMicrosToUsdc(expected)} USDC.`,
        {
          amountMicros: delta.toString(),
          expectedAmountMicros: expected.toString(),
          amountUsdc: formatMicrosToUsdc(delta),
          expectedAmountUsdc: formatMicrosToUsdc(expected)
        }
      );
    }
  } else if (delta < MIN_PASS_RAW) {
    return paymentFail(
      402,
      "insufficient_amount",
      `Received ${formatUsdcRaw(delta)} USDC; the minimum pass is 9 USDC ($9 / 7 days).`,
      { amountUsdc: Number(delta) / 10 ** USDC_DECIMALS, requiredUsdc: 9 }
    );
  }

  const negativeDeltaOwners = new Set();
  for (const owner of new Set([...preByOwner.keys(), ...postByOwner.keys()])) {
    if (owner === PAY_SOL) continue;
    if ((postByOwner.get(owner) || 0n) - (preByOwner.get(owner) || 0n) < 0n) {
      negativeDeltaOwners.add(owner);
    }
  }
  const firstKey = tx.transaction?.message?.accountKeys?.[0];
  const feePayer =
    typeof firstKey === "string"
      ? firstKey
      : firstKey && typeof firstKey.pubkey === "string"
        ? firstKey.pubkey
        : null;

  const expectedPayer = payerAddress ? String(payerAddress).trim() : null;
  if (expectedPayer) {
    const payerMatched = negativeDeltaOwners.has(expectedPayer) || feePayer === expectedPayer;
    if (!payerMatched) {
      return paymentFail(
        422,
        "payer_mismatch",
        "Solana transaction payer does not match the checkout payerAddress.",
        {
          expectedPayer,
          feePayer,
          negativeDeltaOwners: Array.from(negativeDeltaOwners)
        }
      );
    }
  }

  const requireTimestamp =
    (minTimestamp !== null && minTimestamp !== undefined) ||
    (maxTimestamp !== null && maxTimestamp !== undefined);
  const hasBlockTime =
    typeof tx.blockTime === "number" && Number.isFinite(tx.blockTime) && tx.blockTime > 0;
  const timestamp = hasBlockTime ? Math.floor(tx.blockTime) : 0;
  if (requireTimestamp && !hasBlockTime) {
    return paymentFail(
      502,
      "block_timestamp_unavailable",
      "Solana transaction blockTime is unavailable; cannot verify checkout window."
    );
  }
  if (hasBlockTime) {
    if (minTimestamp !== null && minTimestamp !== undefined && timestamp < minTimestamp) {
      return paymentFail(
        422,
        "tx_predates_checkout",
        "Transaction predates this checkout session. Generate a checkout first, then send USDC.",
        { timestamp, minTimestamp }
      );
    }
    if (maxTimestamp !== null && maxTimestamp !== undefined && timestamp > maxTimestamp) {
      return paymentFail(
        422,
        "tx_after_checkout_expiry",
        "Transaction occurred after this checkout session expired.",
        { timestamp, maxTimestamp }
      );
    }
    if (!requireTimestamp) {
      const age = now - timestamp;
      if (age > TX_MAX_AGE_SECONDS) {
        return paymentFail(
          422,
          "tx_too_old",
          "This transaction is older than 30 days and cannot activate a new pass."
        );
      }
      if (age < -300) {
        return paymentFail(422, "tx_in_future", "Transaction timestamp is in the future.");
      }
    }
  }

  return {
    ok: true,
    chain: "solana",
    txHash: signature,
    amountUsdc: Number(delta) / 10 ** USDC_DECIMALS,
    amountRaw: delta.toString(),
    amountMicros: Number(delta),
    payerAddress: expectedPayer || Array.from(negativeDeltaOwners)[0] || feePayer || null,
    slot: tx.slot ?? null,
    timestamp: timestamp || null
  };
}

async function handleCheckout(request, env) {
  const secret = getCheckoutSecret(env);
  if (!secret) {
    return errorResponse(
      503,
      "signing_not_configured",
      "Checkout is not enabled on this deployment (missing PRO_HMAC_SECRET / SIGNING_SECRET)."
    );
  }
  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    return errorResponse(error.status || 400, error.code || "invalid_json", error.message);
  }

  const chain = String(body.chain || "").trim().toLowerCase();
  if (chain !== "base" && chain !== "solana") {
    return errorResponse(400, "invalid_chain", "chain must be 'base' or 'solana'.");
  }

  const planObj = resolvePlan(body.plan);
  if (!planObj) {
    return errorResponse(
      400,
      "invalid_plan",
      `plan must be one of: ${PLANS.map((p) => p.id).join(", ")}.`
    );
  }

  let cleanPayer = null;
  if (
    body.payerAddress !== undefined &&
    body.payerAddress !== null &&
    String(body.payerAddress).trim() !== ""
  ) {
    const rawPayer = String(body.payerAddress).trim();
    if (chain === "base") {
      if (!BASE_ADDRESS_RE.test(rawPayer)) {
        return errorResponse(
          400,
          "invalid_payer_address",
          "Base payerAddress must be 0x followed by 40 hex characters."
        );
      }
      cleanPayer = rawPayer.toLowerCase();
    } else {
      if (!SOLANA_ADDRESS_RE.test(rawPayer)) {
        return errorResponse(
          400,
          "invalid_payer_address",
          "Solana payerAddress must be a valid base58 address (32–44 characters)."
        );
      }
      cleanPayer = rawPayer;
    }
  }

  const now = nowSec();
  const exp = now + CHECKOUT_TTL_SECONDS;
  const exactAmountMicros = Number(planObj.raw) + randomMicroSuffix();
  const exactAmountUsdc = formatMicrosToUsdc(exactAmountMicros);
  const intentId = `pi_${randomHex(8)}`;
  const payload = {
    v: 1,
    id: intentId,
    chain,
    plan: planObj.id,
    exactAmountMicros,
    payerAddress: cleanPayer,
    iat: now,
    exp,
    n: randomHex(8)
  };
  const checkoutToken = await signCheckoutToken(payload, secret);

  return jsonResponse(
    {
      ok: true,
      checkoutToken,
      intentId,
      chain,
      plan: planObj.id,
      receiver: chain === "base" ? PAY_BASE : PAY_SOL,
      usdcContract: chain === "base" ? USDC_BASE : USDC_SOL,
      exactAmountMicros,
      exactAmountUsdc,
      payerAddress: cleanPayer,
      createdAt: new Date(now * 1000).toISOString(),
      expiresAt: new Date(exp * 1000).toISOString(),
      expiresAtUnix: exp
    },
    201,
    { "cache-control": "no-store" }
  );
}

async function handleActivate(request, env) {
  const checkoutSecret = getCheckoutSecret(env);
  const keySecret = getApiKeySecret(env);
  if (!checkoutSecret || !keySecret) {
    return errorResponse(
      503,
      "signing_not_configured",
      "Activation is not enabled on this deployment (missing PRO_HMAC_SECRET / SIGNING_SECRET)."
    );
  }
  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    return errorResponse(error.status || 400, error.code || "invalid_json", error.message);
  }

  const checkoutToken = typeof body.checkoutToken === "string" ? body.checkoutToken.trim() : "";
  if (!checkoutToken) {
    return errorResponse(
      400,
      "checkout_intent_required",
      "checkoutToken from POST /api/checkout is required. Generate a checkout amount first."
    );
  }

  const currentNow = nowSec();
  const verified = await verifyCheckoutToken(checkoutToken, checkoutSecret, currentNow);
  if (!verified.ok) {
    if (verified.reason === "expired") {
      return errorResponse(
        410,
        "intent_expired",
        "This checkout session has expired. Generate a new checkout via POST /api/checkout."
      );
    }
    return errorResponse(
      403,
      "invalid_checkout_token",
      "Invalid or tampered checkoutToken."
    );
  }

  const { payload: intent, plan: planObj } = verified;
  const chain = intent.chain;
  const requestedChain = String(body.chain || "").trim().toLowerCase();
  if (requestedChain && requestedChain !== chain) {
    return errorResponse(
      400,
      "chain_mismatch",
      `chain '${requestedChain}' does not match checkoutToken chain '${chain}'.`
    );
  }

  const txHash = String(body.txHash || body.signature || "").trim();
  if (!txHash) {
    return errorResponse(400, "missing_tx_hash", "Provide the USDC transfer txHash.");
  }
  if (chain === "base" && !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return errorResponse(
      400,
      "invalid_tx_hash",
      "Base transaction hash must be 0x followed by 64 hex characters."
    );
  }
  if (chain === "solana" && !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(txHash)) {
    return errorResponse(
      400,
      "invalid_tx_hash",
      "Solana signature must be base58 and 64–88 characters long."
    );
  }

  const replayKey = `tx:${chain}:${txHash.toLowerCase()}`;
  try {
    const seenRaw = await kvGet(env, replayKey);
    if (seenRaw) {
      return errorResponse(
        409,
        "tx_already_used",
        "This transaction has already been used to activate a LoopGuard key."
      );
    }
  } catch {
    return errorResponse(
      503,
      "replay_store_unavailable",
      "Replay protection store is temporarily unavailable. Try again shortly."
    );
  }

  const verifyOpts = {
    exactAmountMicros: intent.exactAmountMicros,
    minTimestamp: intent.iat - CHECKOUT_MIN_TS_SKEW_SECONDS,
    maxTimestamp: intent.exp + CHECKOUT_MAX_TS_GRACE_SECONDS,
    payerAddress: intent.payerAddress,
    now: currentNow
  };
  let proof;
  try {
    proof =
      chain === "base"
        ? await verifyBasePayment(txHash, verifyOpts)
        : await verifySolanaPayment(txHash, verifyOpts);
  } catch {
    return errorResponse(
      502,
      "verification_error",
      "Could not verify this transaction right now. Try again."
    );
  }
  if (!proof.ok) {
    return errorResponse(proof.status, proof.code, proof.message, proof.details);
  }

  const tier = planObj.id === "pro30" ? "pro" : "pass";
  const days = planObj.days;
  const plan = tier === "pro" ? "$25 / 30 days" : "$9 / 7 days";
  const issuedAt = nowSec();
  const expires = issuedAt + days * 86400;
  const expiresAt = new Date(expires * 1000).toISOString();
  const amountUsdc = Number(proof.amountUsdc.toFixed(6));
  const payload = {
    v: 1,
    t: tier,
    exp: expires,
    iat: issuedAt,
    chain,
    tx: txHash.toLowerCase(),
    amt: amountUsdc,
    pi: intent.id
  };
  const apiKey = await signKey(payload, keySecret);

  try {
    await kvPut(
      env,
      replayKey,
      {
        at: issuedAt,
        exp: expires,
        expiresAt,
        expiresInDays: days,
        intentId: intent.id,
        tier,
        plan,
        planId: planObj.id,
        exactAmountMicros: intent.exactAmountMicros,
        amountUsdc,
        chain,
        txHash: proof.txHash
      },
      { expirationTtl: TX_MAX_AGE_SECONDS }
    );
  } catch {
    return errorResponse(
      503,
      "replay_store_unavailable",
      "Could not persist replay protection record. Try again shortly."
    );
  }

  return jsonResponse(
    {
      ok: true,
      tier,
      plan,
      planId: planObj.id,
      intentId: intent.id,
      amountUsdc,
      exactAmountMicros: intent.exactAmountMicros,
      chain,
      txHash: proof.txHash,
      apiKey,
      expiresAt,
      expiresInDays: days,
      usage: {
        authorization: `Bearer ${apiKey}`,
        endpoints: [
          "GET /api/pro/yields",
          "GET /api/pro/alerts",
          "POST /api/pro/alerts",
          "POST /mcp"
        ]
      },
      replayProtection: true,
      replayed: false,
      note: "Store this key securely. It is stateless and valid until expiry."
    },
    200,
    { "cache-control": "no-store" }
  );
}

/* ------------------------------------------------------------------ */
/* x402 v2+v1 Pay-Per-Call Micro-Payment Endpoint & Discovery          */
/* ------------------------------------------------------------------ */

let x402FeePayerCache = { value: null, expiresAt: 0 };

export function resetX402FeePayerCache() {
  x402FeePayerCache = { value: null, expiresAt: 0 };
}

function x402Base64EncodeUtf8(text) {
  const bytes = new TextEncoder().encode(String(text));
  let binary = "";
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function x402Base64DecodeUtf8(value) {
  const binary = atob(String(value || "").trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function x402Base64Json(obj) {
  return x402Base64EncodeUtf8(JSON.stringify(obj));
}

function x402DecodeJsonBase64(raw) {
  return JSON.parse(x402Base64DecodeUtf8(raw));
}

async function x402FetchJson(url, init = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  try {
    const res = await globalThis.fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}

function extractX402SolanaFeePayer(supported) {
  const kinds = Array.isArray(supported?.kinds) ? supported.kinds : [];
  const v2 = kinds.find(
    (k) =>
      k &&
      k.x402Version === 2 &&
      k.scheme === "exact" &&
      k.network === X402_SOL_NETWORK_V2 &&
      typeof k.extra?.feePayer === "string" &&
      k.extra.feePayer.trim()
  );
  if (v2) return v2.extra.feePayer.trim();
  const v1 = kinds.find(
    (k) =>
      k &&
      k.x402Version === 1 &&
      k.scheme === "exact" &&
      k.network === X402_SOL_NETWORK_V1 &&
      typeof k.extra?.feePayer === "string" &&
      k.extra.feePayer.trim()
  );
  if (v1) return v1.extra.feePayer.trim();
  return null;
}

export async function getX402FeePayer(options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  if (!options.force && x402FeePayerCache.value && x402FeePayerCache.expiresAt > nowMs) {
    return { feePayer: x402FeePayerCache.value, source: "cache" };
  }
  const facilitator = String(options.facilitatorUrl || X402_FACILITATOR_URL).replace(/\/+$/, "");
  try {
    const res = await x402FetchJson(
      `${facilitator}/supported`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT
        }
      },
      5000
    );
    const feePayer = res.ok ? extractX402SolanaFeePayer(res.json) : null;
    if (feePayer) {
      x402FeePayerCache = { value: feePayer, expiresAt: nowMs + X402_FEE_PAYER_TTL_MS };
      return { feePayer, source: "live" };
    }
  } catch {
    // Fall through to cached or static fallback feePayer.
  }
  return {
    feePayer: x402FeePayerCache.value || X402_FALLBACK_FEE_PAYER,
    source: x402FeePayerCache.value ? "stale-cache" : "fallback"
  };
}

function x402LoopsDescription() {
  return "LoopGuard Pro Per-Call Dataset: full top-100 Pendle PT fixed-yield x Morpho Blue leveraged 3x/5x loop opportunities and top-40 lending utilization / liquidation-risk watch markets.";
}

function buildX402Accept(resourceUrl, feePayer, chain, version = 2) {
  const description = x402LoopsDescription();
  const atomic = X402_LOOPS_PRICE_ATOMIC;
  if (chain === "base") {
    if (version === 1) {
      return {
        scheme: "exact",
        network: X402_BASE_NETWORK_V1,
        maxAmountRequired: atomic,
        resource: resourceUrl,
        description,
        mimeType: "application/json",
        payTo: PAY_BASE,
        maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
        asset: USDC_BASE,
        extra: { ...X402_BASE_ASSET_EXTRA }
      };
    }
    return {
      scheme: "exact",
      network: X402_BASE_NETWORK_V2,
      amount: atomic,
      asset: USDC_BASE,
      payTo: PAY_BASE,
      maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
      extra: {
        ...X402_BASE_ASSET_EXTRA,
        mimeType: "application/json",
        resource: resourceUrl,
        description
      }
    };
  }
  if (version === 1) {
    return {
      scheme: "exact",
      network: X402_SOL_NETWORK_V1,
      maxAmountRequired: atomic,
      resource: resourceUrl,
      description,
      mimeType: "application/json",
      payTo: PAY_SOL,
      maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
      asset: USDC_SOL,
      extra: { feePayer }
    };
  }
  return {
    scheme: "exact",
    network: X402_SOL_NETWORK_V2,
    amount: atomic,
    asset: USDC_SOL,
    payTo: PAY_SOL,
    maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
    extra: {
      feePayer,
      mimeType: "application/json",
      resource: resourceUrl,
      description
    }
  };
}

function buildX402ChallengePayload(resourceUrl, feePayer) {
  const description = x402LoopsDescription();
  const baseAccept = buildX402Accept(resourceUrl, feePayer, "base", 2);
  const solanaAccept = buildX402Accept(resourceUrl, feePayer, "solana", 2);
  return {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: resourceUrl,
      description,
      mimeType: "application/json"
    },
    accepts: [baseAccept, solanaAccept],
    extensions: {
      bazaar: {
        info: {
          input: { type: "http", method: "GET", queryParams: { limit: "25" } },
          output: { type: "json", example: { tier: "pro", count: 25, loops: [{ market: "PT-sUSDe", lender: "Morpho Blue", maxSafeLeverage: 5.5, netApyPct: 19.2 }] } }
        },
        schema: {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            input: { type: "object", properties: { type: { const: "http" }, method: { enum: ["GET"] } }, required: ["type", "method"] },
            output: { type: "object", properties: { type: { const: "json" } }, required: ["type"] }
          },
          required: ["input"]
        }
      }
    }
  };
}

function normalizeX402PayloadNetwork(paymentPayload) {
  const raw = paymentPayload?.network ?? paymentPayload?.accepted?.network ?? null;
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  const lower = s.toLowerCase();
  if (lower === X402_BASE_NETWORK_V1 || lower === X402_BASE_NETWORK_V2) {
    return "base";
  }
  if (lower === X402_SOL_NETWORK_V1 || s === X402_SOL_NETWORK_V2) {
    return "solana";
  }
  return null;
}

function detectX402Version(headerName, paymentPayload) {
  if (paymentPayload?.x402Version === 1) return 1;
  if (paymentPayload?.x402Version === 2) return 2;
  return headerName === "X-PAYMENT" ? 1 : 2;
}

async function handleX402Discovery(request, env) {
  const reqUrl = new URL(request.url);
  const publicBase = (env?.PUBLIC_BASE_URL || reqUrl.origin || BASE_URL).replace(/\/+$/, "");
  const fee = await getX402FeePayer();
  const resourceUrl = `${publicBase}${X402_LOOPS_PATH}`;
  const description = x402LoopsDescription();
  const endpoint = {
    id: "loops",
    name: "LoopGuard Pro Loops & Liquidation-Risk Dataset (Per-Call)",
    method: "GET",
    url: resourceUrl,
    description,
    price: {
      amountAtomic: X402_LOOPS_PRICE_ATOMIC,
      amountUsd: X402_LOOPS_PRICE_USDC.toFixed(2),
      asset: "USDC",
      decimals: USDC_DECIMALS
    },
    accepts: [
      buildX402Accept(resourceUrl, fee.feePayer, "base", 2),
      buildX402Accept(resourceUrl, fee.feePayer, "solana", 2)
    ]
  };

  return jsonResponse(
    {
      version: 1,
      x402Version: 2,
      kind: "resource-server",
      service: SERVICE,
      name: "LoopGuard",
      serviceVersion: VERSION,
      description:
        "Pay-per-call x402 USDC micro-payment endpoint for the full LoopGuard Pro Pendle PT x Morpho Blue loop opportunity and liquidation-risk dataset ($0.01 per call) on Base Mainnet and Solana Mainnet.",
      facilitator: X402_FACILITATOR_URL,
      feePayer: fee.feePayer,
      scheme: "exact",
      maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
      networks: [X402_BASE_NETWORK_V2, X402_SOL_NETWORK_V2, X402_BASE_NETWORK_V1, X402_SOL_NETWORK_V1],
      payToByChain: {
        base: PAY_BASE,
        solana: PAY_SOL
      },
      assetsByChain: {
        base: USDC_BASE,
        solana: USDC_SOL
      },
      headers: {
        paymentSignature: "PAYMENT-SIGNATURE",
        legacyPayment: "X-PAYMENT",
        paymentRequired: "PAYMENT-REQUIRED",
        paymentResponse: "PAYMENT-RESPONSE",
        legacyPaymentResponse: "X-PAYMENT-RESPONSE"
      },
      resources: [resourceUrl],
      endpoints: [endpoint],
      instructions:
        "GET /api/x402/loops without a PAYMENT-SIGNATURE header to receive HTTP 402 + base64 PAYMENT-REQUIRED challenge. Sign the Base (eip155:8453) or Solana (solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp) USDC payment and retry with PAYMENT-SIGNATURE to receive the full Pro loop and liquidation-risk dataset in one atomic request."
    },
    200,
    {
      "cache-control": "public, max-age=300"
    }
  );
}

async function handleX402Loops(request, env) {
  const reqUrl = new URL(request.url);
  const publicBase = (env?.PUBLIC_BASE_URL || reqUrl.origin || BASE_URL).replace(/\/+$/, "");
  const resourceUrl = `${publicBase}${X402_LOOPS_PATH}`;
  const facilitator = X402_FACILITATOR_URL;
  const sigHeader = request.headers.get("PAYMENT-SIGNATURE");
  const legacyHeader = request.headers.get("X-PAYMENT");
  const rawPayment = sigHeader || legacyHeader;
  const fee = await getX402FeePayer();

  if (!rawPayment || request.method === "HEAD") {
    const challenge = buildX402ChallengePayload(resourceUrl, fee.feePayer);
    const res = jsonResponse(challenge, 402, {
      "PAYMENT-REQUIRED": x402Base64Json(challenge),
      "cache-control": "no-store"
    });
    return request.method === "HEAD" ? new Response(null, { status: 402, headers: res.headers }) : res;
  }

  let paymentPayload;
  try {
    paymentPayload = x402DecodeJsonBase64(rawPayment);
  } catch {
    return errorResponse(
      402,
      "invalid_payment_payload",
      "Malformed payment header: expected base64-encoded JSON."
    );
  }
  if (!paymentPayload || typeof paymentPayload !== "object" || Array.isArray(paymentPayload)) {
    return errorResponse(
      402,
      "invalid_payment_payload",
      "Malformed payment payload: expected a JSON object."
    );
  }

  const chain = normalizeX402PayloadNetwork(paymentPayload);
  if (!chain) {
    return errorResponse(
      402,
      "unsupported_network",
      `Unsupported payment network. Expected Base (${X402_BASE_NETWORK_V2}) or Solana (${X402_SOL_NETWORK_V2}).`
    );
  }

  const version = detectX402Version(sigHeader ? "PAYMENT-SIGNATURE" : "X-PAYMENT", paymentPayload);
  const paymentRequirements = buildX402Accept(resourceUrl, fee.feePayer, chain, version);

  let verify;
  try {
    verify = await x402FetchJson(
      `${facilitator}/verify`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": USER_AGENT
        },
        body: JSON.stringify({
          x402Version: version,
          paymentPayload,
          paymentRequirements
        })
      },
      10000
    );
  } catch (err) {
    return errorResponse(
      402,
      "payment_verification_failed",
      `Facilitator verify failed: ${err?.message || "network error"}`
    );
  }

  if (!verify.ok || !verify.json || verify.json.isValid !== true) {
    const reason =
      verify.json?.invalidReason ||
      verify.json?.error ||
      `Facilitator verify returned HTTP ${verify.status}`;
    return errorResponse(402, "payment_verification_failed", `Payment verification failed: ${reason}`, {
      invalidReason: reason
    });
  }

  // Fetch the live dataset before settlement so an upstream outage never charges the caller.
  let snapshot;
  try {
    snapshot = await getSnapshot(env, { allowStale: false, persist: false });
  } catch (error) {
    return errorResponse(
      502,
      "upstream_unavailable",
      "Public Pendle v2 / Morpho Blue APIs are temporarily unavailable. Try again shortly.",
      { detail: String(error?.message || error) }
    );
  }

  let settle;
  try {
    settle = await x402FetchJson(
      `${facilitator}/settle`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": USER_AGENT
        },
        body: JSON.stringify({
          x402Version: version,
          paymentPayload,
          paymentRequirements
        })
      },
      12000
    );
  } catch (err) {
    return errorResponse(
      402,
      "payment_settlement_failed",
      `Facilitator settle failed: ${err?.message || "network error"}`
    );
  }

  const rawTxHash = String(settle.json?.transaction || settle.json?.txHash || "").trim();
  if (!settle.ok || !settle.json || settle.json.success !== true || !rawTxHash) {
    const reason =
      settle.json?.errorReason ||
      settle.json?.error ||
      (!rawTxHash
        ? "missing_settlement_tx_hash"
        : `Facilitator settle returned HTTP ${settle.status}`);
    return errorResponse(402, "payment_settlement_failed", `Payment settlement failed: ${reason}`, {
      settlementFailure: reason
    });
  }

  const normalizedTxHash = chain === "base" ? rawTxHash.toLowerCase() : rawTxHash;
  const replayKey = `${X402_REPLAY_PREFIX}${chain}:${normalizedTxHash}`;

  let seen;
  try {
    seen = await kvGet(env, replayKey);
  } catch {
    return errorResponse(
      503,
      "replay_store_unavailable",
      "Replay protection store is temporarily unavailable. Try again shortly."
    );
  }
  if (seen) {
    return errorResponse(
      409,
      "tx_already_used",
      "This settled transaction has already been redeemed."
    );
  }

  const now = nowSec();
  try {
    await kvPut(
      env,
      replayKey,
      {
        at: now,
        chain,
        txHash: normalizedTxHash,
        resource: resourceUrl,
        amountAtomic: X402_LOOPS_PRICE_ATOMIC,
        version
      },
      { expirationTtl: TX_MAX_AGE_SECONDS }
    );
  } catch {
    return errorResponse(
      503,
      "replay_store_unavailable",
      "Could not persist replay protection record. Try again shortly."
    );
  }

  const sp = reqUrl.searchParams;
  const chainFilter = String(sp.get("chain") || "all").trim().toLowerCase();
  const minLiqParam = sp.get("minLiquidityUsd");
  const minLiquidityUsd =
    minLiqParam !== null && minLiqParam !== "" && Number.isFinite(Number(minLiqParam))
      ? Math.max(0, Number(minLiqParam))
      : DEFAULT_MIN_LIQUIDITY_USD;
  const minApyParam = sp.get("minApy");
  const minApy =
    minApyParam !== null && minApyParam !== "" && Number.isFinite(Number(minApyParam))
      ? Number(minApyParam)
      : -999;
  const minLoop3x = sp.get("minLoop3x");
  const risk = String(sp.get("risk") || "all").trim().toUpperCase();
  const directOnly = boolParam(sp.get("directOnly"));
  const search = String(sp.get("search") || sp.get("q") || "").trim();

  const filtered = filterYields(snapshot.yields, {
    chain: chainFilter,
    minLiquidityUsd,
    minApy,
    minLoop3x,
    risk,
    directOnly,
    search
  });
  const limit = intParam(sp.get("limit"), 100, 1, 100);
  const slice = filtered.slice(0, limit);
  const utilPool =
    chainFilter && chainFilter !== "all"
      ? snapshot.utilizationRisks.filter((m) => m.chain === chainFilter)
      : snapshot.utilizationRisks;
  const utilizationWatch = utilPool.slice(0, 40);

  const receiptNetwork =
    chain === "base"
      ? version === 1
        ? X402_BASE_NETWORK_V1
        : X402_BASE_NETWORK_V2
      : version === 1
        ? X402_SOL_NETWORK_V1
        : X402_SOL_NETWORK_V2;
  const payer = settle.json.payer || paymentPayload?.payload?.payer || null;
  const receipt = {
    success: true,
    x402Version: version,
    network: receiptNetwork,
    transaction: normalizedTxHash,
    payer,
    amount: X402_LOOPS_PRICE_ATOMIC,
    asset: chain === "base" ? USDC_BASE : USDC_SOL,
    payTo: chain === "base" ? PAY_BASE : PAY_SOL,
    settledAt: new Date(now * 1000).toISOString()
  };
  const receiptHeader = x402Base64Json(receipt);
  const responseHeaders = {
    "PAYMENT-RESPONSE": receiptHeader,
    "cache-control": "no-store"
  };
  if (version === 1 || legacyHeader) {
    responseHeaders["X-PAYMENT-RESPONSE"] = receiptHeader;
  }

  if (String(sp.get("format") || "").toLowerCase() === "csv") {
    return csvResponse(slice, responseHeaders);
  }

  const response = {
    ok: true,
    tier: "pro",
    access: "x402",
    paymentMethod: "x402",
    payment: {
      version,
      chain,
      network: receiptNetwork,
      transaction: normalizedTxHash,
      payer,
      amountAtomic: X402_LOOPS_PRICE_ATOMIC,
      amountUsdc: X402_LOOPS_PRICE_USDC,
      asset: receipt.asset,
      payTo: receipt.payTo
    },
    fetchedAt: snapshot.fetchedAt,
    chainsLive: snapshot.chainsLive,
    chainHealth: snapshot.chainHealth,
    stats: snapshot.stats,
    model: snapshot.model,
    benchmarks: snapshot.benchmarks,
    filters: {
      chain: chainFilter,
      minLiquidityUsd,
      ...(minApy > -999 ? { minApy } : {}),
      ...(minLoop3x !== null && minLoop3x !== "" ? { minLoop3x: Number(minLoop3x) } : {}),
      ...(risk && risk !== "ALL" ? { risk } : {}),
      ...(directOnly ? { directOnly: true } : {}),
      ...(search ? { search } : {})
    },
    totalMatched: filtered.length,
    count: slice.length,
    yields: slice,
    utilizationWatchCount: utilPool.length,
    utilizationWatch
  };

  return jsonResponse(response, 200, responseHeaders);
}

/* ------------------------------------------------------------------ */
/* Real-Time Push Alerts (Discord Webhooks + Telegram + Cron Dedup)    */
/* ------------------------------------------------------------------ */

const DISCORD_WEBHOOK_RE =
  /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;
const TELEGRAM_CHAT_ID_RE = /^(?:-?\d{5,20}|@[A-Za-z0-9_]{5,32})$/;
const ALERT_SUB_PREFIX = "alert:sub:";
const ALERT_SEEN_PREFIX = "seen:";
const PUBLIC_SEEN_PREFIX = "seen:public:";
const PUBLIC_CHANNEL_LAST_TS_KEY = "public_channel_last_ts";
const SEEN_TTL_SECONDS = 6 * 3600;
const PUBLIC_CHANNEL_COOLDOWN_SECONDS = 3600;
const MAX_ALERTS_PER_SUB_PER_TICK = 5;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function deriveSubId(apiKey) {
  return (await sha256Hex(apiKey)).slice(0, 16);
}

export function validateAlertInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, code: "invalid_payload", message: "Body must be a JSON object." };
  }

  const discordWebhookUrl =
    body.discordWebhookUrl === undefined || body.discordWebhookUrl === null
      ? ""
      : String(body.discordWebhookUrl).trim();
  const telegramChatId =
    body.telegramChatId === undefined || body.telegramChatId === null
      ? ""
      : String(body.telegramChatId).trim();

  if (discordWebhookUrl && !DISCORD_WEBHOOK_RE.test(discordWebhookUrl)) {
    return {
      ok: false,
      status: 400,
      code: "invalid_webhook_url",
      message:
        "discordWebhookUrl must match https://discord.com/api/webhooks/<id>/<token> (or discordapp.com)."
    };
  }

  if (telegramChatId && !TELEGRAM_CHAT_ID_RE.test(telegramChatId)) {
    return {
      ok: false,
      status: 400,
      code: "invalid_telegram_chat_id",
      message: "telegramChatId must be a numeric Telegram chat ID or @channel username."
    };
  }

  const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
  if (!discordWebhookUrl && !telegramChatId) {
    return {
      ok: false,
      status: 400,
      code: "missing_destination",
      message: "Provide at least one alert destination: discordWebhookUrl or telegramChatId."
    };
  }

  const minLoopAprRaw =
    body.minLoopApr === undefined || body.minLoopApr === "" ? 20 : Number(body.minLoopApr);
  if (!Number.isFinite(minLoopAprRaw) || minLoopAprRaw < 0 || minLoopAprRaw > 500) {
    return {
      ok: false,
      status: 400,
      code: "invalid_min_loop_apr",
      message: "minLoopApr must be a number between 0 and 500."
    };
  }

  const minUtilizationRaw =
    body.minUtilization === undefined || body.minUtilization === ""
      ? UTILIZATION_DANGER_PCT
      : Number(body.minUtilization);
  if (!Number.isFinite(minUtilizationRaw) || minUtilizationRaw < 50 || minUtilizationRaw > 100) {
    return {
      ok: false,
      status: 400,
      code: "invalid_min_utilization",
      message: "minUtilization must be a number between 50 and 100."
    };
  }

  const minLiquidityRaw =
    body.minLiquidityUsd === undefined || body.minLiquidityUsd === ""
      ? DEFAULT_MIN_LIQUIDITY_USD
      : Number(body.minLiquidityUsd);
  if (!Number.isFinite(minLiquidityRaw) || minLiquidityRaw < 0) {
    return {
      ok: false,
      status: 400,
      code: "invalid_min_liquidity",
      message: "minLiquidityUsd must be a non-negative number."
    };
  }

  const chainRaw =
    body.chain === undefined || body.chain === null || body.chain === ""
      ? "all"
      : String(body.chain).trim().toLowerCase();
  if (chainRaw !== "all" && !CHAINS[chainRaw]) {
    return {
      ok: false,
      status: 400,
      code: "invalid_chain",
      message: "chain must be 'all', 'ethereum', 'base', or 'arbitrum'."
    };
  }

  const alertOnInversion =
    body.alertOnInversion === undefined ? true : Boolean(body.alertOnInversion);
  const alertOnUtilization =
    body.alertOnUtilization === undefined ? true : Boolean(body.alertOnUtilization);
  const poolFilter =
    body.pool === undefined || body.pool === null
      ? ""
      : String(body.pool).trim().toUpperCase().slice(0, 24);

  return {
    ok: true,
    config: {
      discordWebhookUrl: discordWebhookUrl || null,
      telegramChatId: telegramChatId || null,
      chain: chainRaw,
      minLoopApr: round2(minLoopAprRaw),
      minUtilization: round2(minUtilizationRaw),
      minLiquidityUsd: Math.round(minLiquidityRaw),
      alertOnInversion,
      alertOnUtilization,
      pool: poolFilter,
      enabled
    }
  };
}

export function collectMatchingAlerts(snapshot, sub) {
  if (!sub || sub.enabled === false) return [];
  const matches = [];
  const chainFilter = sub.chain && sub.chain !== "all" ? sub.chain : "";
  const poolFilter = sub.pool ? String(sub.pool).trim().toUpperCase() : "";
  const minLiq = Number.isFinite(Number(sub.minLiquidityUsd))
    ? Number(sub.minLiquidityUsd)
    : DEFAULT_MIN_LIQUIDITY_USD;
  const minLoopApr = Number.isFinite(Number(sub.minLoopApr)) ? Number(sub.minLoopApr) : 20;
  const minUtil = Number.isFinite(Number(sub.minUtilization))
    ? Number(sub.minUtilization)
    : UTILIZATION_DANGER_PCT;

  // 1. Loop inversion alerts (highest priority risk)
  if (sub.alertOnInversion !== false) {
    for (const y of snapshot.yields || []) {
      if (chainFilter && y.chain !== chainFilter) continue;
      if (y.liquidityUsd < minLiq) continue;
      if (poolFilter && !y.name.toUpperCase().includes(poolFilter)) continue;
      if (y.isInverted) {
        matches.push({
          kind: "LOOP_INVERTED",
          dedupId: `inv:${y.id}`,
          chain: y.chain,
          chainLabel: y.chainLabel,
          title: `LOOP INVERTED · ${y.name} (${y.chainLabel})`,
          summary: `Borrow APY (${formatPct(y.borrowApy)}) exceeds PT Fixed APY (${formatPct(y.impliedApy)})`,
          impliedApy: y.impliedApy,
          borrowApy: y.borrowApy,
          loop3xNetApr: y.loop3xNetApr,
          liquidityUsd: y.liquidityUsd,
          utilizationPct: y.morphoUtilizationPct,
          daysToMaturity: y.daysToMaturity,
          riskLevel: "DANGER",
          url: y.pendleUrl
        });
      }
    }
  }

  // 2. Morpho lending utilization spike alerts
  if (sub.alertOnUtilization !== false) {
    for (const m of snapshot.utilizationRisks || []) {
      if (chainFilter && m.chain !== chainFilter) continue;
      if (m.supplyUsd < minLiq) continue;
      if (poolFilter && !m.pair.toUpperCase().includes(poolFilter)) continue;
      if (m.utilizationPct >= minUtil) {
        matches.push({
          kind: "UTILIZATION_SPIKE",
          dedupId: `util:${m.id}`,
          chain: m.chain,
          chainLabel: m.chainLabel,
          title: `UTILIZATION SPIKE · ${m.pair} (${m.chainLabel})`,
          summary: `Morpho utilization hit ${m.utilizationPct.toFixed(1)}% (borrow ${formatPct(m.borrowApy)}, liq ${formatUsd(m.liquidityUsd)})`,
          impliedApy: null,
          borrowApy: m.borrowApy,
          loop3xNetApr: null,
          liquidityUsd: m.supplyUsd,
          utilizationPct: m.utilizationPct,
          daysToMaturity: null,
          riskLevel: "DANGER",
          url: m.morphoUrl
        });
      }
    }
  }

  // 3. High-APY Pendle PT leveraged loop alerts
  for (const y of snapshot.yields || []) {
    if (chainFilter && y.chain !== chainFilter) continue;
    if (y.liquidityUsd < minLiq) continue;
    if (poolFilter && !y.name.toUpperCase().includes(poolFilter)) continue;
    if (!y.isInverted && y.loop3xNetApr >= minLoopApr) {
      matches.push({
        kind: "HIGH_PT_LOOP",
        dedupId: `loop:${y.id}`,
        chain: y.chain,
        chainLabel: y.chainLabel,
        title: `PT LOOP · ${y.name} (${y.chainLabel}) · ${formatPct(y.loop3xNetApr)} 3× Net`,
        summary: `PT Fixed ${formatPct(y.impliedApy)} vs ${y.borrowAsset} Borrow ${formatPct(y.borrowApy)} (${y.daysToMaturity.toFixed(0)}d left)`,
        impliedApy: y.impliedApy,
        borrowApy: y.borrowApy,
        loop3xNetApr: y.loop3xNetApr,
        liquidityUsd: y.liquidityUsd,
        utilizationPct: y.morphoUtilizationPct,
        daysToMaturity: y.daysToMaturity,
        riskLevel: y.riskLevel,
        url: y.pendleUrl
      });
    }
  }

  return matches;
}

function embedColorForAlert(alertItem) {
  if (alertItem.kind === "LOOP_INVERTED" || alertItem.kind === "UTILIZATION_SPIKE") {
    return 0xfb7185; // crimson danger
  }
  if (alertItem.riskLevel === "WATCH") return 0xf59e0b; // amber watch
  return 0x2dd4bf; // precision teal
}

export function formatDiscordEmbed(alertItem, { isTest = false, baseUrl = BASE_URL } = {}) {
  const prefix = isTest ? "[TEST] " : "";
  const fields = [];
  if (alertItem.impliedApy !== null && alertItem.impliedApy !== undefined) {
    fields.push({
      name: "PT Fixed / Borrow APY",
      value: `**${formatPct(alertItem.impliedApy)}** / ${formatPct(alertItem.borrowApy)}`,
      inline: true
    });
  } else {
    fields.push({
      name: "Borrow APY / Utilization",
      value: `**${formatPct(alertItem.borrowApy)}** · **${Number(alertItem.utilizationPct || 0).toFixed(1)}%**`,
      inline: true
    });
  }
  if (alertItem.loop3xNetApr !== null && alertItem.loop3xNetApr !== undefined) {
    fields.push({
      name: "Est. 3× Loop Net APR",
      value: `**${formatSignedPct(alertItem.loop3xNetApr)}**`,
      inline: true
    });
  }
  fields.push({
    name: "Liquidity / Risk",
    value: `${formatUsd(alertItem.liquidityUsd)} · **${alertItem.riskLevel}**`,
    inline: true
  });

  return {
    username: "LoopGuard Alerts",
    embeds: [
      {
        title: `${prefix}${alertItem.title}`,
        url: baseUrl,
        description: `${alertItem.summary}\n[Open LoopGuard Desk](${baseUrl})`,
        color: embedColorForAlert(alertItem),
        fields,
        footer: {
          text: "LoopGuard · Read-only Pendle PT & Morpho risk analytics · Not financial advice"
        },
        timestamp: new Date().toISOString()
      }
    ]
  };
}

export function formatTelegramHtml(alertItem, { isTest = false, publicChannel = false, baseUrl = BASE_URL } = {}) {
  const prefix = isTest ? "[TEST] " : "";
  const cta = publicChannel
    ? `\n\n<a href="${escapeHtml(baseUrl)}">Unlock Pro 5-min PT & utilization alerts ($9/7d USDC) → LoopGuard</a>`
    : `\n<a href="${escapeHtml(baseUrl)}">Open LoopGuard Desk</a>`;
  const loopLine =
    alertItem.loop3xNetApr !== null && alertItem.loop3xNetApr !== undefined
      ? `Est. 3× Loop Net: <b>${escapeHtml(formatSignedPct(alertItem.loop3xNetApr))}</b> · `
      : "";
  const utilLine =
    alertItem.utilizationPct !== null && alertItem.utilizationPct !== undefined
      ? `Util: <b>${Number(alertItem.utilizationPct).toFixed(1)}%</b> · `
      : "";

  return (
    `<b>${escapeHtml(prefix)}${escapeHtml(alertItem.title)}</b>\n` +
    `${escapeHtml(alertItem.summary)}\n` +
    `${loopLine}${utilLine}Depth: <b>${escapeHtml(formatUsd(alertItem.liquidityUsd))}</b> · Risk: <b>${escapeHtml(alertItem.riskLevel)}</b>` +
    cta
  );
}

async function sendDiscordWebhook(webhookUrl, alertItem, { isTest = false, baseUrl = BASE_URL } = {}) {
  if (!DISCORD_WEBHOOK_RE.test(webhookUrl)) {
    return { channel: "discord", delivered: false, httpStatus: null, error: "blocked_webhook_url" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await globalThis.fetch(webhookUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": USER_AGENT
      },
      body: JSON.stringify(formatDiscordEmbed(alertItem, { isTest, baseUrl })),
      signal: controller.signal
    });
    return {
      channel: "discord",
      delivered: res.ok,
      httpStatus: res.status,
      ...(res.ok ? {} : { error: `Discord HTTP ${res.status}` })
    };
  } catch (error) {
    return {
      channel: "discord",
      delivered: false,
      httpStatus: null,
      error: String(error?.message || error).slice(0, 160)
    };
  } finally {
    clearTimeout(timer);
  }
}

async function sendTelegramMessage(botToken, chatId, html) {
  if (!botToken) {
    return {
      channel: "telegram",
      delivered: false,
      httpStatus: null,
      error: "telegram_bot_not_configured"
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await globalThis.fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": USER_AGENT
      },
      body: JSON.stringify({
        chat_id: chatId,
        text: html,
        parse_mode: "HTML",
        disable_web_page_preview: true
      }),
      signal: controller.signal
    });
    return {
      channel: "telegram",
      delivered: res.ok,
      httpStatus: res.status,
      ...(res.ok ? {} : { error: `Telegram HTTP ${res.status}` })
    };
  } catch (error) {
    return {
      channel: "telegram",
      delivered: false,
      httpStatus: null,
      error: String(error?.message || error).slice(0, 160)
    };
  } finally {
    clearTimeout(timer);
  }
}

async function dispatchAlertToSubscriber(sub, alertItem, env, { isTest = false } = {}) {
  const baseUrl = env.PUBLIC_BASE_URL || BASE_URL;
  const results = [];
  if (sub.discordWebhookUrl) {
    results.push(await sendDiscordWebhook(sub.discordWebhookUrl, alertItem, { isTest, baseUrl }));
  }
  if (sub.telegramChatId) {
    const html = formatTelegramHtml(alertItem, { isTest, publicChannel: false, baseUrl });
    results.push(await sendTelegramMessage(env.LOOPGUARD_TG_BOT_TOKEN, sub.telegramChatId, html));
  }
  return results;
}

async function handleGetProAlerts(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);

  const subId = await deriveSubId(auth.key);
  const raw = await kvGet(env, `${ALERT_SUB_PREFIX}${subId}`);
  let alert = null;
  if (raw) {
    try {
      alert = JSON.parse(raw);
    } catch {
      alert = null;
    }
  }
  return jsonResponse({
    ok: true,
    subId,
    configured: Boolean(alert),
    storage: storageMode(env),
    telegramBotAvailable: Boolean(env.LOOPGUARD_TG_BOT_TOKEN),
    expiresAt: new Date(auth.payload.exp * 1000).toISOString(),
    alert
  });
}

async function handleSaveProAlerts(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);

  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    return errorResponse(error.status || 400, error.code || "invalid_json", error.message);
  }

  const validated = validateAlertInput(body);
  if (!validated.ok) {
    return errorResponse(validated.status, validated.code, validated.message);
  }

  const subId = await deriveSubId(auth.key);
  const now = nowSec();
  const ttl = Math.max(60, auth.payload.exp - now);
  const record = {
    subId,
    ...validated.config,
    tier: auth.payload.t,
    exp: auth.payload.exp,
    updatedAt: now
  };
  await kvPut(env, `${ALERT_SUB_PREFIX}${subId}`, record, { expirationTtl: ttl });

  return jsonResponse({
    ok: true,
    subId,
    configured: true,
    storage: storageMode(env),
    telegramBotAvailable: Boolean(env.LOOPGUARD_TG_BOT_TOKEN),
    expiresAt: new Date(auth.payload.exp * 1000).toISOString(),
    alert: record
  });
}

async function handleDeleteProAlerts(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);

  const subId = await deriveSubId(auth.key);
  await kvDelete(env, `${ALERT_SUB_PREFIX}${subId}`);
  return jsonResponse({
    ok: true,
    subId,
    deleted: true,
    storage: storageMode(env)
  });
}

async function handleTestProAlerts(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);

  const subId = await deriveSubId(auth.key);
  const raw = await kvGet(env, `${ALERT_SUB_PREFIX}${subId}`);
  if (!raw) {
    return errorResponse(
      404,
      "alert_not_configured",
      "Save a Discord webhook URL or Telegram chat ID via POST /api/pro/alerts before sending a test alert."
    );
  }

  let sub;
  try {
    sub = JSON.parse(raw);
  } catch {
    return errorResponse(500, "corrupt_alert_config", "Stored alert config could not be read.");
  }

  const testItem = {
    kind: "HIGH_PT_LOOP",
    dedupId: `test:${subId}:${nowSec()}`,
    chain: "ethereum",
    chainLabel: "Ethereum",
    title: "PT LOOP · apyUSD (Ethereum) · 33.01% 3× Net",
    summary: "PT Fixed 16.15% vs apxUSD Borrow 7.72% · Morpho utilization 90.0% (kink watch)",
    impliedApy: 16.15,
    borrowApy: 7.72,
    loop3xNetApr: 33.01,
    liquidityUsd: 2_588_543,
    utilizationPct: 90.0,
    daysToMaturity: 60,
    riskLevel: "DANGER",
    url: BASE_URL
  };

  const results = await dispatchAlertToSubscriber(sub, testItem, env, { isTest: true });
  const delivered = results.some((r) => r.delivered);
  const primary = results.find((r) => r.delivered) || results[0] || { httpStatus: null };

  return jsonResponse(
    {
      ok: delivered,
      subId,
      delivered,
      httpStatus: primary.httpStatus ?? null,
      results
    },
    delivered ? 200 : 502
  );
}

export async function scheduled(event = {}, env = {}, ctx = {}) {
  const now = nowSec();
  const baseUrl = env.PUBLIC_BASE_URL || BASE_URL;
  const summary = {
    ok: true,
    now,
    storage: storageMode(env),
    subscribersChecked: 0,
    alertsSent: 0,
    alertsDeduped: 0,
    publicChannelPosted: false
  };

  let snapshot;
  try {
    snapshot = await loadSnapshot(env);
  } catch (error) {
    return {
      ...summary,
      ok: false,
      error: String(error?.message || error)
    };
  }

  const subKeys = await kvListKeys(env, ALERT_SUB_PREFIX);
  for (const key of subKeys) {
    const raw = await kvGet(env, key);
    if (!raw) continue;
    let sub;
    try {
      sub = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!sub || sub.enabled === false) continue;
    if (Number.isFinite(sub.exp) && sub.exp <= now) continue;

    summary.subscribersChecked += 1;
    const matches = collectMatchingAlerts(snapshot, sub);
    let sentForSub = 0;

    for (const item of matches) {
      if (sentForSub >= MAX_ALERTS_PER_SUB_PER_TICK) break;
      const dedupKey = `${ALERT_SEEN_PREFIX}${sub.subId}:${item.dedupId}`;
      if (await kvGet(env, dedupKey)) {
        summary.alertsDeduped += 1;
        continue;
      }

      const results = await dispatchAlertToSubscriber(sub, item, env, { isTest: false });
      if (results.some((r) => r.delivered)) {
        await kvPut(env, dedupKey, String(now), { expirationTtl: SEEN_TTL_SECONDS });
        summary.alertsSent += 1;
        sentForSub += 1;
      }
    }
  }

  // Optional public Telegram alpha funnel channel (<= 1 post per 60 min)
  if (env.LOOPGUARD_TG_BOT_TOKEN && env.PUBLIC_TG_CHANNEL_ID) {
    const lastTs = Number((await kvGet(env, PUBLIC_CHANNEL_LAST_TS_KEY)) || 0);
    if (now - lastTs >= PUBLIC_CHANNEL_COOLDOWN_SECONDS) {
      const topLoop = snapshot.yields.find(
        (y) => !y.isInverted && y.liquidityUsd >= 500_000 && y.loop3xNetApr >= 20
      );
      const topDangerUtil = snapshot.utilizationRisks.find(
        (m) => m.supplyUsd >= 1_000_000 && m.utilizationPct >= 90
      );
      const candidate = topLoop
        ? {
            kind: "HIGH_PT_LOOP",
            dedupId: `loop:${topLoop.id}`,
            title: `PT LOOP · ${topLoop.name} (${topLoop.chainLabel}) · ${formatPct(topLoop.loop3xNetApr)} 3× Net`,
            summary: `PT Fixed ${formatPct(topLoop.impliedApy)} vs ${topLoop.borrowAsset} Borrow ${formatPct(topLoop.borrowApy)} (${topLoop.daysToMaturity.toFixed(0)}d left)`,
            loop3xNetApr: topLoop.loop3xNetApr,
            liquidityUsd: topLoop.liquidityUsd,
            utilizationPct: topLoop.morphoUtilizationPct,
            riskLevel: topLoop.riskLevel
          }
        : topDangerUtil
          ? {
              kind: "UTILIZATION_SPIKE",
              dedupId: `util:${topDangerUtil.id}`,
              title: `UTILIZATION SPIKE · ${topDangerUtil.pair} (${topDangerUtil.chainLabel})`,
              summary: `Morpho utilization ${topDangerUtil.utilizationPct.toFixed(1)}% · Borrow ${formatPct(topDangerUtil.borrowApy)}`,
              loop3xNetApr: null,
              liquidityUsd: topDangerUtil.supplyUsd,
              utilizationPct: topDangerUtil.utilizationPct,
              riskLevel: "DANGER"
            }
          : null;

      if (candidate) {
        const pubSeenKey = `${PUBLIC_SEEN_PREFIX}${candidate.dedupId}`;
        if (!(await kvGet(env, pubSeenKey))) {
          const html = formatTelegramHtml(candidate, {
            isTest: false,
            publicChannel: true,
            baseUrl
          });
          const res = await sendTelegramMessage(
            env.LOOPGUARD_TG_BOT_TOKEN,
            env.PUBLIC_TG_CHANNEL_ID,
            html
          );
          if (res.delivered) {
            await kvPut(env, PUBLIC_CHANNEL_LAST_TS_KEY, String(now), {
              expirationTtl: PUBLIC_CHANNEL_COOLDOWN_SECONDS
            });
            await kvPut(env, pubSeenKey, String(now), { expirationTtl: SEEN_TTL_SECONDS });
            summary.publicChannelPosted = true;
          }
        }
      }
    }
  }

  return summary;
}

/* ------------------------------------------------------------------ */
/* Yield & Risk Feed Endpoints (Free top-12 & Pro top-100 + CSV)       */
/* ------------------------------------------------------------------ */

function intParam(value, fallback, min, max) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function boolParam(value) {
  return value === true || value === "true" || value === "1";
}

function csvCell(value) {
  const str = String(value ?? "");
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function csvResponse(yields, extraHeaders = {}) {
  const headers = [
    "chain",
    "pool",
    "expiry_date",
    "days_to_maturity",
    "pt_fixed_apy_pct",
    "underlying_apy_pct",
    "fixed_minus_underlying_pct",
    "borrow_apy_pct",
    "borrow_asset",
    "borrow_source",
    "loop_1x_spread_pct",
    "loop_3x_net_apr_pct",
    "loop_5x_net_apr_pct",
    "liquidity_usd",
    "morpho_utilization_pct",
    "morpho_lltv_pct",
    "risk_level",
    "risk_flags",
    "yield_score",
    "market_address",
    "pt_address"
  ];
  const lines = [headers.join(",")];
  for (const y of yields) {
    lines.push(
      [
        y.chain,
        y.name,
        y.expiryDate,
        y.daysToMaturity,
        y.impliedApy,
        y.underlyingApy,
        y.fixedMinusUnderlyingSpread,
        y.borrowApy,
        y.borrowAsset,
        y.borrowSource,
        y.loopSpread1x,
        y.loop3xNetApr,
        y.loop5xNetApr,
        y.liquidityUsd,
        y.morphoUtilizationPct ?? "",
        y.morphoLltvPct ?? "",
        y.riskLevel,
        (y.riskFlags || []).join("|"),
        y.yieldScore,
        y.marketAddress,
        y.ptAddress
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return new Response(`${lines.join("\n")}\n`, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="loopguard-pt-yields.csv"',
      "cache-control": "no-store",
      ...CORS,
      ...extraHeaders
    }
  });
}

async function handleYields(request, env, { pro = false } = {}) {
  let auth = null;
  if (pro) {
    auth = await authenticate(request, env);
    if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);
  }

  let snapshot;
  try {
    snapshot = await getSnapshot(env);
  } catch (error) {
    return errorResponse(
      502,
      "upstream_unavailable",
      "Public Pendle v2 / Morpho Blue APIs are temporarily unavailable. Try again shortly.",
      { detail: String(error?.message || error) }
    );
  }

  const url = new URL(request.url);
  const sp = url.searchParams;
  const chain = String(sp.get("chain") || "all").trim().toLowerCase();
  const minLiqParam = sp.get("minLiquidityUsd");
  const minLiquidityUsd =
    minLiqParam !== null && minLiqParam !== "" && Number.isFinite(Number(minLiqParam))
      ? Math.max(0, Number(minLiqParam))
      : DEFAULT_MIN_LIQUIDITY_USD;
  const minApyParam = sp.get("minApy");
  const minApy =
    minApyParam !== null && minApyParam !== "" && Number.isFinite(Number(minApyParam))
      ? Number(minApyParam)
      : -999;
  const minLoop3x = pro ? sp.get("minLoop3x") : null;
  const risk = String(sp.get("risk") || "all").trim().toUpperCase();
  const directOnly = boolParam(sp.get("directOnly"));
  const search = String(sp.get("search") || sp.get("q") || "").trim();

  const filtered = filterYields(snapshot.yields, {
    chain,
    minLiquidityUsd,
    minApy,
    minLoop3x,
    risk,
    directOnly,
    search
  });
  const limit = pro ? intParam(sp.get("limit"), 100, 1, 100) : intParam(sp.get("limit"), 12, 1, 12);
  const slice = filtered.slice(0, limit);

  if (pro && sp.get("format") === "csv") {
    return csvResponse(slice);
  }

  const utilPool =
    chain && chain !== "all"
      ? snapshot.utilizationRisks.filter((m) => m.chain === chain)
      : snapshot.utilizationRisks;
  const utilLimit = pro ? 40 : 8;
  const utilizationWatch = utilPool.slice(0, utilLimit);

  const response = {
    ok: true,
    tier: pro ? auth.payload.t : "free",
    stale: snapshot.stale === true,
    ...(snapshot.stale
      ? {
          staleAgeSeconds: snapshot.staleAgeSeconds,
          staleSource: snapshot.staleSource
        }
      : {}),
    fetchedAt: snapshot.fetchedAt,
    chainsLive: snapshot.chainsLive,
    chainHealth: snapshot.chainHealth,
    stats: snapshot.stats,
    model: snapshot.model,
    benchmarks: snapshot.benchmarks,
    filters: {
      chain,
      minLiquidityUsd,
      ...(minApy > -999 ? { minApy } : {}),
      ...(pro && minLoop3x !== null && minLoop3x !== "" ? { minLoop3x: Number(minLoop3x) } : {}),
      ...(risk && risk !== "ALL" ? { risk } : {}),
      ...(directOnly ? { directOnly: true } : {}),
      ...(search ? { search } : {})
    },
    totalMatched: filtered.length,
    count: slice.length,
    yields: slice,
    utilizationWatchCount: utilPool.length,
    utilizationWatch
  };

  if (pro) {
    response.key = {
      tier: auth.payload.t,
      expiresAt: new Date(auth.payload.exp * 1000).toISOString()
    };
  } else {
    response.upgrade = {
      message:
        "Pro unlocks up to 100 Pendle PT loop pools, full Morpho utilization matrix, CSV export, and 5-minute Discord/Telegram alerts.",
      plans: PLANS,
      checkoutEndpoint: "POST /api/checkout",
      activateEndpoint: "POST /api/activate"
    };
  }

  return jsonResponse(response, 200, {
    "cache-control": pro ? "no-store" : "public, max-age=20"
  });
}

/* ------------------------------------------------------------------ */
/* Streamable HTTP MCP 2025-03-26 Server (3 Tools)                     */
/* ------------------------------------------------------------------ */

const MCP_TOOLS = [
  {
    name: "get_pendle_pt_yields",
    description:
      "FREE: Returns top 12 live Pendle PT fixed-yield & leveraged 3x/5x loop opportunities across Ethereum, Base, and Arbitrum with implied fixed APY, underlying APY, Morpho borrow cost, liquidity, days to maturity, yieldScore, and risk flags.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          enum: ["all", "ethereum", "base", "arbitrum"],
          description: "Filter by chain (default 'all')."
        },
        minLiquidityUsd: {
          type: "number",
          description: "Minimum Pendle pool liquidity in USD (default 100000)."
        },
        minApy: {
          type: "number",
          description: "Minimum PT implied fixed APY %."
        },
        directOnly: {
          type: "boolean",
          description: "If true, only return PT pools with an exact direct Morpho Blue PT collateral market."
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 12,
          description: "Max pools to return (1–12, default 12)."
        }
      }
    }
  },
  {
    name: "get_lending_utilization_risks",
    description:
      "FREE: Returns live Morpho Blue lending markets on Ethereum, Base, and Arbitrum approaching or breaching the utilization kink (>=80% watch, >=88% danger) with live borrow APY, LLTV, supply USD, and available liquidity.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    inputSchema: {
      type: "object",
      properties: {
        chain: {
          type: "string",
          enum: ["all", "ethereum", "base", "arbitrum"],
          description: "Filter by chain (default 'all')."
        },
        minUtilization: {
          type: "number",
          description: "Minimum utilization percentage (default 80; >=88 flags DANGER)."
        },
        minSupplyUsd: {
          type: "number",
          description: "Minimum market supply depth in USD (default 100000)."
        },
        ptOnly: {
          type: "boolean",
          description: "If true, filter strictly to Pendle PT collateral markets on Morpho Blue."
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 25,
          description: "Max markets to return (1–25, default 12)."
        }
      }
    }
  },
  {
    name: "get_pro_loop_opportunities",
    description:
      "PRO: Returns up to 100 Pendle PT fixed-yield & leveraged 3x/5x loop pools plus up to 40 Morpho utilization stress markets with full filters. Requires a LoopGuard Pro key (Authorization: Bearer loop_... or arguments.apiKey).",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    inputSchema: {
      type: "object",
      properties: {
        apiKey: {
          type: "string",
          description: "LoopGuard Pro Bearer key (loop_...). Optional if sent via Authorization header."
        },
        chain: {
          type: "string",
          enum: ["all", "ethereum", "base", "arbitrum"],
          description: "Filter by chain."
        },
        minLiquidityUsd: { type: "number", description: "Minimum Pendle pool liquidity in USD (default 100000)." },
        minApy: { type: "number", description: "Minimum PT implied fixed APY %." },
        minLoop3x: { type: "number", description: "Minimum estimated 3x loop net APR %." },
        risk: { type: "string", enum: ["ALL", "SAFE", "WATCH", "DANGER"], description: "Filter by risk level." },
        directOnly: { type: "boolean", description: "Only PT pools with direct Morpho PT collateral markets." },
        search: { type: "string", description: "Pool or asset substring filter." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Max rows (1–100, default 50)." }
      }
    }
  }
];

function mcpOk(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function mcpErr(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: "2.0", id, error };
}

function mcpToolResult(payload, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    isError
  };
}

async function mcpHandleInBandX402(id, params, args, request, env, path, handler, queryKeys) {
  const metaPayment = params?._meta && typeof params._meta === "object" ? params._meta["x402/payment"] : undefined;
  const hdrSig = request.headers.get("PAYMENT-SIGNATURE");
  const hdrLegacy = request.headers.get("X-PAYMENT");
  if (metaPayment === undefined && !hdrSig && !hdrLegacy && args?.payWithX402 !== true) return null;
  const u = new URL(request.url);
  u.pathname = path;
  u.search = "";
  for (const k of queryKeys) {
    if (args[k] !== undefined && args[k] !== null && args[k] !== "") u.searchParams.set(k, String(args[k]));
  }
  const synthHeaders = new Headers({ Accept: "application/json" });
  if (metaPayment !== undefined && metaPayment !== null) {
    if (typeof metaPayment === "string" && metaPayment.trim()) synthHeaders.set("PAYMENT-SIGNATURE", metaPayment.trim());
    else if (typeof metaPayment === "object" && !Array.isArray(metaPayment)) synthHeaders.set("PAYMENT-SIGNATURE", x402Base64Json(metaPayment));
    else synthHeaders.set("PAYMENT-SIGNATURE", "invalid");
  } else if (hdrSig) {
    synthHeaders.set("PAYMENT-SIGNATURE", hdrSig);
  } else if (hdrLegacy) {
    synthHeaders.set("X-PAYMENT", hdrLegacy);
  }
  const res = await handler(new Request(u.toString(), { method: "GET", headers: synthHeaders }), env);
  let data = {};
  try { data = await res.json(); } catch { data = { ok: false, error: "invalid_x402_response" }; }
  if (res.status >= 200 && res.status < 300) {
    const out = mcpToolResult(data, false);
    const pr = res.headers.get("PAYMENT-RESPONSE") || res.headers.get("X-PAYMENT-RESPONSE");
    if (pr) {
      try { out._meta = { "x402/payment-response": x402DecodeJsonBase64(pr) }; } catch { out._meta = { "x402/payment-response": { raw: pr } }; }
    }
    return mcpOk(id, out);
  }
  const errOut = mcpToolResult(data, true);
  if (res.status === 402) errOut._meta = { "x402/error": data };
  return mcpOk(id, errOut);
}

async function mcpHandle(message, request, env) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return mcpErr(null, -32600, "Invalid Request");
  }
  const { id = null, method, params = {} } = message;

  if (method === "notifications/initialized") return null;
  if (method === "initialize") {
    return mcpOk(id, {
      protocolVersion: "2025-03-26",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVICE, version: VERSION },
      instructions:
        "LoopGuard monitors live Pendle v2 PT fixed yields across Ethereum, Base, and Arbitrum paired with Morpho Blue borrow APY & utilization kink risks. Use get_pendle_pt_yields and get_lending_utilization_risks for free, or get_pro_loop_opportunities with a LoopGuard Pro key."
    });
  }
  if (method === "ping") return mcpOk(id, {});
  if (method === "tools/list") return mcpOk(id, { tools: MCP_TOOLS });

  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
    if (
      name !== "get_pendle_pt_yields" &&
      name !== "get_lending_utilization_risks" &&
      name !== "get_pro_loop_opportunities"
    ) {
      return mcpErr(id, -32602, `Unknown tool: ${String(name)}`);
    }

    let snapshot;
    try {
      snapshot = await getSnapshot(env);
    } catch {
      return mcpErr(id, -32603, "Pendle / Morpho yield data is temporarily unavailable.");
    }

    if (name === "get_pendle_pt_yields") {
      const chain = String(args.chain || "all").toLowerCase();
      const minLiquidityUsd =
        args.minLiquidityUsd !== undefined && args.minLiquidityUsd !== null && Number.isFinite(Number(args.minLiquidityUsd))
          ? Math.max(0, Number(args.minLiquidityUsd))
          : DEFAULT_MIN_LIQUIDITY_USD;
      const minApy = Number.isFinite(Number(args.minApy)) ? Number(args.minApy) : -999;
      const directOnly = boolParam(args.directOnly);
      const limit = intParam(args.limit, 12, 1, 12);
      const yields = filterYields(snapshot.yields, {
        chain,
        minLiquidityUsd,
        minApy,
        directOnly
      }).slice(0, limit);
      return mcpOk(
        id,
        mcpToolResult({
          tier: "free",
          fetchedAt: snapshot.fetchedAt,
          chainsLive: snapshot.chainsLive,
          count: yields.length,
          stats: snapshot.stats,
          yields,
          simulatorUrl: "https://yield.monis.dpdns.org/",
          bridgeUrl: "https://route.monis.dpdns.org/"
        })
      );
    }

    if (name === "get_lending_utilization_risks") {
      const chain = String(args.chain || "all").toLowerCase();
      const minUtilization =
        args.minUtilization !== undefined && args.minUtilization !== null && Number.isFinite(Number(args.minUtilization))
          ? clamp(Number(args.minUtilization), 0, 100)
          : UTILIZATION_WATCH_PCT;
      const minSupplyUsd =
        args.minSupplyUsd !== undefined && args.minSupplyUsd !== null && Number.isFinite(Number(args.minSupplyUsd))
          ? Math.max(0, Number(args.minSupplyUsd))
          : 100_000;
      const ptOnly = boolParam(args.ptOnly);
      const limit = intParam(args.limit, 12, 1, 25);

      const markets = buildUtilizationRisks(snapshot.morphoMarkets, {
        minSupplyUsd,
        minUtilization
      })
        .filter((m) => (chain === "all" ? true : m.chain === chain))
        .filter((m) => (ptOnly ? m.isPtCollateral : true))
        .slice(0, limit);

      return mcpOk(
        id,
        mcpToolResult({
          tier: "free",
          fetchedAt: snapshot.fetchedAt,
          thresholds: {
            watchPct: UTILIZATION_WATCH_PCT,
            dangerPct: UTILIZATION_DANGER_PCT
          },
          count: markets.length,
          markets,
          simulatorUrl: "https://yield.monis.dpdns.org/",
          bridgeUrl: "https://route.monis.dpdns.org/"
        })
      );
    }

    // get_pro_loop_opportunities
    const header = request.headers.get("authorization") || "";
    const headerKey = header.match(/^Bearer\s+(loop_[A-Za-z0-9_\-.]+)$/i)?.[1];
    const token = headerKey || String(args.apiKey || "");
    if (!token) {
      const x402Out = await mcpHandleInBandX402(
        id, params, args, request, env, X402_LOOPS_PATH, handleX402Loops,
        ["chain", "minLiquidityUsd", "minNetApy", "limit"]
      );
      if (x402Out) return x402Out;
      return mcpErr(
        id,
        -32001,
        "A LoopGuard Pro key is required (Authorization: Bearer loop_... or arguments.apiKey), OR pay $0.01 USDC per call natively in-band via params._meta['x402/payment'] (call with payWithX402: true for the x402 v2 challenge)."
      );
    }
    const keySecret = getApiKeySecret(env);
    if (!keySecret) {
      return mcpErr(id, -32603, "Pro auth is not configured on this deployment.");
    }
    const verified = await verifyKey(token, keySecret);
    if (!verified.ok) {
      return mcpErr(
        id,
        -32002,
        verified.reason === "expired"
          ? "This LoopGuard key has expired."
          : "This LoopGuard key is invalid or tampered."
      );
    }

    const chain = String(args.chain || "all").toLowerCase();
    const minLiquidityUsd =
      args.minLiquidityUsd !== undefined && args.minLiquidityUsd !== null && Number.isFinite(Number(args.minLiquidityUsd))
        ? Math.max(0, Number(args.minLiquidityUsd))
        : DEFAULT_MIN_LIQUIDITY_USD;
    const minApy = Number.isFinite(Number(args.minApy)) ? Number(args.minApy) : -999;
    const minLoop3x =
      args.minLoop3x !== undefined && args.minLoop3x !== null ? Number(args.minLoop3x) : null;
    const risk = String(args.risk || "ALL").toUpperCase();
    const directOnly = boolParam(args.directOnly);
    const search = args.search ? String(args.search) : "";
    const limit = intParam(args.limit, 50, 1, 100);

    const yields = filterYields(snapshot.yields, {
      chain,
      minLiquidityUsd,
      minApy,
      minLoop3x,
      risk,
      directOnly,
      search
    }).slice(0, limit);

    const utilizationWatch = snapshot.utilizationRisks
      .filter((m) => (chain === "all" ? true : m.chain === chain))
      .slice(0, 40);

    return mcpOk(
      id,
      mcpToolResult({
        tier: verified.payload.t,
        fetchedAt: snapshot.fetchedAt,
        chainsLive: snapshot.chainsLive,
        count: yields.length,
        key: {
          tier: verified.payload.t,
          expiresAt: new Date(verified.payload.exp * 1000).toISOString()
        },
        model: snapshot.model,
        yields,
        utilizationWatch
      })
    );
  }

  return mcpErr(id, -32601, `Method not found: ${String(method)}`);
}

async function isRootJsonRpcPost(request) {
  const ct = (request.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/json")) return true;
  try {
    const raw = (await request.clone().text()).trim();
    return (raw.startsWith("{") || raw.startsWith("[")) && raw.includes('"jsonrpc"');
  } catch {
    return false;
  }
}

async function handleMcp(request, env) {
  let body;
  try {
    body = await readJson(request);
  } catch {
    return jsonResponse(mcpErr(null, -32700, "Parse error"), 400);
  }
  if (Array.isArray(body)) {
    const results = await Promise.all(body.map((message) => mcpHandle(message, request, env)));
    const cleaned = results.filter((result) => result !== null);
    if (!cleaned.length) return new Response(null, { status: 202, headers: CORS });
    return jsonResponse(cleaned);
  }
  const result = await mcpHandle(body, request, env);
  if (result === null) return new Response(null, { status: 202, headers: CORS });
  return jsonResponse(result);
}

/* ------------------------------------------------------------------ */
/* Discovery Documents                                                 */
/* ------------------------------------------------------------------ */

const OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "LoopGuard API",
    version: VERSION,
    description:
      "Pendle v2 PT fixed-yield, 3x/5x leveraged DeFi loop Net APR, and Morpho Blue lending utilization risk radar across Ethereum, Base, and Arbitrum. Zero KYC, self-serve Base/Solana USDC Pro passes ($9/7d, $25/30d), Discord/Telegram push alerts, and free MCP server.",
    contact: { name: "LoopGuard", email: "tonicaeleana20071994@outlook.com", url: BASE_URL }
  },
  servers: [{ url: BASE_URL }],
  paths: {
    "/api/health": {
      get: { summary: "Service health, supported chains, storage mode, alerts config, and pricing" }
    },
    "/api/yields": {
      get: {
        summary: "Free top-12 Pendle PT fixed yields/loops + top-8 Morpho utilization stress markets",
        parameters: [
          { name: "chain", in: "query", schema: { type: "string", enum: ["all", "ethereum", "base", "arbitrum"] } },
          { name: "minLiquidityUsd", in: "query", schema: { type: "number", default: 100000 } },
          { name: "minApy", in: "query", schema: { type: "number" } },
          { name: "risk", in: "query", schema: { type: "string", enum: ["ALL", "SAFE", "WATCH", "DANGER"] } },
          { name: "directOnly", in: "query", schema: { type: "boolean", default: false } },
          { name: "search", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", maximum: 12 } }
        ]
      }
    },
    "/api/pro/yields": {
      get: {
        summary: "Pro top-100 Pendle PT loop pools, top-40 Morpho utilization stress markets, and CSV export",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "chain", in: "query", schema: { type: "string", enum: ["all", "ethereum", "base", "arbitrum"] } },
          { name: "minLiquidityUsd", in: "query", schema: { type: "number", default: 100000 } },
          { name: "minApy", in: "query", schema: { type: "number" } },
          { name: "minLoop3x", in: "query", schema: { type: "number" } },
          { name: "risk", in: "query", schema: { type: "string", enum: ["ALL", "SAFE", "WATCH", "DANGER"] } },
          { name: "directOnly", in: "query", schema: { type: "boolean" } },
          { name: "search", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } },
          { name: "format", in: "query", schema: { type: "string", enum: ["json", "csv"] } }
        ]
      }
    },
    "/.well-known/x402": {
      get: {
        summary: "x402 v2+v1 pay-per-call discovery for GET /api/x402/loops ($0.01 USDC on Base or Solana)"
      }
    },
    "/api/x402/loops": {
      get: {
        summary: "x402 pay-per-call full Pro-tier Pendle PT x Morpho loop & liquidation-risk dataset ($0.01 USDC)",
        description:
          "Returns HTTP 402 + base64 PAYMENT-REQUIRED when called without PAYMENT-SIGNATURE (or legacy X-PAYMENT). Retry with a PayAI-verified and settled Base (eip155:8453) or Solana USDC payment to receive the full Pro dataset plus a PAYMENT-RESPONSE receipt header.",
        parameters: [
          { name: "chain", in: "query", schema: { type: "string", enum: ["all", "ethereum", "base", "arbitrum"] } },
          { name: "minLiquidityUsd", in: "query", schema: { type: "number", default: 100000 } },
          { name: "minApy", in: "query", schema: { type: "number" } },
          { name: "minLoop3x", in: "query", schema: { type: "number" } },
          { name: "risk", in: "query", schema: { type: "string", enum: ["ALL", "SAFE", "WATCH", "DANGER"] } },
          { name: "directOnly", in: "query", schema: { type: "boolean" } },
          { name: "search", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } },
          { name: "format", in: "query", schema: { type: "string", enum: ["json", "csv"] } }
        ]
      }
    },
    "/api/checkout": {
      post: {
        summary: "Create a stateless HMAC-signed checkout token with an exact 6-decimal USDC amount ($9/7d pass7 or $25/30d pro30; 30-min TTL; 0 KV writes)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["chain"],
                properties: {
                  chain: { type: "string", enum: ["base", "solana"] },
                  plan: { type: "string", enum: ["pass7", "pro30"], default: "pass7" },
                  payerAddress: { type: "string", description: "Optional Base 0x address or Solana base58 address to bind this checkout" }
                }
              }
            }
          }
        }
      }
    },
    "/api/activate": {
      post: {
        summary: "Verify exact on-chain Base or Solana USDC payment matching a signed checkoutToken and mint a single-use stateless Pro key",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["checkoutToken", "txHash"],
                properties: {
                  checkoutToken: { type: "string" },
                  txHash: { type: "string" },
                  chain: { type: "string", enum: ["base", "solana"] }
                }
              }
            }
          }
        }
      }
    },
    "/api/pro/alerts": {
      get: { summary: "Read Pro Discord/Telegram push alert subscription", security: [{ bearerAuth: [] }] },
      post: { summary: "Save Pro Discord/Telegram push alert subscription", security: [{ bearerAuth: [] }] },
      delete: { summary: "Delete Pro push alert subscription", security: [{ bearerAuth: [] }] }
    },
    "/api/pro/alerts/test": {
      post: { summary: "Dispatch a live test alert to configured Discord/Telegram destination", security: [{ bearerAuth: [] }] }
    },
    "/mcp": {
      post: { summary: "Streamable HTTP MCP 2025-03-26 JSON-RPC endpoint (3 tools)" }
    }
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "loop_<payload>.<sig>" }
    }
  }
};

const LLMS_TXT = `# LoopGuard (${BASE_URL})

Pendle PT fixed-yield, 3x/5x leveraged DeFi loop Net APR, and Morpho Blue lending utilization risk radar across Ethereum, Base, and Arbitrum.

## Live Public Sources (Zero API Key)
- Pendle v2 Active Markets: Ethereum (1), Base (8453), Arbitrum (42161)
- Morpho Blue GraphQL: Live borrow APY, LLTV, supply USD, liquidity USD, and utilization across Ethereum, Base, and Arbitrum

## Quantitative Loop & Risk Model
- Leveraged PT-Loop Net APR: loopNetApr(L) = L * ptFixedApy - (L - 1) * borrowApy (3x & 5x)
- Risk Flags: UTILIZATION_SPIKE (>=88%), UTILIZATION_WATCH (>=80%), LOOP_INVERTED (borrowApy > ptFixedApy), MATURITY_SOON (<14 days), LOW_LIQUIDITY (<$100k)
- Risk Levels: SAFE, WATCH, DANGER + deterministic 0-100 yieldScore

## Endpoints
- GET ${BASE_URL}/ — Live dark-precision LoopGuard dashboard
- GET ${BASE_URL}/api/health — Service health, chains, storage mode, alerts config
- GET ${BASE_URL}/api/yields — Free top-12 PT loops + top-8 Morpho utilization watch markets
- GET ${BASE_URL}/api/pro/yields — Pro top-100 PT loops + top-40 utilization markets + ?format=csv (Bearer loop_...)
- GET ${BASE_URL}/.well-known/x402 — x402 v2+v1 discovery for pay-per-call agent access
- GET ${BASE_URL}/api/x402/loops — x402 pay-per-call full Pro loop & liquidation-risk dataset ($0.01 USDC on Base or Solana)
- POST ${BASE_URL}/api/checkout — Step 1: Create stateless HMAC-signed checkout intent with exact 6-decimal USDC amount ($9/7d pass7, $25/30d pro30; optional payerAddress; 30-min TTL; 0 KV writes)
- POST ${BASE_URL}/api/activate — Step 2: Verify exact on-chain Base/Solana USDC transfer matching { checkoutToken, txHash } and mint stateless Pro key (strict single-use replay protection; zero KYC)
- GET/POST/DELETE ${BASE_URL}/api/pro/alerts — Pro Discord Webhook & Telegram push alerts (5-min cron, 6h dedup)
- POST ${BASE_URL}/api/pro/alerts/test — Send live test alert
- POST ${BASE_URL}/mcp — Free Streamable HTTP MCP 2025-03-26 server

## MCP Tools (${BASE_URL}/mcp)
1. get_pendle_pt_yields (FREE) — Top 12 Pendle PT fixed yields & 3x/5x loop net APRs
2. get_lending_utilization_risks (FREE) — Morpho Blue utilization spike & borrow-rate watch
3. get_pro_loop_opportunities (PRO) — Full top-100 loop matrix & top-40 utilization watch

## USDC Payment Addresses (Zero KYC)
- Base USDC (${USDC_BASE}): ${PAY_BASE}
- Solana USDC (${USDC_SOL}): ${PAY_SOL}
- Pricing: $9 USDC (+ micro-USDC checkout suffix) = 7-Day Pass (pass7) | $25 USDC (+ micro-USDC checkout suffix) = 30-Day Pro Pass (pro30)
`;

const ROBOTS_TXT = `User-agent: *
Allow: /
Sitemap: ${BASE_URL}/sitemap.xml
`;

export const LOOP_STRATEGIES = [
  {
    slug: "usde-pendle-morpho",
    name: "PT-USDe × Morpho Blue Loop",
    headline: "USDe Pendle PT × Morpho Blue Leveraged Yield Loop Calculator & Risk",
    description:
      "Analyze fixed-rate Ethena PT-USDe collateral looped against USDC/USDe on Morpho Blue Ethereum with exact liquidation buffer math, breakeven borrow rate, and utilization kink alerts.",
    collateral: "PT-USDe (Pendle v2)",
    borrowAsset: "USDC / USDe",
    protocol: "Pendle v2 × Morpho Blue",
    chain: "ethereum",
    chainLabel: "Ethereum",
    isSolana: false,
    maxLtvPct: 91.5,
    safeLtvPct: 78.0,
    defaultLeverage: 4,
    typicalSupplyApy: 12.4,
    typicalBorrowApy: 6.2,
    matchRegex: /\b(usde|pt-usde|ethena)\b/i,
    riskNote: "Fixed PT yield converges to 1.00 USDe at maturity, neutralizing duration loss if held to expiry, but Morpho AdaptiveCurveIRM borrow spikes above 90% utilization can invert carry."
  },
  {
    slug: "susde-morpho-ethereum",
    name: "sUSDe × Morpho Blue Ethereum Loop",
    headline: "sUSDe Morpho Blue Ethereum Yield Looping Risk & Breakeven Math",
    description:
      "Track Ethena sUSDe and PT-sUSDe leveraged looping on Morpho Blue Ethereum with real-time borrow utilization kinks, LLTV liquidation buffers, and net APR sensitivity.",
    collateral: "sUSDe / PT-sUSDe",
    borrowAsset: "USDC / USDS / DAI",
    protocol: "Morpho Blue",
    chain: "ethereum",
    chainLabel: "Ethereum",
    isSolana: false,
    maxLtvPct: 91.5,
    safeLtvPct: 77.0,
    defaultLeverage: 4,
    typicalSupplyApy: 11.8,
    typicalBorrowApy: 6.1,
    matchRegex: /\b(susde|pt-susde)\b/i,
    riskNote: "Floating sUSDe yield depends on perp funding rates; when BTC/ETH funding compresses while stablecoin borrow demand spikes, 5x loops can rapidly turn negative."
  },
  {
    slug: "wsteth-aave-base",
    name: "wstETH × Aave v3 Base E-Mode Loop",
    headline: "wstETH Aave v3 Base ETH E-Mode Looping Strategy & Liquidation Buffer",
    description:
      "Model Lido wstETH collateral looped against WETH in Aave v3 Base ETH-correlated E-Mode with 93% LLTV liquidation buffers, gas-cheap rebalancing, and breakeven borrow math.",
    collateral: "wstETH (Lido)",
    borrowAsset: "WETH",
    protocol: "Aave v3 (ETH E-Mode)",
    chain: "base",
    chainLabel: "Base",
    isSolana: false,
    maxLtvPct: 93.0,
    safeLtvPct: 82.0,
    defaultLeverage: 5,
    typicalSupplyApy: 3.35,
    typicalBorrowApy: 2.15,
    matchRegex: /\b(wsteth|steth|eth)\b/i,
    riskNote: "Correlated wstETH/WETH borrowing removes USD price risk; primary liquidation hazard is secondary-market wstETH depeg or sustained WETH borrow utilization above 90%."
  },
  {
    slug: "cbeth-morpho-base",
    name: "cbETH × Morpho Blue Base Loop",
    headline: "cbETH Morpho Blue Base Yield Loop APR & Utilization Watch",
    description:
      "Evaluate Coinbase cbETH collateral looped against WETH on Morpho Blue Base with 94.5% LLTV math, breakeven borrow rate formula, and Base collateral bridging.",
    collateral: "cbETH (Coinbase)",
    borrowAsset: "WETH",
    protocol: "Morpho Blue",
    chain: "base",
    chainLabel: "Base",
    isSolana: false,
    maxLtvPct: 94.5,
    safeLtvPct: 83.0,
    defaultLeverage: 5,
    typicalSupplyApy: 3.15,
    typicalBorrowApy: 2.05,
    matchRegex: /\b(cbeth|eth)\b/i,
    riskNote: "High 94.5% LLTV enables aggressive leverage on Base with sub-cent unwind fees, so monitor Morpho Blue WETH pool utilization closely to avoid steep IRM jumps."
  },
  {
    slug: "weeth-aave-arbitrum",
    name: "weETH × Aave v3 Arbitrum Loop",
    headline: "weETH Aave v3 Arbitrum Liquid Restaking Loop Risk & Net APR",
    description:
      "Calculate ether.fi weETH and PT-weETH looped against WETH on Aave v3 Arbitrum with E-Mode LTV limits, liquidation buffer math, and restaking carry breakeven.",
    collateral: "weETH / PT-weETH",
    borrowAsset: "WETH",
    protocol: "Aave v3 (ETH E-Mode)",
    chain: "arbitrum",
    chainLabel: "Arbitrum",
    isSolana: false,
    maxLtvPct: 93.0,
    safeLtvPct: 80.0,
    defaultLeverage: 4.5,
    typicalSupplyApy: 4.10,
    typicalBorrowApy: 2.20,
    matchRegex: /\b(weeth|eeth|etherfi|eth)\b/i,
    riskNote: "Liquid restaking tokens add slashing and EigenLayer withdrawal-queue duration risk on top of standard ETH-correlated E-Mode liquidation thresholds."
  },
  {
    slug: "cbbtc-aave-base",
    name: "cbBTC × Aave v3 Base Loop",
    headline: "cbBTC Aave v3 Base Collateral Loop Risk, Max LTV & Buffer Math",
    description:
      "Inspect Coinbase cbBTC collateral borrowed against USDC on Aave v3 Base with 78% liquidation threshold math, drawdown buffer calculations, and cross-chain collateral routing.",
    collateral: "cbBTC (Coinbase BTC)",
    borrowAsset: "USDC",
    protocol: "Aave v3",
    chain: "base",
    chainLabel: "Base",
    isSolana: false,
    maxLtvPct: 78.0,
    safeLtvPct: 60.0,
    defaultLeverage: 2.5,
    typicalSupplyApy: 5.50,
    typicalBorrowApy: 4.80,
    matchRegex: /\b(cbbtc|wbtc|lbtc|btc)\b/i,
    riskNote: "Unlike correlated LST loops, borrowing USDC against cbBTC carries full BTC spot downside exposure; maintain conservative LTV (<=60%) to survive 20%+ BTC drawdowns."
  },
  {
    slug: "usdc-morpho-base",
    name: "USDC PT × Morpho Blue Base Loop",
    headline: "USDC Morpho Blue Base Stablecoin Loop APR & Utilization Risk",
    description:
      "Track Base stablecoin Pendle PT and Morpho Blue USDC vault looping strategies with exact 1x/3x/5x net APR, breakeven borrow rate, and 88% utilization kink warnings.",
    collateral: "PT-USDC / Morpho USDC",
    borrowAsset: "USDC",
    protocol: "Pendle v2 × Morpho Blue",
    chain: "base",
    chainLabel: "Base",
    isSolana: false,
    maxLtvPct: 94.5,
    safeLtvPct: 82.0,
    defaultLeverage: 5,
    typicalSupplyApy: 9.20,
    typicalBorrowApy: 5.80,
    matchRegex: /\b(usdc|usr|usds|stable)\b/i,
    riskNote: "Same-asset USD loops minimize oracle price divergence, making Morpho utilization rate spikes and Pendle PT maturity rolls the dominant risk variables."
  },
  {
    slug: "jitosol-kamino-solana",
    name: "JitoSOL × Kamino Multiply Solana Loop",
    headline: "JitoSOL Kamino Multiply Solana Looping Strategy, LTV & Risk Math",
    description:
      "Break down JitoSOL staking + MEV yield looped against SOL on Kamino Lend Solana with 90% max LTV liquidation buffer math, breakeven SOL borrow rate, and Solana routing.",
    collateral: "JitoSOL (Jito MEV LST)",
    borrowAsset: "SOL",
    protocol: "Kamino Lend (Multiply)",
    chain: "solana",
    chainLabel: "Solana",
    isSolana: true,
    maxLtvPct: 90.0,
    safeLtvPct: 78.0,
    defaultLeverage: 4.5,
    typicalSupplyApy: 7.80,
    typicalBorrowApy: 5.20,
    matchRegex: /\b(jitosol|sol)\b/i,
    riskNote: "JitoSOL/SOL Multiply loops capture MEV staking carry without USD exposure, but Solana SOL borrow utilization surges during memecoin volatility can invert net APR quickly."
  },
  {
    slug: "msol-marginfi-solana",
    name: "mSOL × marginfi Solana Loop",
    headline: "mSOL marginfi Solana Yield Loop Calculator, Max LTV & Buffer",
    description:
      "Analyze Marinade mSOL collateral looped against SOL on marginfi Solana with 85% max LTV safety buffers, breakeven borrow APY formula, and instant Solana swap routing.",
    collateral: "mSOL (Marinade)",
    borrowAsset: "SOL",
    protocol: "marginfi",
    chain: "solana",
    chainLabel: "Solana",
    isSolana: true,
    maxLtvPct: 85.0,
    safeLtvPct: 72.0,
    defaultLeverage: 3.5,
    typicalSupplyApy: 7.45,
    typicalBorrowApy: 5.40,
    matchRegex: /\b(msol|marinade|sol)\b/i,
    riskNote: "Keep marginfi health factor above 1.15x to absorb temporary mSOL/SOL DEX liquidity gaps and sudden SOL borrow-rate spikes during high on-chain congestion."
  },
  {
    slug: "sol-drift-loop",
    name: "SOL × Drift Protocol Yield Loop",
    headline: "SOL Drift Protocol Leveraged Yield Loop & Funding Carry Comparison",
    description:
      "Evaluate SOL and JitoSOL cross-margin looping on Drift Protocol Solana with 80% liquidation threshold math, breakeven borrow rates, and perp funding carry alternatives.",
    collateral: "SOL / JitoSOL",
    borrowAsset: "USDC / SOL",
    protocol: "Drift Protocol",
    chain: "solana",
    chainLabel: "Solana",
    isSolana: true,
    maxLtvPct: 80.0,
    safeLtvPct: 65.0,
    defaultLeverage: 3,
    typicalSupplyApy: 8.60,
    typicalBorrowApy: 5.60,
    matchRegex: /\b(sol|drift)\b/i,
    riskNote: "Drift cross-margin accounts share collateral across spot borrows and perp positions; compare spot loop carry against delta-neutral perp funding before adding leverage."
  }
];

export const LOOP_STRATEGY_MAP = Object.fromEntries(
  LOOP_STRATEGIES.map((s) => [s.slug, s])
);

const SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${BASE_URL}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>
  <url><loc>${BASE_URL}/pendle-morpho-loops</loc><changefreq>hourly</changefreq><priority>0.9</priority></url>
${LOOP_STRATEGIES.map((s) => `  <url><loc>${BASE_URL}/strategies/${s.slug}</loc><changefreq>hourly</changefreq><priority>0.85</priority></url>`).join("\n")}
  <url><loc>${BASE_URL}/llms.txt</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>
</urlset>
`;

const SERVER_JSON = {
  $schema: "https://static.modelcontextprotocol.io/schemas/2025-07-09/server.schema.json",
  name: "io.github.adityawirawan002/loopguard",
  description: "Pendle PT fixed-yield, leveraged loop APR, and DeFi utilization risk radar API & MCP.",
  version: VERSION,
  websiteUrl: BASE_URL,
  remotes: [
    {
      type: "streamable-http",
      url: `${BASE_URL}/mcp`
    }
  ]
};

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#080a0c"/><rect x="4" y="4" width="56" height="56" rx="11" fill="none" stroke="#2dd4bf" stroke-width="2.5"/><path d="M20 18v28h24v-6H27V18z" fill="#2dd4bf"/><circle cx="44" cy="22" r="5" fill="#f59e0b"/></svg>`;

const INLINE_FAVICON_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23080a0c'/%3E%3Crect x='4' y='4' width='56' height='56' rx='11' fill='none' stroke='%232dd4bf' stroke-width='2.5'/%3E%3Cpath d='M20 18v28h24v-6H27V18z' fill='%232dd4bf'/%3E%3Ccircle cx='44' cy='22' r='5' fill='%23f59e0b'/%3E%3C/svg%3E";

export function escHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

const SEO_COMMON_CSS = `:root{--bg:#080a0c;--panel:#0e1217;--panel2:#141a22;--line:#222c38;--text:#eeece4;--muted:#8d99a8;--teal:#2dd4bf;--amber:#f59e0b;--rose:#fb7185;--sky:#38bdf8;--mono:"SFMono-Regular",ui-monospace,Menlo,Consolas,monospace;--sans:Inter,ui-sans-serif,system-ui,-apple-system,sans-serif}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:radial-gradient(960px 460px at 8% -10%,rgba(45,212,191,.10),transparent 60%),var(--bg);color:var(--text);font-family:var(--sans);line-height:1.5}
a{color:var(--teal);text-decoration:none}
a:hover{text-decoration:underline}
.wrap{max-width:1200px;margin:0 auto;padding:24px 18px 48px}
header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding-bottom:18px;border-bottom:1px solid var(--line)}
.brand{font-weight:700;font-size:18px;letter-spacing:-.01em;color:var(--text)}
.brand span{color:var(--teal)}
nav{display:flex;flex-wrap:wrap;gap:14px;font-size:13px}
nav a{color:var(--muted)}
nav a:hover{color:var(--text)}
.hero{margin:24px 0 20px;padding:22px;background:var(--panel);border:1px solid var(--line);border-radius:12px}
h1{margin:0 0 10px;font-size:28px;line-height:1.2;letter-spacing:-.02em}
.lead{margin:0 0 16px;color:var(--muted);max-width:880px;font-size:15px}
.cta-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.btn{display:inline-flex;align-items:center;gap:6px;padding:9px 14px;border-radius:8px;font-size:13px;font-weight:600;border:1px solid var(--line);background:var(--panel2);color:var(--text)}
.btn.primary{background:var(--teal);color:#080a0c;border-color:var(--teal)}
.btn:hover{text-decoration:none;filter:brightness(1.06)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:12px;margin:18px 0 22px}
.kpi{padding:14px 16px;background:var(--panel);border:1px solid var(--line);border-radius:10px}
.kpi-lbl{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.kpi-val{font-family:var(--mono);font-size:22px;font-weight:700;margin-top:4px}
.teal{color:var(--teal)}.amber{color:var(--amber)}.rose{color:var(--rose)}.sky{color:var(--sky)}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-bottom:22px}
.card-hd{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:14px 16px;border-bottom:1px solid var(--line)}
.card-hd h2{margin:0;font-size:16px}
.tbl-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:11px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);background:var(--panel2)}
.num{text-align:right;white-space:nowrap}
.mono{font-family:var(--mono)}
.mkt-title{font-weight:600;color:var(--text);margin-bottom:4px}
.mkt-meta{display:flex;flex-wrap:wrap;gap:8px;font-size:11px;color:var(--muted)}
.sub{font-size:11px;color:var(--muted);margin-top:3px}
.badge{display:inline-block;padding:1px 6px;border-radius:999px;font-family:var(--mono);font-size:10px;font-weight:700}
.b-teal{background:rgba(45,212,191,.15);color:var(--teal)}
.b-amber{background:rgba(245,158,11,.15);color:var(--amber)}
.b-rose{background:rgba(251,113,133,.15);color:var(--rose)}
.cta-sm{display:inline-block;padding:6px 10px;border-radius:7px;background:rgba(45,212,191,.14);border:1px solid rgba(45,212,191,.4);color:var(--teal);font-size:12px;font-weight:600;white-space:nowrap}
.cta-sm:hover{background:var(--teal);color:#080a0c;text-decoration:none}
.empty{text-align:center;padding:24px;color:var(--muted)}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;margin-bottom:22px}
.box{padding:18px;background:var(--panel);border:1px solid var(--line);border-radius:12px}
.box h2{margin:0 0 8px;font-size:16px}
.box p,.box li{color:var(--muted);font-size:13px}
.pill-grid{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.pill{display:inline-flex;align-items:center;padding:6px 11px;border-radius:999px;font-size:12px;font-weight:600;background:var(--panel2);border:1px solid var(--line);color:var(--muted)}
.pill:hover{color:var(--text);border-color:var(--teal);text-decoration:none}
.pill.active{background:rgba(45,212,191,.14);border-color:var(--teal);color:var(--teal)}
.faq-item{padding:12px 0;border-bottom:1px solid var(--line)}
.faq-item:last-child{border-bottom:0;padding-bottom:0}
.faq-q{font-weight:600;color:var(--text);font-size:14px;margin:0 0 4px}
.faq-a{color:var(--muted);font-size:13px;margin:0}
pre{margin:10px 0;padding:10px 12px;border-radius:8px;background:var(--panel2);border:1px solid var(--line);font-family:var(--mono);font-size:12px;color:var(--teal);overflow-x:auto}
footer{padding-top:16px;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;font-size:12px;color:var(--muted)}`;

function renderStrategyLinks(activeSlug = "") {
  const items = [
    `<a class="pill${activeSlug === "" ? " active" : ""}" href="/pendle-morpho-loops">Pendle × Morpho Hub</a>`,
    ...LOOP_STRATEGIES.map(
      (s) =>
        `<a class="pill${s.slug === activeSlug ? " active" : ""}" href="/strategies/${escHtml(s.slug)}">${escHtml(s.name)}</a>`
    )
  ];
  return `<div class="pill-grid">${items.join("\n")}</div>`;
}

export function computeStrategyRiskMath(strategy, liveRow = null) {
  const supplyApy = liveRow && Number.isFinite(Number(liveRow.impliedApy))
    ? Number(liveRow.impliedApy)
    : Number(strategy.typicalSupplyApy);
  const borrowApy = liveRow && Number.isFinite(Number(liveRow.borrowApy))
    ? Number(liveRow.borrowApy)
    : Number(strategy.typicalBorrowApy);
  const maxLtv = Number(strategy.maxLtvPct) / 100;
  const maxTheoreticalLeverage = round2(1 / Math.max(0.01, 1 - maxLtv));
  const safeLeverage = round2(1 / Math.max(0.01, 1 - Number(strategy.safeLtvPct) / 100));

  const tiers = [2, 3, 5].map((L) => {
    const ltv = (L - 1) / L;
    const ltvPct = round2(ltv * 100);
    const liqBufferPct = round2(Math.max(0, (1 - ltv / maxLtv) * 100));
    const healthFactor = round2(maxLtv / ltv);
    const breakevenBorrowApy = round2((L / (L - 1)) * supplyApy);
    const netApr = computeLoopNetApr(supplyApy, borrowApy, L);
    const feasible = ltvPct < Number(strategy.maxLtvPct);
    return {
      leverage: L,
      ltvPct,
      liqBufferPct,
      healthFactor,
      breakevenBorrowApy,
      netApr,
      feasible
    };
  });

  return {
    source: liveRow ? "live_pendle_morpho" : "protocol_model",
    supplyApy: round2(supplyApy),
    borrowApy: round2(borrowApy),
    maxTheoreticalLeverage,
    safeLeverage,
    tiers
  };
}

function matchLiveLoopsForStrategy(snapshot, strategy) {
  const allYields = Array.isArray(snapshot?.yields) ? snapshot.yields : [];
  const liquid = filterYields(allYields, { minLiquidityUsd: 25_000 });
  const pool = liquid.length ? liquid : allYields;
  const matched = pool.filter((y) => {
    const hay = `${y?.name || ""} ${y?.chain || ""} ${y?.chainLabel || ""}`;
    const chainMatch = strategy.isSolana ? false : String(y?.chain || "").toLowerCase() === strategy.chain;
    const assetMatch = strategy.matchRegex.test(hay);
    return assetMatch && (chainMatch || strategy.chain === "ethereum");
  });
  if (matched.length > 0) {
    return { rows: matched.slice(0, 12), matchedCount: matched.length, usedFallback: false };
  }
  const chainOnly = !strategy.isSolana
    ? pool.filter((y) => String(y?.chain || "").toLowerCase() === strategy.chain)
    : [];
  if (chainOnly.length > 0) {
    return { rows: chainOnly.slice(0, 10), matchedCount: 0, usedFallback: true };
  }
  return { rows: pool.slice(0, 10), matchedCount: 0, usedFallback: true };
}

function renderLoopStrategyPage(strategy, snapshot, baseUrl = BASE_URL) {
  const cleanBase = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const canonicalUrl = `${cleanBase}/strategies/${strategy.slug}`;
  const ogImageUrl = `${cleanBase}/og/strategies/${encodeURIComponent(strategy.slug)}.svg`;
  const { rows, matchedCount, usedFallback } = matchLiveLoopsForStrategy(snapshot, strategy);
  const liveAnchor = !usedFallback && rows.length ? rows[0] : null;
  const riskMath = computeStrategyRiskMath(strategy, liveAnchor);
  const updatedIso = snapshot?.generatedAt ? String(snapshot.generatedAt) : new Date().toISOString();
  const bridgeUrl = strategy.isSolana
    ? "https://route.monis.dpdns.org/bridge/base-to-solana"
    : "https://route.monis.dpdns.org/bridge/ethereum-to-base";

  const faqs = [
    {
      q: `What is the breakeven borrow rate for the ${strategy.name}?`,
      a: `At leverage L, loop Net APR is L * Supply APY - (L - 1) * Borrow APY. Setting Net APR to zero gives Breakeven Borrow APY = (L / (L - 1)) * Supply APY. At 3x leverage with ${riskMath.supplyApy.toFixed(2)}% supply yield, the breakeven borrow rate is ${riskMath.tiers[1].breakevenBorrowApy.toFixed(2)}%.`
    },
    {
      q: `What is the max LTV and liquidation buffer on ${strategy.protocol} (${strategy.chainLabel})?`,
      a: `${strategy.protocol} sets Max LTV / LLTV near ${strategy.maxLtvPct.toFixed(1)}% for ${strategy.collateral}/${strategy.borrowAsset}. At 3x leverage (66.7% LTV), collateral can drop ${riskMath.tiers[1].liqBufferPct.toFixed(1)}% relative to the borrow asset before hitting liquidation (Health Factor ${riskMath.tiers[1].healthFactor.toFixed(2)}x).`
    },
    {
      q: `How can I bridge collateral or compare funding carry for ${strategy.chainLabel}?`,
      a: `Use AgentRoute to bridge collateral across 59 chains, swap Solana LSTs via MoniSwap, or benchmark looped lending APR against delta-neutral perpetual funding carry on Funding Radar.`
    }
  ];

  const webPageLd = safeJsonLd({
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: `${strategy.headline} | LoopGuard`,
    url: canonicalUrl,
    description: strategy.description,
    dateModified: updatedIso,
    isPartOf: {
      "@type": "WebSite",
      name: "LoopGuard",
      url: `${cleanBase}/`
    }
  });

  const faqLd = safeJsonLd({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: f.a
      }
    }))
  });

  const tierRowsHtml = riskMath.tiers
    .map((t) => {
      const statusBadge = t.feasible
        ? t.ltvPct <= strategy.safeLtvPct
          ? `<span class="badge b-teal">SAFE ZONE</span>`
          : `<span class="badge b-amber">TIGHT BUFFER</span>`
        : `<span class="badge b-rose">EXCEEDS MAX LTV</span>`;
      return `<tr>
        <td class="mono"><strong>${escHtml(t.leverage)}&times; Loop</strong> ${statusBadge}</td>
        <td class="mono num">${escHtml(t.ltvPct.toFixed(1))}%</td>
        <td class="mono num ${t.liqBufferPct >= 15 ? "teal" : t.liqBufferPct > 0 ? "amber" : "rose"}">${escHtml(t.liqBufferPct.toFixed(1))}%</td>
        <td class="mono num">${escHtml(t.healthFactor.toFixed(2))}&times;</td>
        <td class="mono num sky">${escHtml(t.breakevenBorrowApy.toFixed(2))}%</td>
        <td class="mono num ${t.netApr >= 0 ? "teal" : "rose"}">${escHtml(formatSignedPct(t.netApr))}</td>
      </tr>`;
    })
    .join("\n");

  const liveRowsHtml = rows.length
    ? rows
        .map((y) => {
          const chainSlug = String(y?.chain || "ethereum").toLowerCase();
          const riskLevel = String(y?.riskLevel || "WATCH");
          const riskClass = riskLevel === "SAFE" ? "b-teal" : riskLevel === "DANGER" ? "b-rose" : "b-amber";
          const sourceLabel = y?.borrowSource === "morpho_pt_direct" ? "Direct Morpho PT" : "Chain Benchmark";
          return `<tr>
            <td>
              <div class="mkt-title">${escHtml(y?.name || "Pendle PT")}</div>
              <div class="mkt-meta">
                <span>${escHtml(y?.chainLabel || chainSlug)}</span>
                <span>${escHtml(Number(y?.daysToMaturity ?? 0))}d to maturity</span>
                <span class="badge ${riskClass}">${escHtml(riskLevel)} (${escHtml(y?.yieldScore ?? 0)})</span>
              </div>
            </td>
            <td class="mono num teal">${escHtml(Number(y?.impliedApy ?? 0).toFixed(2))}%</td>
            <td class="mono num"><div>${escHtml(Number(y?.borrowApy ?? 0).toFixed(2))}%</div><div class="sub">${escHtml(sourceLabel)}</div></td>
            <td class="mono num ${Number(y?.loop3xNetApr ?? 0) >= 0 ? "teal" : "rose"}">${escHtml(formatSignedPct(Number(y?.loop3xNetApr ?? 0)))}</td>
            <td class="mono num ${Number(y?.loop5xNetApr ?? 0) >= 0 ? "teal" : "rose"}">${escHtml(formatSignedPct(Number(y?.loop5xNetApr ?? 0)))}</td>
            <td class="mono num">${escHtml(formatUsd(y?.liquidityUsd || 0))}</td>
          </tr>`;
        })
        .join("\n")
    : `<tr><td colspan="6" class="empty">Live Pendle v2 and Morpho Blue feeds are refreshing. Open <a href="/">LoopGuard Live Radar</a> or query <code>GET /api/yields</code>.</td></tr>`;

  const liveTableTitle = usedFallback
    ? `Live Pendle × Morpho Benchmark Loops (Cross-Venue Reference for ${strategy.name})`
    : `Live Matching ${strategy.name} Markets (${matchedCount} Active)`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escHtml(strategy.headline)} | LoopGuard</title>
  <meta name="description" content="${escHtml(strategy.description)}">
  <meta name="theme-color" content="#080a0c">
  <link rel="canonical" href="${escHtml(canonicalUrl)}">
  <meta property="og:title" content="${escHtml(strategy.headline)} | LoopGuard">
  <meta property="og:description" content="${escHtml(strategy.description)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${escHtml(canonicalUrl)}">
  <meta property="og:image" content="${escHtml(ogImageUrl)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escHtml(strategy.headline)} | LoopGuard">
  <meta name="twitter:description" content="${escHtml(strategy.description)}">
  <meta name="twitter:image" content="${escHtml(ogImageUrl)}">
  <link rel="alternate" type="application/rss+xml" title="LoopGuard Live Yield Loops &amp; Utilization RSS Feed" href="${escHtml(`${cleanBase}/feed.xml`)}">
  <link rel="alternate" type="application/feed+json" title="LoopGuard Live Yield Loops &amp; Utilization JSON Feed" href="${escHtml(`${cleanBase}/feed.json`)}">
  <link rel="icon" href="${INLINE_FAVICON_DATA_URI}" type="image/svg+xml">
  <script type="application/ld+json">${webPageLd}</script>
  <script type="application/ld+json">${faqLd}</script>
  <style>${SEO_COMMON_CSS}</style>
</head>
<body>
  <div class="wrap">
    <header>
      <a class="brand" href="/">Loop<span>Guard</span> &middot; ${escHtml(strategy.chainLabel)}</a>
      <nav>
        <a href="/">Live Radar</a>
        <a href="/pendle-morpho-loops">Pendle &times; Morpho Hub</a>
        <a href="${escHtml(bridgeUrl)}" target="_blank" rel="noopener">AgentRoute Bridge</a>
        <a href="https://swap.monis.dpdns.org/" target="_blank" rel="noopener">MoniSwap Solana</a>
        <a href="https://funding.monis.dpdns.org/" target="_blank" rel="noopener">Funding Carry</a>
      </nav>
    </header>

    <section class="hero">
      <h1>${escHtml(strategy.headline)}</h1>
      <p class="lead">${escHtml(strategy.description)} ${escHtml(strategy.riskNote)}</p>
      <div class="cta-row">
        <a class="btn primary" href="${escHtml(bridgeUrl)}" target="_blank" rel="noopener">&#127753; Bridge Collateral via AgentRoute (59 Chains)</a>
        <a class="btn" href="https://swap.monis.dpdns.org/" target="_blank" rel="noopener">&#128737;&#65039; Swap on Solana via MoniSwap</a>
        <a class="btn" href="https://funding.monis.dpdns.org/" target="_blank" rel="noopener">&#128202; Compare Perp Funding Carry</a>
      </div>
    </section>

    <section class="kpis">
      <div class="kpi"><div class="kpi-lbl">Collateral / Borrow</div><div class="kpi-val" style="font-size:16px">${escHtml(strategy.collateral)} / ${escHtml(strategy.borrowAsset)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Protocol &middot; Chain</div><div class="kpi-val sky" style="font-size:16px">${escHtml(strategy.protocol)} &middot; ${escHtml(strategy.chainLabel)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Max LTV / Safe LTV</div><div class="kpi-val amber">${escHtml(strategy.maxLtvPct.toFixed(1))}% / ${escHtml(strategy.safeLtvPct.toFixed(1))}%</div></div>
      <div class="kpi"><div class="kpi-lbl">3&times; Est. Net APR</div><div class="kpi-val ${riskMath.tiers[1].netApr >= 0 ? "teal" : "rose"}">${escHtml(formatSignedPct(riskMath.tiers[1].netApr))}</div></div>
    </section>

    <section class="card">
      <div class="card-hd">
        <h2>Risk Breakdown: Max LTV, Liquidation Buffer &amp; Breakeven Borrow Rate</h2>
        <span class="sub mono">Supply ${escHtml(riskMath.supplyApy.toFixed(2))}% &middot; Borrow ${escHtml(riskMath.borrowApy.toFixed(2))}% (${escHtml(riskMath.source === "live_pendle_morpho" ? "Live Feed" : "Protocol Benchmark")})</span>
      </div>
      <div class="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Leverage Tier</th>
              <th class="num">Effective LTV</th>
              <th class="num">Liquidation Buffer</th>
              <th class="num">Health Factor</th>
              <th class="num">Breakeven Borrow APY</th>
              <th class="num">Est. Net APR</th>
            </tr>
          </thead>
          <tbody>
            ${tierRowsHtml}
          </tbody>
        </table>
      </div>
    </section>

    <section class="grid2">
      <div class="box">
        <h2>Exact Liquidation Buffer &amp; Breakeven Formulas</h2>
        <ul>
          <li><strong>Effective LTV at Leverage L:</strong> <code>LTV(L) = (L &minus; 1) / L</code> (max theoretical leverage <code>${escHtml(riskMath.maxTheoreticalLeverage.toFixed(1))}&times;</code>; safe cap <code>${escHtml(riskMath.safeLeverage.toFixed(1))}&times;</code>).</li>
          <li><strong>Liquidation Buffer:</strong> <code>Buffer = 1 &minus; (LTV(L) / MaxLTV)</code> &mdash; percentage collateral price drop against the borrow asset before liquidation.</li>
          <li><strong>Breakeven Borrow Rate:</strong> <code>Borrow_BE(L) = (L / (L &minus; 1)) &times; Supply APY</code> &mdash; any borrow APY above this threshold flips loop Net APR negative.</li>
        </ul>
      </div>
      <div class="box">
        <h2>${escHtml(strategy.name)} FAQ</h2>
        ${faqs
          .map(
            (f) =>
              `<div class="faq-item"><p class="faq-q">${escHtml(f.q)}</p><p class="faq-a">${escHtml(f.a)}</p></div>`
          )
          .join("\n")}
      </div>
    </section>

    <section class="card">
      <div class="card-hd">
        <h2>${escHtml(liveTableTitle)}</h2>
        <span class="sub mono">Snapshot UTC: ${escHtml(updatedIso)}</span>
      </div>
      <div class="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Live Loop Market</th>
              <th class="num">PT Fixed APY</th>
              <th class="num">Morpho Borrow</th>
              <th class="num">3&times; Net APR</th>
              <th class="num">5&times; Net APR</th>
              <th class="num">Liquidity</th>
            </tr>
          </thead>
          <tbody>
            ${liveRowsHtml}
          </tbody>
        </table>
      </div>
    </section>

    <section class="box" style="margin-bottom:22px">
      <h2>Explore All 10 DeFi Yield Looping Strategies</h2>
      <p>Compare liquidation buffers, max LTV, and live borrow kinks across Ethereum, Base, Arbitrum, and Solana:</p>
      ${renderStrategyLinks(strategy.slug)}
    </section>

    <footer>
      <div>LoopGuard v${escHtml(VERSION)} &middot; Read-only DeFi yield &amp; utilization risk analytics, not financial advice.</div>
      <div>
        <a href="/">Dashboard</a> &middot;
        <a href="/pendle-morpho-loops">Pendle &times; Morpho</a> &middot;
        <a href="/llms.txt">llms.txt</a> &middot;
        <a href="/sitemap.xml">sitemap.xml</a>
      </div>
    </footer>
  </div>
</body>
</html>`;
}

function renderStrategyNotFoundPage(rawSlug, baseUrl = BASE_URL) {
  const cleanBase = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Strategy Not Found | LoopGuard</title>
  <meta name="robots" content="noindex, nofollow">
  <meta name="theme-color" content="#080a0c">
  <link rel="alternate" type="application/rss+xml" title="LoopGuard Live Yield Loops &amp; Utilization RSS Feed" href="${escHtml(`${cleanBase}/feed.xml`)}">
  <link rel="alternate" type="application/feed+json" title="LoopGuard Live Yield Loops &amp; Utilization JSON Feed" href="${escHtml(`${cleanBase}/feed.json`)}">
  <link rel="icon" href="${INLINE_FAVICON_DATA_URI}" type="image/svg+xml">
  <style>${SEO_COMMON_CSS}</style>
</head>
<body>
  <div class="wrap">
    <header>
      <a class="brand" href="/">Loop<span>Guard</span> &middot; DeFi Loop Risk</a>
      <nav><a href="/">Live Radar</a><a href="/pendle-morpho-loops">Pendle &times; Morpho Hub</a></nav>
    </header>
    <section class="hero">
      <h1>Unknown Yield Loop Strategy: <code>${escHtml(rawSlug)}</code></h1>
      <p class="lead">That strategy slug is not tracked. Pick one of our 10 supported DeFi looping strategies below or open <a href="${escHtml(cleanBase)}/">LoopGuard</a>.</p>
      ${renderStrategyLinks("__404__")}
    </section>
  </div>
</body>
</html>`;
}

function renderPendleMorphoSeoPage(snapshot, baseUrl = BASE_URL) {
  const cleanBase = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const canonicalUrl = `${cleanBase}/pendle-morpho-loops`;
  const allYields = Array.isArray(snapshot?.yields) ? snapshot.yields : [];
  const liquidYields = filterYields(allYields, { minLiquidityUsd: 50_000 });
  const topLoops = (liquidYields.length ? liquidYields : allYields).slice(0, 20);
  const utilWatch = Array.isArray(snapshot?.utilizationRisks) ? snapshot.utilizationRisks.slice(0, 12) : [];
  const stats = snapshot?.stats || {};
  const updatedIso = snapshot?.generatedAt ? String(snapshot.generatedAt) : new Date().toISOString();

  const ldJson = safeJsonLd({
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "LoopGuard — Pendle v2 PT × Morpho Blue Leveraged Loop Scanner",
    url: canonicalUrl,
    applicationCategory: "FinanceApplication",
    operatingSystem: "Web",
    description:
      "Live Pendle v2 PT fixed-yield vs Morpho Blue borrow cost scanner computing 1x, 3x, and 5x leveraged loop Net APR and monitoring lending utilization kinks across Ethereum, Base, and Arbitrum.",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD"
    },
    softwareVersion: VERSION
  });

  const loopRowsHtml = topLoops.length
    ? topLoops
        .map((y) => {
          const chainSlug = String(y?.chain || "ethereum").toLowerCase();
          const routeHref = `https://route.monis.dpdns.org/?src=loopguard-seo&chain=${encodeURIComponent(chainSlug)}&tokenIn=USDC`;
          const riskLevel = String(y?.riskLevel || "WATCH");
          const riskClass =
            riskLevel === "SAFE" ? "b-teal" : riskLevel === "DANGER" ? "b-rose" : "b-amber";
          const sourceLabel = y?.borrowSource === "morpho_pt_direct" ? "Direct Morpho PT" : "Chain Benchmark";
          const spread1x = Number(y?.loopSpread1x ?? 0);
          const net3x = Number(y?.loop3xNetApr ?? 0);
          const net5x = Number(y?.loop5xNetApr ?? 0);
          const ptApy = Number(y?.impliedApy ?? 0);
          const borrowApy = Number(y?.borrowApy ?? 0);
          const days = Number(y?.daysToMaturity ?? 0);
          return `<tr>
            <td>
              <div class="mkt-title">${escHtml(y?.name || "Pendle PT")}</div>
              <div class="mkt-meta">
                <span>${escHtml(y?.chainLabel || chainSlug)}</span>
                <span>${escHtml(days)}d to maturity</span>
                <span class="badge ${riskClass}">${escHtml(riskLevel)} (${escHtml(y?.yieldScore ?? 0)})</span>
              </div>
            </td>
            <td class="mono num teal">${escHtml(ptApy.toFixed(2))}%</td>
            <td class="mono num">
              <div>${escHtml(borrowApy.toFixed(2))}%</div>
              <div class="sub">${escHtml(sourceLabel)}</div>
            </td>
            <td class="mono num ${spread1x >= 0 ? "teal" : "rose"}">${escHtml(formatSignedPct(spread1x))}</td>
            <td class="mono num ${net3x >= 0 ? "teal" : "rose"}">${escHtml(formatSignedPct(net3x))}</td>
            <td class="mono num ${net5x >= 0 ? "teal" : "rose"}">${escHtml(formatSignedPct(net5x))}</td>
            <td class="mono num">${escHtml(formatUsd(y?.liquidityUsd || 0))}</td>
            <td>
              <a class="cta-sm" href="${escHtml(routeHref)}" target="_blank" rel="noopener">&#9889; Swap/Bridge Collateral via AgentRoute</a>
            </td>
          </tr>`;
        })
        .join("\n")
    : `<tr><td colspan="8" class="empty">Live Pendle v2 and Morpho Blue feeds are refreshing. Open the <a href="/">LoopGuard Live Desk</a> or query <code>GET /api/yields</code>.</td></tr>`;

  const utilRowsHtml = utilWatch.length
    ? utilWatch
        .map((m) => {
          const chainSlug = String(m?.chain || "ethereum").toLowerCase();
          const routeHref = `https://route.monis.dpdns.org/?src=loopguard-seo&chain=${encodeURIComponent(chainSlug)}&tokenIn=USDC`;
          const riskLevel = String(m?.riskLevel || "WATCH");
          const riskClass = riskLevel === "DANGER" ? "b-rose" : riskLevel === "SAFE" ? "b-teal" : "b-amber";
          return `<tr>
            <td>
              <div class="mkt-title">${escHtml(m?.pair || "Morpho Market")}</div>
              <div class="mkt-meta">
                <span>${escHtml(m?.chainLabel || chainSlug)}</span>
                <span class="badge ${riskClass}">${escHtml(riskLevel)}</span>
              </div>
            </td>
            <td class="mono num ${Number(m?.utilizationPct || 0) >= 88 ? "rose" : "amber"}">${escHtml(Number(m?.utilizationPct || 0).toFixed(1))}%</td>
            <td class="mono num">${escHtml(Number(m?.borrowApy || 0).toFixed(2))}%</td>
            <td class="mono num">${escHtml(formatUsd(m?.supplyUsd || 0))}</td>
            <td class="mono num">${escHtml(formatUsd(m?.liquidityUsd || 0))}</td>
            <td>
              <a class="cta-sm" href="${escHtml(routeHref)}" target="_blank" rel="noopener">&#9889; Swap/Bridge Collateral via AgentRoute</a>
              ${m?.morphoUrl ? `<div class="sub"><a href="${escHtml(m.morphoUrl)}" target="_blank" rel="noopener">View on Morpho</a></div>` : ""}
            </td>
          </tr>`;
        })
        .join("\n")
    : `<tr><td colspan="6" class="empty">No Morpho Blue markets currently exceed the utilization watch threshold, or snapshot is refreshing.</td></tr>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pendle v2 PT &times; Morpho Blue Leveraged Loops — 1x/3x/5x Net APR &amp; Utilization Watch | LoopGuard</title>
  <meta name="description" content="Live Pendle v2 PT fixed-yield vs Morpho Blue borrow APY scanner showing 1x, 3x, and 5x leveraged loop Net APR and lending utilization kink alerts across Ethereum, Base, and Arbitrum.">
  <meta name="theme-color" content="#080a0c">
  <link rel="canonical" href="${escHtml(canonicalUrl)}">
  <meta property="og:title" content="Pendle v2 PT × Morpho Blue Leveraged Loops — Live 1x/3x/5x APR | LoopGuard">
  <meta property="og:description" content="Track live Pendle PT implied APY, Morpho Blue borrow costs, 1x/3x/5x leveraged loop Net APR, and >=88% utilization kink danger zones.">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${escHtml(canonicalUrl)}">
  <meta property="og:image" content="${escHtml(`${cleanBase}/og/default.svg`)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Pendle v2 PT × Morpho Blue Leveraged Loops — Live 1x/3x/5x APR | LoopGuard">
  <meta name="twitter:description" content="Track live Pendle PT implied APY, Morpho Blue borrow costs, 1x/3x/5x leveraged loop Net APR, and >=88% utilization kink danger zones.">
  <meta name="twitter:image" content="${escHtml(`${cleanBase}/og/default.svg`)}">
  <link rel="alternate" type="application/rss+xml" title="LoopGuard Live Yield Loops &amp; Utilization RSS Feed" href="${escHtml(`${cleanBase}/feed.xml`)}">
  <link rel="alternate" type="application/feed+json" title="LoopGuard Live Yield Loops &amp; Utilization JSON Feed" href="${escHtml(`${cleanBase}/feed.json`)}">
  <link rel="icon" href="${INLINE_FAVICON_DATA_URI}" type="image/svg+xml">
  <script type="application/ld+json">${ldJson}</script>
  <style>${SEO_COMMON_CSS}</style>
</head>
<body>
  <div class="wrap">
    <header>
      <a class="brand" href="/">Loop<span>Guard</span> &middot; Pendle PT &times; Morpho Blue</a>
      <nav>
        <a href="/">Live Interactive Desk</a>
        <a href="https://route.monis.dpdns.org/?src=loopguard-seo" target="_blank" rel="noopener">AgentRoute Bridge/Swap</a>
        <a href="https://adityawirawan002.github.io/cross-chain-swap-widget/" target="_blank" rel="noopener">Swap Widget Docs</a>
        <a href="/llms.txt">llms.txt</a>
        <a href="/openapi.json">OpenAPI</a>
      </nav>
    </header>

    <section class="hero">
      <h1>Pendle v2 PT &times; Morpho Blue Leveraged Loop APR &amp; Utilization Watch</h1>
      <p class="lead">Server-rendered fixed-yield carry table comparing live Pendle v2 Principal Token (PT) implied APY against Morpho Blue borrow rates across Ethereum, Base, and Arbitrum, with 1&times;/3&times;/5&times; leveraged Net APR and &ge;88% utilization kink alerts.</p>
      <div class="cta-row">
        <a class="btn primary" href="https://route.monis.dpdns.org/?src=loopguard-seo" target="_blank" rel="noopener">&#9889; Swap/Bridge Collateral via AgentRoute</a>
        <a class="btn" href="/">Open Full Interactive Radar &rarr;</a>
        <a class="btn" href="https://adityawirawan002.github.io/cross-chain-swap-widget/" target="_blank" rel="noopener">Cross-Chain Swap Widget</a>
      </div>
    </section>

    <section class="kpis">
      <div class="kpi"><div class="kpi-lbl">Pendle PT Markets</div><div class="kpi-val">${escHtml(stats.pendleMarketsTotal ?? allYields.length)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Direct Morpho PT Matches</div><div class="kpi-val sky">${escHtml(stats.directMorphoPtMatches ?? 0)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Top 3&times; Loop Net APR</div><div class="kpi-val teal">${escHtml(Number(stats.topLoop3xApr || 0).toFixed(2))}%</div></div>
      <div class="kpi"><div class="kpi-lbl">Utilization Danger (&ge;88%)</div><div class="kpi-val rose">${escHtml(stats.utilizationDangerCount ?? 0)}</div></div>
    </section>

    <section class="card">
      <div class="card-hd">
        <h2>Live Pendle v2 PT &times; Morpho Blue 1&times; / 3&times; / 5&times; Leveraged Loop APR</h2>
        <span class="sub mono">Snapshot UTC: ${escHtml(updatedIso)}</span>
      </div>
      <div class="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Pendle PT Pool</th>
              <th class="num">PT Fixed APY</th>
              <th class="num">Morpho Borrow</th>
              <th class="num">1&times; Spread</th>
              <th class="num">3&times; Net APR</th>
              <th class="num">5&times; Net APR</th>
              <th class="num">Liquidity</th>
              <th>Collateral Routing</th>
            </tr>
          </thead>
          <tbody>
            ${loopRowsHtml}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <div class="card-hd">
        <h2>Morpho Blue Utilization Watch (&ge;75% Watch / &ge;88% Kink Danger)</h2>
        <span class="sub">High utilization triggers steep Morpho AdaptiveCurveIRM borrow spikes and loop inversion risk</span>
      </div>
      <div class="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Morpho Blue Market</th>
              <th class="num">Utilization</th>
              <th class="num">Borrow APY</th>
              <th class="num">Total Supply</th>
              <th class="num">Available Liq</th>
              <th>Bridge / Rebalance</th>
            </tr>
          </thead>
          <tbody>
            ${utilRowsHtml}
          </tbody>
        </table>
      </div>
    </section>

    <section class="box" style="margin-bottom:22px">
      <h2>Browse 10 Leveraged DeFi Yield Looping Strategies</h2>
      <p>Inspect max LTV, liquidation buffers, and breakeven borrow rates across Ethereum, Base, Arbitrum, and Solana:</p>
      ${renderStrategyLinks("")}
    </section>

    <section class="grid2">
      <div class="box">
        <h2>Embed or Launch Cross-Chain Collateral Routing</h2>
        <p>Move USDC, ETH, or stablecoin collateral across Ethereum, Base, Arbitrum, and 59 chains in one click, or drop the widget into your DeFi app:</p>
        <pre>npx @moni73/swap-widget</pre>
        <p><a href="https://adityawirawan002.github.io/cross-chain-swap-widget/" target="_blank" rel="noopener">Open Cross-Chain Swap Widget docs &rarr;</a> &middot; <a href="https://route.monis.dpdns.org/?src=loopguard-seo" target="_blank" rel="noopener">Launch AgentRoute &rarr;</a></p>
      </div>
      <div class="box">
        <h2>Leveraged PT Loop Formula &amp; Kink Risk Notes</h2>
        <ul>
          <li><strong>Net Carry Model:</strong> <code>Net APR(L) = L &times; PT Fixed APY &minus; (L &minus; 1) &times; Borrow APY</code> across 1&times;, 3&times;, and 5&times; leverage.</li>
          <li><strong>Utilization Kink:</strong> when Morpho Blue utilization approaches 88&ndash;90%, borrow APY accelerates sharply and can invert loop carry.</li>
          <li><strong>Read-Only Analytics:</strong> excludes gas, swap price impact, and liquidation penalties; verify LLTV and maturity dates before opening positions.</li>
        </ul>
      </div>
    </section>

    <footer>
      <div>LoopGuard v${escHtml(VERSION)} &middot; Read-only Pendle v2 &amp; Morpho Blue analytics, not financial advice.</div>
      <div>
        <a href="/">Dashboard</a> &middot;
        <a href="/llms.txt">llms.txt</a> &middot;
        <a href="/sitemap.xml">sitemap.xml</a> &middot;
        <a href="/robots.txt">robots.txt</a>
      </div>
    </footer>
  </div>
</body>
</html>`;
}

/* ------------------------------------------------------------------ */
/* Dynamic 1200x630 Pure-SSR OpenGraph SVG Cards                       */
/* ------------------------------------------------------------------ */

function sanitizeOgText(raw, maxLen = 40) {
  return String(raw || "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function renderOgDefaultSvg() {
  const title1 = escHtml("Pendle PT Fixed-Yield");
  const title2Prefix = escHtml("& DeFi ");
  const title2Accent = escHtml("Loop Risk Radar");
  const subhead = escHtml("Live 1x / 3x / 5x Leveraged Net APR · Morpho Blue Utilization Kink Alerts");
  const badge = escHtml("PENDLE PT × MORPHO BLUE");
  const domain = escHtml("yield.monis.dpdns.org");
  const footRight = escHtml("ETHEREUM · BASE · ARBITRUM · FREE MCP");
  const m1Title = escHtml("LEVERAGED LOOP MATH");
  const m1Val = escHtml("1x / 3x / 5x");
  const m1Sub = escHtml("Net APR = L×PT − (L−1)×Borrow");
  const m2Title = escHtml("UTILIZATION WATCH");
  const m2Val = escHtml(">=88% Kink");
  const m2Sub = escHtml("Morpho Blue borrow spike alerts");
  const m3Title = escHtml("STRATEGY PLAYBOOKS");
  const m3Val = escHtml("10 Guides");
  const m3Sub = escHtml("USDe · sUSDe · wstETH · cbETH · JLP");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="LoopGuard Pendle PT Fixed-Yield and DeFi Loop Risk Radar">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#080a0c"/>
      <stop offset="58%" stop-color="#0d1218"/>
      <stop offset="100%" stop-color="#0d1819"/>
    </linearGradient>
    <radialGradient id="glow" cx="85%" cy="16%" r="54%">
      <stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#2dd4bf" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow2" cx="12%" cy="88%" r="44%">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
      <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#222c38" stroke-width="1" opacity="0.55"/>
    </pattern>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#grid)"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <rect width="1200" height="630" fill="url(#glow2)"/>
  <rect x="36" y="36" width="1128" height="558" rx="22" fill="#0e1217" fill-opacity="0.92" stroke="#222c38" stroke-width="1.5"/>

  <!-- Header -->
  <g transform="translate(76, 72)">
    <rect width="54" height="54" rx="14" fill="#080a0c" stroke="#2dd4bf" stroke-width="2.2"/>
    <path d="M17 15v24h20v-5.5H23V15z" fill="#2dd4bf"/>
    <circle cx="37" cy="19" r="4.5" fill="#f59e0b"/>
    <text x="72" y="25" fill="#eeece4" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="26" font-weight="800" letter-spacing="-0.02em">LoopGuard</text>
    <text x="72" y="47" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="13" letter-spacing="0.12em">FIXED-YIELD &amp; LOOP RISK RADAR</text>
  </g>
  <g transform="translate(822, 80)">
    <rect width="302" height="38" rx="19" fill="#0e1b1c" stroke="#2dd4bf" stroke-opacity="0.55" stroke-width="1.5"/>
    <circle cx="22" cy="19" r="5" fill="#2dd4bf"/>
    <text x="38" y="24" fill="#2dd4bf" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="13" font-weight="700" letter-spacing="0.08em">${badge}</text>
  </g>

  <!-- Hero -->
  <text x="76" y="226" fill="#eeece4" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="58" font-weight="800" letter-spacing="-0.03em">${title1}</text>
  <text x="76" y="296" fill="#eeece4" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="58" font-weight="800" letter-spacing="-0.03em">${title2Prefix}<tspan fill="#2dd4bf">${title2Accent}</tspan></text>
  <text x="76" y="348" fill="#8d99a8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="22" font-weight="500">${subhead}</text>

  <!-- Metric Cards -->
  <g transform="translate(76, 390)">
    <rect width="336" height="118" rx="14" fill="#141a22" stroke="#222c38" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">${m1Title}</text>
    <text x="22" y="70" fill="#2dd4bf" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="30" font-weight="800">${m1Val}</text>
    <text x="22" y="98" fill="#8d99a8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${m1Sub}</text>
  </g>
  <g transform="translate(432, 390)">
    <rect width="336" height="118" rx="14" fill="#141a22" stroke="#222c38" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">${m2Title}</text>
    <text x="22" y="70" fill="#f59e0b" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="30" font-weight="800">${m2Val}</text>
    <text x="22" y="98" fill="#8d99a8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${m2Sub}</text>
  </g>
  <g transform="translate(788, 390)">
    <rect width="336" height="118" rx="14" fill="#141a22" stroke="#222c38" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">${m3Title}</text>
    <text x="22" y="70" fill="#38bdf8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="30" font-weight="800">${m3Val}</text>
    <text x="22" y="98" fill="#8d99a8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${m3Sub}</text>
  </g>

  <!-- Footer -->
  <line x1="76" y1="538" x2="1124" y2="538" stroke="#222c38" stroke-width="1"/>
  <text x="76" y="568" fill="#2dd4bf" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="16" font-weight="700">${domain}</text>
  <text x="1124" y="568" text-anchor="end" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="14" letter-spacing="0.06em">${footRight}</text>
</svg>`;
}

export function renderOgStrategySvg(rawSlug) {
  const cleaned = sanitizeOgText(rawSlug, 40);
  const slugKey = cleaned.toLowerCase();
  const strategy = LOOP_STRATEGY_MAP[slugKey] || null;

  const stratName = strategy ? strategy.name : (cleaned || "Custom Loop Strategy");
  const displaySlug = strategy ? strategy.slug : (slugKey || "strategy");
  const chainBadge = strategy
    ? `${strategy.chainLabel.toUpperCase()} · ${strategy.protocol.toUpperCase()}`
    : "PENDLE PT × MORPHO STRATEGY";
  const accent = strategy?.isSolana ? "#38bdf8" : strategy?.chain === "base" ? "#38bdf8" : "#2dd4bf";

  const lev = strategy ? Number(strategy.defaultLeverage || 3) : 3;
  const sup = strategy ? Number(strategy.typicalSupplyApy || 10) : 10;
  const bor = strategy ? Number(strategy.typicalBorrowApy || 5) : 5;
  const netApr = (lev * sup - (lev - 1) * bor).toFixed(1);

  const heroTitle1 = escHtml(stratName.slice(0, 34));
  const heroTitle2Prefix = escHtml("Leveraged Loop ");
  const heroTitle2Accent = escHtml("Risk & Net APR");
  const subhead = escHtml(
    (strategy
      ? `${strategy.collateral} collateral vs ${strategy.borrowAsset} borrow · ${strategy.maxLtvPct}% LLTV`
      : "Live Pendle PT fixed yield, Morpho Blue borrow utilization & liquidation buffer math"
    ).slice(0, 86)
  );
  const badge = escHtml(chainBadge.slice(0, 34));
  const safeName = escHtml(stratName);
  const routePath = escHtml(`yield.monis.dpdns.org/strategies/${displaySlug}`);
  const footRight = escHtml("LIQUIDATION BUFFER · FREE MCP");
  const card1Val = escHtml(strategy ? `${lev}x · ${netApr}%` : "1x / 3x / 5x");
  const card1Sub = escHtml(strategy ? `Ref ${sup.toFixed(1)}% supply vs ${bor.toFixed(1)}% borrow` : "Leveraged Net APR calculator");
  const card2Val = escHtml(strategy ? `${strategy.maxLtvPct}% LLTV` : "LLTV Buffer");
  const card2Sub = escHtml(strategy ? `Safe target LTV: ${strategy.safeLtvPct}%` : "Collateral health & depeg margin");
  const card3Val = escHtml(strategy ? strategy.chainLabel : "Multi-Chain");
  const card3Sub = escHtml(strategy ? strategy.protocol : "Ethereum · Base · Arbitrum");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${safeName} Leveraged Loop Strategy — LoopGuard">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#080a0c"/>
      <stop offset="58%" stop-color="#0d1218"/>
      <stop offset="100%" stop-color="#0d1819"/>
    </linearGradient>
    <radialGradient id="glow" cx="84%" cy="18%" r="52%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
      <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#222c38" stroke-width="1" opacity="0.55"/>
    </pattern>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#grid)"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <rect x="36" y="36" width="1128" height="558" rx="22" fill="#0e1217" fill-opacity="0.92" stroke="#222c38" stroke-width="1.5"/>

  <!-- Header -->
  <g transform="translate(76, 72)">
    <rect width="54" height="54" rx="14" fill="#080a0c" stroke="#2dd4bf" stroke-width="2.2"/>
    <path d="M17 15v24h20v-5.5H23V15z" fill="#2dd4bf"/>
    <circle cx="37" cy="19" r="4.5" fill="#f59e0b"/>
    <text x="72" y="25" fill="#eeece4" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="26" font-weight="800" letter-spacing="-0.02em">LoopGuard</text>
    <text x="72" y="47" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="13" letter-spacing="0.12em">LEVERAGED LOOP STRATEGY SHEET</text>
  </g>
  <g transform="translate(724, 80)">
    <rect width="400" height="38" rx="19" fill="#141a22" stroke="${accent}" stroke-opacity="0.6" stroke-width="1.5"/>
    <circle cx="22" cy="19" r="5" fill="${accent}"/>
    <text x="38" y="24" fill="${accent}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" font-weight="700" letter-spacing="0.06em">${badge}</text>
  </g>

  <!-- Hero -->
  <text x="76" y="226" fill="#eeece4" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="52" font-weight="800" letter-spacing="-0.03em">${heroTitle1}</text>
  <text x="76" y="294" fill="#eeece4" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="52" font-weight="800" letter-spacing="-0.03em">${heroTitle2Prefix}<tspan fill="${accent}">${heroTitle2Accent}</tspan></text>
  <text x="76" y="348" fill="#8d99a8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="21" font-weight="500">${subhead}</text>

  <!-- Metric Cards -->
  <g transform="translate(76, 390)">
    <rect width="336" height="118" rx="14" fill="#141a22" stroke="#222c38" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">MODELED LOOP APR</text>
    <text x="22" y="70" fill="${accent}" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="28" font-weight="800">${card1Val}</text>
    <text x="22" y="98" fill="#8d99a8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${card1Sub}</text>
  </g>
  <g transform="translate(432, 390)">
    <rect width="336" height="118" rx="14" fill="#141a22" stroke="#222c38" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">RISK PARAMETERS</text>
    <text x="22" y="70" fill="#f59e0b" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="28" font-weight="800">${card2Val}</text>
    <text x="22" y="98" fill="#8d99a8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${card2Sub}</text>
  </g>
  <g transform="translate(788, 390)">
    <rect width="336" height="118" rx="14" fill="#141a22" stroke="#222c38" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">VENUE &amp; CHAIN</text>
    <text x="22" y="70" fill="#eeece4" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="28" font-weight="800">${card3Val}</text>
    <text x="22" y="98" fill="#8d99a8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${card3Sub}</text>
  </g>

  <!-- Footer -->
  <line x1="76" y1="538" x2="1124" y2="538" stroke="#222c38" stroke-width="1"/>
  <text x="76" y="568" fill="#2dd4bf" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="16" font-weight="700">${routePath}</text>
  <text x="1124" y="568" text-anchor="end" fill="#8d99a8" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="14" letter-spacing="0.06em">${footRight}</text>
</svg>`;
}

/* ------------------------------------------------------------------ */
/* Live RSS 2.0 & JSON Feed 1.1 Syndication                            */
/* ------------------------------------------------------------------ */

export function escapeXml(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeFeedIsoDate(raw) {
  const ts = Date.parse(String(raw || ""));
  return Number.isFinite(ts) ? new Date(ts).toISOString() : new Date().toISOString();
}

function matchStrategySlugForFeed(hay, chain = "") {
  const lcChain = String(chain || "").toLowerCase();
  for (const strategy of LOOP_STRATEGIES) {
    if (strategy.isSolana) continue;
    if (!strategy.matchRegex.test(hay)) continue;
    if (strategy.chain === lcChain || strategy.chain === "ethereum") {
      return strategy.slug;
    }
  }
  return null;
}

function buildLoopGuardFeedItems(snapshot, baseUrl = BASE_URL) {
  const cleanBase = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const fetchedIso = safeFeedIsoDate(snapshot?.fetchedAt || snapshot?.stats?.generatedAt);
  const allYields = Array.isArray(snapshot?.yields) ? snapshot.yields : [];
  const liquidYields = filterYields(allYields, { minLiquidityUsd: 25_000 });
  const loopPool = liquidYields.length ? liquidYields : allYields;
  const utilPool = Array.isArray(snapshot?.utilizationRisks) ? snapshot.utilizationRisks : [];

  if (!loopPool.length && !utilPool.length) {
    const hubUrl = `${cleanBase}/pendle-morpho-loops`;
    const fallbackText =
      "LoopGuard is actively monitoring Pendle v2 PT fixed-yield 1x/3x/5x leveraged loops and Morpho Blue lending utilization kinks (>=88% DANGER) across Ethereum, Base, and Arbitrum. Live feeds are currently refreshing; bridge collateral across chains via AgentRoute (https://route.monis.dpdns.org/).";
    return [
      {
        id: `loopguard:status:${fetchedIso.slice(0, 16)}`,
        url: hubUrl,
        externalUrl: "https://route.monis.dpdns.org/",
        title: "LoopGuard Live Pendle v2 PT × Morpho Blue Radar — Refreshing Yield Loops & Utilization Alerts",
        summary: fallbackText,
        contentText: fallbackText,
        contentHtml: `<p>${escHtml(fallbackText)}</p><p><a href="${escHtml(hubUrl)}">Open Pendle × Morpho Loop Hub</a> &middot; <a href="https://route.monis.dpdns.org/">Bridge Collateral on AgentRoute</a></p>`,
        publishedIso: fetchedIso,
        tags: ["pendle", "morpho", "defi-yield", "status"]
      }
    ];
  }

  // Reserve up to 8 slots for live Morpho Blue utilization alerts, fill remaining up to 25 with top PT loops.
  const maxTotal = 25;
  const reservedAlerts = Math.min(utilPool.length, 8);
  const selectedLoops = loopPool.slice(0, maxTotal - reservedAlerts);
  const selectedAlerts = utilPool.slice(0, maxTotal - selectedLoops.length);

  const items = [];

  for (let i = 0; i < selectedLoops.length; i++) {
    const row = selectedLoops[i];
    const hay = `${row?.name || ""} ${row?.chain || ""} ${row?.chainLabel || ""} ${row?.morphoPair || ""}`;
    const strategySlug = matchStrategySlugForFeed(hay, row?.chain);
    const itemUrl = strategySlug
      ? `${cleanBase}/strategies/${strategySlug}`
      : `${cleanBase}/pendle-morpho-loops`;
    const chainLabel = String(row?.chainLabel || row?.chain || "Ethereum");
    const name = String(row?.name || `Pendle PT #${i + 1}`);
    const riskLevel = String(row?.riskLevel || "SAFE");
    const impliedApy = Number(row?.impliedApy ?? 0);
    const borrowApy = Number(row?.borrowApy ?? 0);
    const loop3x = Number(row?.loop3xNetApr ?? 0);
    const loop5x = Number(row?.loop5xNetApr ?? 0);
    const spread1x = Number(row?.loopSpread1x ?? 0);
    const liq = formatUsd(Number(row?.liquidityUsd ?? 0));
    const days = Number.isFinite(Number(row?.daysToMaturity)) ? `${Math.round(Number(row.daysToMaturity))}d` : "n/a";
    const morphoPair = String(row?.morphoPair || `Morpho ${row?.borrowAsset || "USDC"}`);
    const routeUrl = `https://route.monis.dpdns.org/?src=loopguard-feed&chain=${encodeURIComponent(String(row?.chain || "ethereum"))}`;

    const title = `[LOOP ${riskLevel}] ${name} (${chainLabel}) — PT ${impliedApy.toFixed(2)}% | 3x ${loop3x.toFixed(2)}% / 5x ${loop5x.toFixed(2)}% Net APR`;
    const summary = `Pendle v2 PT × Morpho Blue loop on ${chainLabel}: PT Fixed ${impliedApy.toFixed(2)}% vs ${morphoPair} borrow ${borrowApy.toFixed(2)}% (1x spread ${spread1x.toFixed(2)}%, 3x Net APR ${loop3x.toFixed(2)}%, 5x Net APR ${loop5x.toFixed(2)}%, liquidity ${liq}, maturity ${days}, risk ${riskLevel}). Bridge collateral via AgentRoute: https://route.monis.dpdns.org/ (${routeUrl}).`;
    const contentHtml = `<p><strong>${escHtml(name)} (${escHtml(chainLabel)})</strong> — Risk: <strong>${escHtml(riskLevel)}</strong></p><p>PT Fixed APY: ${escHtml(impliedApy.toFixed(2))}% &middot; Borrow (${escHtml(morphoPair)}): ${escHtml(borrowApy.toFixed(2))}% &middot; 1x Spread: ${escHtml(spread1x.toFixed(2))}% &middot; 3x Net APR: ${escHtml(loop3x.toFixed(2))}% &middot; 5x Net APR: ${escHtml(loop5x.toFixed(2))}% &middot; Liquidity: ${escHtml(liq)} &middot; Maturity: ${escHtml(days)}.</p><p><a href="${escHtml(itemUrl)}">Analyze Loop on LoopGuard</a> &middot; <a href="${escHtml(routeUrl)}">Bridge Collateral via AgentRoute</a></p>`;

    const tags = Array.from(
      new Set(
        [
          "pendle",
          "morpho",
          "yield-loop",
          String(row?.chain || "ethereum").toLowerCase(),
          riskLevel.toLowerCase(),
          strategySlug
        ].filter(Boolean)
      )
    );

    const rawId = String(row?.id || `${row?.chain || "eth"}:${row?.address || i}`);
    items.push({
      id: `loopguard:loop:${rawId}`,
      url: itemUrl,
      externalUrl: routeUrl,
      title,
      summary,
      contentText: summary,
      contentHtml,
      publishedIso: fetchedIso,
      tags
    });
  }

  for (let i = 0; i < selectedAlerts.length; i++) {
    const m = selectedAlerts[i];
    const hay = `${m?.pair || ""} ${m?.collateralSymbol || ""} ${m?.loanSymbol || ""} ${m?.chainLabel || ""}`;
    const strategySlug = matchStrategySlugForFeed(hay, m?.chain);
    const itemUrl = strategySlug
      ? `${cleanBase}/strategies/${strategySlug}`
      : `${cleanBase}/pendle-morpho-loops`;
    const chainLabel = String(m?.chainLabel || m?.chain || "Ethereum");
    const pair = String(m?.pair || `${m?.collateralSymbol || "Collateral"}/${m?.loanSymbol || "Loan"}`);
    const riskLevel = String(m?.riskLevel || "WATCH");
    const utilPct = Number(m?.utilizationPct ?? 0);
    const borrowApy = Number(m?.borrowApy ?? 0);
    const lltvPct = Number(m?.lltvPct ?? 0);
    const supply = formatUsd(Number(m?.supplyUsd ?? 0));
    const availLiq = formatUsd(Number(m?.liquidityUsd ?? 0));
    const routeUrl = `https://route.monis.dpdns.org/?src=loopguard-util-feed&chain=${encodeURIComponent(String(m?.chain || "ethereum"))}`;

    const title = `[MORPHO UTIL ${riskLevel} ${utilPct.toFixed(1)}%] ${pair} (${chainLabel}) — Borrow ${borrowApy.toFixed(2)}% APY`;
    const summary = `Morpho Blue utilization alert on ${chainLabel} for ${pair}: utilization ${utilPct.toFixed(1)}%, borrow ${borrowApy.toFixed(2)}% APY, LLTV ${lltvPct.toFixed(1)}%, supply ${supply}, available liquidity ${availLiq} (${riskLevel}). Rebalance or bridge collateral via AgentRoute: https://route.monis.dpdns.org/ (${routeUrl}).`;
    const contentHtml = `<p><strong>Morpho Blue Utilization ${escHtml(riskLevel)}</strong>: ${escHtml(pair)} (${escHtml(chainLabel)})</p><p>Utilization: ${escHtml(utilPct.toFixed(1))}% &middot; Borrow APY: ${escHtml(borrowApy.toFixed(2))}% &middot; LLTV: ${escHtml(lltvPct.toFixed(1))}% &middot; Supply: ${escHtml(supply)} &middot; Available Liquidity: ${escHtml(availLiq)}.</p><p><a href="${escHtml(itemUrl)}">Inspect Risk on LoopGuard</a> &middot; <a href="${escHtml(routeUrl)}">Bridge Collateral via AgentRoute</a></p>`;

    const tags = Array.from(
      new Set(
        [
          "morpho",
          "utilization-alert",
          String(m?.chain || "ethereum").toLowerCase(),
          riskLevel.toLowerCase(),
          strategySlug
        ].filter(Boolean)
      )
    );

    const rawId = String(m?.id || `${m?.chain || "eth"}:${m?.marketId || i}`);
    items.push({
      id: `loopguard:util:${rawId}`,
      url: itemUrl,
      externalUrl: routeUrl,
      title,
      summary,
      contentText: summary,
      contentHtml,
      publishedIso: fetchedIso,
      tags
    });
  }

  return items.slice(0, maxTotal);
}

export function renderLoopGuardRssXml(snapshot, baseUrl = BASE_URL) {
  const cleanBase = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const feedUrl = `${cleanBase}/feed.xml`;
  const fetchedIso = safeFeedIsoDate(snapshot?.fetchedAt || snapshot?.stats?.generatedAt);
  const buildRfc2822 = new Date(fetchedIso).toUTCString();
  const items = buildLoopGuardFeedItems(snapshot, cleanBase);

  const itemsXml = items
    .map((item) => {
      const pubRfc2822 = new Date(safeFeedIsoDate(item.publishedIso)).toUTCString();
      const cats = item.tags
        .map((t) => `      <category>${escapeXml(t)}</category>`)
        .join("\n");
      return [
        "    <item>",
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${escapeXml(item.url)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(item.id)}</guid>`,
        `      <pubDate>${escapeXml(pubRfc2822)}</pubDate>`,
        `      <description>${escapeXml(item.summary)}</description>`,
        cats,
        "    </item>"
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    "    <title>LoopGuard — Live Pendle v2 PT × Morpho Blue Yield Loops &amp; Utilization Alerts</title>",
    `    <link>${escapeXml(`${cleanBase}/`)}</link>`,
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml"/>`,
    "    <description>Live Pendle v2 PT fixed-yield 1x/3x/5x leveraged loops and Morpho Blue utilization kink alerts across Ethereum, Base, and Arbitrum, with cross-chain collateral bridging via AgentRoute (https://route.monis.dpdns.org/).</description>",
    "    <language>en-us</language>",
    `    <lastBuildDate>${escapeXml(buildRfc2822)}</lastBuildDate>`,
    "    <ttl>2</ttl>",
    itemsXml,
    "  </channel>",
    "</rss>",
    ""
  ].join("\n");
}

export function renderLoopGuardJsonFeed(snapshot, baseUrl = BASE_URL) {
  const cleanBase = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const items = buildLoopGuardFeedItems(snapshot, cleanBase);

  return {
    version: "https://jsonfeed.org/version/1.1",
    title: "LoopGuard — Live Pendle v2 PT × Morpho Blue Yield Loops & Utilization Alerts",
    home_page_url: `${cleanBase}/`,
    feed_url: `${cleanBase}/feed.json`,
    description:
      "Live Pendle v2 PT fixed-yield 1x/3x/5x leveraged loops and Morpho Blue utilization kink alerts across Ethereum, Base, and Arbitrum, with cross-chain collateral bridging via AgentRoute (https://route.monis.dpdns.org/).",
    icon: `${cleanBase}/favicon.svg`,
    favicon: `${cleanBase}/favicon.svg`,
    language: "en-US",
    authors: [{ name: "LoopGuard", url: `${cleanBase}/` }],
    items: items.map((item) => ({
      id: item.id,
      url: item.url,
      ...(item.externalUrl ? { external_url: item.externalUrl } : {}),
      title: item.title,
      summary: item.summary,
      content_text: item.contentText,
      content_html: item.contentHtml,
      date_published: item.publishedIso,
      tags: item.tags
    }))
  };
}

/* ------------------------------------------------------------------ */
/* Worker Fetch Router                                                 */
/* ------------------------------------------------------------------ */

const PAGE_HTML = "__PAGE_HTML__";

export async function fetch(request, env = {}, ctx = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }

  try {
    if (path === "/" || path === "/index.html") {
      if (request.method === "POST" && path === "/" && (await isRootJsonRpcPost(request))) {
        return handleMcp(request, env);
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for the dashboard.");
      }
      return new Response(PAGE_HTML, { status: 200, headers: HTML_HEADERS });
    }

    if (path === "/pendle-morpho-loops") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for this page.");
      }
      let snapshot = null;
      try {
        snapshot = await getSnapshot(env, { allowStale: true, persist: false });
      } catch {
        snapshot = null;
      }
      const baseUrl = (env?.PUBLIC_BASE_URL || BASE_URL).replace(/\/+$/, "");
      const html = renderPendleMorphoSeoPage(snapshot, baseUrl);
      return new Response(request.method === "HEAD" ? null : html, {
        status: 200,
        headers: HTML_HEADERS
      });
    }

    if (path.startsWith("/strategies/")) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for this page.");
      }
      const rawSlug = path.slice("/strategies/".length);
      let decodedSlug = rawSlug;
      try {
        decodedSlug = decodeURIComponent(rawSlug);
      } catch {
        decodedSlug = rawSlug;
      }
      const baseUrl = (env?.PUBLIC_BASE_URL || BASE_URL).replace(/\/+$/, "");
      const strategy = !decodedSlug.includes("/") ? LOOP_STRATEGY_MAP[decodedSlug.toLowerCase()] : null;
      if (!strategy) {
        const html404 = renderStrategyNotFoundPage(decodedSlug, baseUrl);
        return new Response(request.method === "HEAD" ? null : html404, {
          status: 404,
          headers: HTML_HEADERS
        });
      }
      let snapshot = null;
      try {
        snapshot = await getSnapshot(env, { allowStale: true, persist: false });
      } catch {
        snapshot = null;
      }
      const html = renderLoopStrategyPage(strategy, snapshot, baseUrl);
      return new Response(request.method === "HEAD" ? null : html, {
        status: 200,
        headers: HTML_HEADERS
      });
    }

    if (path === "/og/default.svg") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for OpenGraph cards.");
      }
      return new Response(request.method === "HEAD" ? null : renderOgDefaultSvg(), {
        status: 200,
        headers: OG_SVG_HEADERS
      });
    }

    const ogStrategyMatch = path.match(/^\/og\/strategies\/([^/]+)\.svg$/);
    if (ogStrategyMatch) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for OpenGraph cards.");
      }
      let rawSlug = ogStrategyMatch[1];
      try {
        rawSlug = decodeURIComponent(ogStrategyMatch[1]);
      } catch {
        rawSlug = ogStrategyMatch[1];
      }
      return new Response(request.method === "HEAD" ? null : renderOgStrategySvg(rawSlug), {
        status: 200,
        headers: OG_SVG_HEADERS
      });
    }

    if (path === "/feed.xml") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for the RSS feed.");
      }
      if (request.method === "HEAD") {
        return new Response(null, { status: 200, headers: RSS_FEED_HEADERS });
      }
      let snapshot = null;
      try {
        snapshot = await getSnapshot(env, { allowStale: true, persist: false });
      } catch {
        snapshot = null;
      }
      const baseUrl = (env?.PUBLIC_BASE_URL || BASE_URL).replace(/\/+$/, "");
      return new Response(renderLoopGuardRssXml(snapshot, baseUrl), {
        status: 200,
        headers: RSS_FEED_HEADERS
      });
    }

    if (path === "/feed.json") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for the JSON feed.");
      }
      if (request.method === "HEAD") {
        return new Response(null, { status: 200, headers: JSON_FEED_HEADERS });
      }
      let snapshot = null;
      try {
        snapshot = await getSnapshot(env, { allowStale: true, persist: false });
      } catch {
        snapshot = null;
      }
      const baseUrl = (env?.PUBLIC_BASE_URL || BASE_URL).replace(/\/+$/, "");
      return new Response(JSON.stringify(renderLoopGuardJsonFeed(snapshot, baseUrl), null, 2), {
        status: 200,
        headers: JSON_FEED_HEADERS
      });
    }

    if (path === "/api" || path === "/api/") {
      return jsonResponse({
        ok: true,
        service: SERVICE,
        version: VERSION,
        endpoints: {
          health: "/api/health",
          freeYields: "/api/yields",
          proYields: "/api/pro/yields",
          proAlerts: "/api/pro/alerts",
          proAlertsTest: "POST /api/pro/alerts/test",
          x402Discovery: "/.well-known/x402",
          x402Loops: "/api/x402/loops",
          checkout: "POST /api/checkout",
          activate: "POST /api/activate",
          mcp: "POST /mcp",
          openapi: "/openapi.json",
          llms: "/llms.txt",
          serverJson: "/server.json"
        }
      });
    }

    if (path === "/api/health" || path === "/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET or HEAD for health.");
      }
      if (request.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8", ...CORS }
        });
      }
      const kvBound = isKvBound(env);
      return jsonResponse({
        ok: true,
        service: SERVICE,
        version: VERSION,
        now: new Date().toISOString(),
        storage: storageMode(env),
        chains: Object.values(CHAINS).map((c) => ({
          id: c.id,
          chainId: c.chainId,
          label: c.label
        })),
        signingSecret: Boolean(getCheckoutSecret(env)),
        replayProtection: kvBound,
        alerts: {
          enabled: true,
          cron: "*/5 * * * *",
          dedupHours: SEEN_TTL_SECONDS / 3600,
          utilizationWatchPct: UTILIZATION_WATCH_PCT,
          utilizationDangerPct: UTILIZATION_DANGER_PCT,
          telegramConfigured: Boolean(env.LOOPGUARD_TG_BOT_TOKEN),
          publicChannelConfigured: Boolean(env.LOOPGUARD_TG_BOT_TOKEN && env.PUBLIC_TG_CHANNEL_ID)
        },
        snapshotTtlSeconds: Number(env.SNAPSHOT_TTL_SECONDS || 45),
        pricing: PLANS,
        x402Discovery: "/.well-known/x402",
        x402Endpoints: ["/api/x402/loops"],
        x402PriceAtomic: X402_LOOPS_PRICE_ATOMIC,
        payment: {
          base: { token: USDC_BASE, payTo: PAY_BASE },
          solana: { mint: USDC_SOL, payTo: PAY_SOL }
        },
        disclosure:
          "Public read-only Pendle v2 & Morpho Blue yield and utilization risk analytics. Not financial advice. No custody or execution."
      });
    }

    if (path === "/api/yields") {
      if (request.method !== "GET") {
        return errorResponse(405, "method_not_allowed", "Use GET for yields.");
      }
      return handleYields(request, env, { pro: false });
    }

    if (path === "/api/pro/yields") {
      if (request.method !== "GET") {
        return errorResponse(405, "method_not_allowed", "Use GET for pro yields.");
      }
      return handleYields(request, env, { pro: true });
    }

    if (path === "/.well-known/x402") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for x402 discovery.");
      }
      return handleX402Discovery(request, env);
    }

    if (path === "/api/x402/loops") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET or HEAD for the x402 loops dataset.");
      }
      return handleX402Loops(request, env);
    }

    if (path === "/api/pro/alerts") {
      if (request.method === "GET") return handleGetProAlerts(request, env);
      if (request.method === "POST") return handleSaveProAlerts(request, env);
      if (request.method === "DELETE") return handleDeleteProAlerts(request, env);
      return errorResponse(405, "method_not_allowed", "Use GET, POST, or DELETE for alerts.");
    }

    if (path === "/api/pro/alerts/test") {
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use POST to send a test alert.");
      }
      return handleTestProAlerts(request, env);
    }

    if (path === "/api/checkout") {
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use POST to create a checkout intent.");
      }
      return handleCheckout(request, env);
    }

    if (path === "/api/activate") {
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use POST to activate a pass.");
      }
      return handleActivate(request, env);
    }

    if (path === "/mcp") {
      if (request.method === "DELETE") {
        return new Response(null, { status: 204, headers: CORS });
      }
      if (request.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { ...CORS, "content-type": "application/json; charset=utf-8" }
        });
      }
      if (request.method === "GET") {
        const baseUrl = String(env.PUBLIC_BASE_URL || BASE_URL).replace(/\/+$/, "");
        return jsonResponse(
          {
            ok: true,
            protocol: "mcp-jsonrpc-2.0",
            protocolVersion: "2025-03-26",
            transport: "streamable-http",
            endpoint: `${baseUrl}/mcp`,
            method: "POST",
            discovery: `${baseUrl}/.well-known/mcp.json`,
            serverInfo: { name: SERVICE, version: VERSION },
            auth: "none",
            toolsCount: MCP_TOOLS.length,
            tools: MCP_TOOLS.map((t) => t.name),
            usage: `Send JSON-RPC 2.0 POST requests to ${baseUrl}/mcp (initialize, tools/list, tools/call).`
          },
          200,
          { "cache-control": "public, max-age=300" }
        );
      }
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use POST for MCP JSON-RPC or GET for discovery.");
      }
      return handleMcp(request, env);
    }

    if (path === "/openapi.json") {
      return jsonResponse(OPENAPI, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/llms.txt") {
      return textResponse(
        LLMS_TXT +
        "\n## Agent Discovery\n- Official MCP Registry: org.dpdns.monis/loopguard\n- npm stdio bridge: npx -y loopguard-mcp\n- A2A 0.3.0 Agent Card: https://yield.monis.dpdns.org/.well-known/agent-card.json\n- Execution Rail (0.25% swap/bridge): https://route.monis.dpdns.org/mcp\n",
        "text/plain"
      );
    }
    if (path === "/robots.txt") {
      return textResponse(ROBOTS_TXT, "text/plain");
    }
    if (path === "/.well-known/security.txt" || path === "/security.txt") {
      return textResponse(
        "Contact: https://github.com/adityawirawan002/loopguard/security\nPreferred-Languages: en\nCanonical: https://yield.monis.dpdns.org/.well-known/security.txt\nPolicy: https://yield.monis.dpdns.org/llms.txt\nExpires: 2027-12-31T23:59:59Z\n",
        "text/plain"
      );
    }
    if (path === "/.well-known/mcp.json") {
      return jsonResponse({
        name: "org.dpdns.monis/loopguard",
        title: "LoopGuard DeFi Lending & Yield Loop MCP",
        transport: "streamable-http",
        protocolVersion: "2025-03-26",
        endpoint: "https://yield.monis.dpdns.org/mcp",
        auth: "none",
        registry: "https://registry.modelcontextprotocol.io/v0.1/servers/org.dpdns.monis%2Floopguard/versions/latest",
        glama: "https://glama.ai/mcp/connectors/io.github.adityawirawan002/loopguard",
        executionRail: "https://route.monis.dpdns.org"
      }, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/.well-known/402index-verify.txt") {
      return new Response("1c1df16230c78c3bdacc74583bfda431b6031c2550b4178f60001b9bb18d9733", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300", "access-control-allow-origin": "*" }
      });
    }
    if (path === "/.well-known/glama.json") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for Glama metadata.");
      }
      if (request.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=3600", ...CORS }
        });
      }
      return jsonResponse({ $schema: "https://glama.ai/mcp/schemas/connector.json", maintainers: ["adityawirawan002"] }, 200, { "cache-control": "public, max-age=3600" });
    }
    if (path === "/.well-known/agent-card.json" || path === "/.well-known/agent.json") {
      return jsonResponse({
        protocolVersion: "0.3.0",
        name: "LoopGuard",
        description: "Pendle v2 fixed-yield PT and Morpho Blue / Aave lending utilization kink and leveraged loop monitor with keyless Streamable HTTP MCP and x402 USDC access.",
        url: "https://yield.monis.dpdns.org",
        version: "1.0.1",
        provider: { organization: "Moni", url: "https://monis.dpdns.org" },
        documentationUrl: "https://yield.monis.dpdns.org/llms.txt",
        capabilities: { streaming: false, pushNotifications: false, x402: true, mcp: true },
        defaultInputModes: ["application/json", "text/plain"],
        defaultOutputModes: ["application/json"],
        endpoints: { mcp: "https://yield.monis.dpdns.org/mcp", x402: "https://yield.monis.dpdns.org/.well-known/x402" },
        skills: [
          { id: "yield-loops", name: "Pendle PT & Morpho Loop Scanner", description: "Track fixed-yield spread, borrow utilization kinks, and liquidation buffers." }
        ]
      }, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/e4c9a17b3f5248d0a6e18c4b9d20f73a.txt") {
      return textResponse("e4c9a17b3f5248d0a6e18c4b9d20f73a", "text/plain");
    }
    if (path === "/a94e7c3f8b214d609e5f1a3c7d82b4e6.txt") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET.");
      }
      return textResponse(
        request.method === "HEAD" ? null : "a94e7c3f8b214d609e5f1a3c7d82b4e6",
        "text/plain",
        200,
        { "cache-control": "public, max-age=86400" }
      );
    }
    if (path === "/sitemap.xml") {
      return textResponse(SITEMAP_XML, "application/xml");
    }
    if (path === "/server.json") {
      return jsonResponse(SERVER_JSON, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/favicon.svg" || path === "/favicon.ico") {
      return new Response(request.method === "HEAD" ? null : FAVICON_SVG, {
        status: 200,
        headers: {
          "content-type": "image/svg+xml",
          "cache-control": "public, max-age=86400"
        }
      });
    }

    return errorResponse(404, "not_found", `No route for ${path}.`);
  } catch (error) {
    if (error?.status && error?.code) {
      return errorResponse(error.status, error.code, error.message);
    }
    console.error("loopguard_unhandled", error?.stack || error?.message || String(error));
    return errorResponse(500, "internal_error", "Unexpected error. Try again.");
  }
}

export const exportsFetch = true;
export const exportsScheduled = true;

export default { fetch, scheduled };
