# LoopGuard
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-adityawirawan002-loopguard-80c7e057/badge.svg)](https://www.tensorblock.co/mcp/servers/github-adityawirawan002-loopguard-80c7e057)


> **Agent Discovery:** Official MCP Registry [`org.dpdns.monis/loopguard`](https://registry.modelcontextprotocol.io/v0.1/servers/org.dpdns.monis%2Floopguard/versions/latest) · `npx -y loopguard-mcp` · [A2A 0.3.0 Agent Card](https://yield.monis.dpdns.org/.well-known/agent-card.json) · [Glama Connector](https://glama.ai/mcp/connectors/io.github.adityawirawan002/loopguard) · [x402 Manifest](https://yield.monis.dpdns.org/.well-known/x402) · [AgentRoute](https://route.monis.dpdns.org/)

> **Official MCP Registry:** [`org.dpdns.monis/loopguard`](https://registry.modelcontextprotocol.io/v0.1/servers/org.dpdns.monis%2Floopguard/versions/latest) · **Remote MCP (Streamable HTTP):** `https://yield.monis.dpdns.org/mcp` · **Glama:** [Connector](https://glama.ai/mcp/connectors/io.github.adityawirawan002/loopguard)
> **Quick Install (stdio):** `npx -y loopguard-mcp`
> **1-Click Execution:** Need to swap or bridge lending collateral across Base, Arbitrum & Solana? Route non-custodially via [AgentRoute](https://route.monis.dpdns.org/?chain=base&tokenIn=USDC&tokenOut=WETH&amount=500&src=loopguard-gh) (`org.dpdns.monis/agentroute`).

[![loopguard MCP server](https://glama.ai/mcp/servers/adityawirawan002/loopguard/badges/score.svg)](https://glama.ai/mcp/servers/adityawirawan002/loopguard)
[![M8ven Trust](https://m8ven.ai/badge/mcp/adityawirawan002/loopguard)](https://m8ven.ai/mcp/adityawirawan002/loopguard?s=readme)
[![M8ven Score](https://m8ven.ai/badge/mcp/adityawirawan002-loopguard-zzkkgc?v=3819fc64b2f91ef9038c41320d6eabd3)](https://m8ven.ai/mcp/adityawirawan002-loopguard-zzkkgc?s=readme)

**Pendle PT fixed-yield, leveraged DeFi loop Net APR, and Morpho Blue lending utilization risk radar API, free MCP server, dark quant dashboard, and Discord/Telegram push alerts (v1.0.0).**


Live target: **https://yield.monis.dpdns.org**

LoopGuard aggregates 100% public, read-only **Pendle v2** active PT fixed-yield pools across **Ethereum, Base, and Arbitrum** alongside live **Morpho Blue** GraphQL borrow APY, LLTV, and utilization metrics. It computes exact **3× and 5× leveraged PT-loop Net APR** (`L × PT − (L − 1) × Borrow`), flags **utilization kink danger zones (`>= 88%`)**, **borrow-rate inversions (`borrowApy > ptFixedApy`)**, and **imminent PT maturities (`< 14 days`)**, and dispatches 5-minute **Discord Webhook** and **Telegram** push alerts via Cloudflare Cron Triggers. Zero KYC, zero Stripe, zero custody, zero runtime dependencies.

## Glama MCP Directory

[![LoopGuard MCP server](https://glama.ai/mcp/servers/adityawirawan002/loopguard/badge)](https://glama.ai/mcp/servers/adityawirawan002/loopguard)

LoopGuard exposes both a remote **Streamable HTTP MCP 2025-03-26** endpoint (`https://yield.monis.dpdns.org/mcp`) and an embedded zero-dependency **stdio MCP bridge** (`bin/loopguard-mcp.mjs`) for Claude Desktop, Cursor, Windsurf, Cline, and Codex. View on [Glama MCP](https://glama.ai/mcp/connectors/io.github.adityawirawan002/loopguard).

## Live Public Data Sources (Zero API Keys)

| Source | Chains | Fields | Endpoint |
|---|---|---|---|
| **Pendle v2 Active Markets** | Ethereum (`1`), Base (`8453`), Arbitrum (`42161`) | `impliedApy`, `aggregatedApy` / `underlyingApy`, `liquidity`, `pendleApy`, `expiry`, `pt`, `yt` | `GET https://api-v2.pendle.finance/core/v1/{chainId}/markets/active` |
| **Morpho Blue GraphQL** | Ethereum (`1`), Base (`8453`), Arbitrum (`42161`) | `borrowApy`, `netBorrowApy`, `supplyApy`, `utilization`, `lltv`, `supplyAssetsUsd`, `liquidityAssetsUsd` | `POST https://blue-api.morpho.org/graphql` |

## Quantitative Loop & Risk Analytics

- **Leveraged PT-Loop Net APR**: `loopNetApr(L) = L * ptFixedApy - (L - 1) * borrowApy` (computed for both **3×** and **5×** leverage).
- **Exact Morpho PT Matching**: Matches Pendle PT contracts directly to live Morpho Blue PT collateral markets by `(chainId, ptAddress)` (`borrowSource: "morpho_pt_direct"`). Pools without a direct Morpho PT market benchmark against the chain's liquidity-weighted Morpho Blue borrow APY for the matching asset class (`stable`, `eth`, `btc`).
- **Risk Flags & Levels**:
  - `UTILIZATION_SPIKE` (`>= 88%` Morpho utilization -> `DANGER`)
  - `UTILIZATION_WATCH` (`80%–87.99%` utilization -> `WATCH`)
  - `LOOP_INVERTED` (`borrowApy > ptFixedApy` -> `DANGER`)
  - `MATURITY_SOON` (`< 14 days` to PT expiry -> `WATCH`)
  - `LOW_LIQUIDITY` (`< $100,000` Pendle pool liquidity -> `WATCH`)
- **Deterministic `yieldScore` (`0–100`)**: Combines 3× loop net APR, log-scaled liquidity depth, maturity runway, direct Morpho PT market availability, and explicit risk penalties.

## Tiers (Zero KYC, Base or Solana USDC)

| Tier | Access | Price |
|---|---|---|
| **Free** | `GET /api/yields` (top 12 PT yields/loops + top 8 Morpho utilization watch markets), `POST /mcp` (`get_pendle_pt_yields`, `get_lending_utilization_risks`), live web dashboard | **$0** |
| **7-Day Pass** | `GET /api/pro/yields` (up to 100 pools + top 40 utilization markets + CSV export), `get_pro_loop_opportunities` MCP tool, **5-min Discord Webhook & Telegram Push Alerts** | **9 USDC / 7 days** |
| **Pro 30** | Same full Pro Desk & push alerts for 30 days | **25 USDC / 30 days** |

### Self-Serve USDC Payment Addresses
- **Base USDC** (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`): `0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C`
- **Solana USDC** (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`): `AWLoj1kvKdq5BGWVa4BVhUyyp7RUpwYDBS6sfUdHa8DA`

Verify on-chain and receive a stateless HMAC-SHA256 key (`loop_...`) via `POST /api/activate`:

```bash
curl -X POST https://yield.monis.dpdns.org/api/activate \
  -H "content-type: application/json" \
  -d '{"chain":"base","txHash":"0x..."}'
```

## Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | Dark-precision live LoopGuard dashboard + USDC activation modal + Pro push alert controls |
| `GET` | `/api/health` | Service version, chains, storage mode (`kv` / `memory`), signing/replay status, cron config |
| `GET` | `/api/yields` | Free top-12 PT fixed-yield/loop pools + top-8 Morpho utilization watch (`chain`, `minLiquidityUsd`, `minApy`, `risk`, `search`) |
| `GET` | `/api/pro/yields` | Pro top-100 PT loop pools, top-40 utilization stress markets, `?format=csv` (Bearer `loop_...`) |
| `POST` | `/api/activate` | Verify Base/Solana USDC payment (`$9` = 7d, `$25` = 30d) with `LOOPGUARD_KV` idempotent replay protection |
| `GET/POST/DELETE` | `/api/pro/alerts` | Manage Pro Discord Webhook & Telegram push alerts (strict Discord SSRF validation) |
| `POST` | `/api/pro/alerts/test` | Send a live test alert to your configured Discord/Telegram channel |
| `POST` | `/mcp` | Free Streamable HTTP MCP 2025-03-26 JSON-RPC server (3 tools) |
| `GET` | `/openapi.json`, `/llms.txt`, `/robots.txt`, `/sitemap.xml`, `/server.json` | Discovery & registry metadata |

## MCP Setup (Stdio Bridge)

```json
{
  "mcpServers": {
    "loopguard": {
      "command": "npx",
      "args": ["-y", "loopguard-mcp"],
      "env": {
        "LOOPGUARD_PRO_KEY": ""
      }
    }
  }
}
```

## Development & Testing

```bash
npm run build
npm test
npm run preview
```

## License

MIT — see [LICENSE](./LICENSE).

## Native In-Band MCP x402 Settlement ($0.01 USDC/call)

Autonomous AI agents can call `get_pro_loop_opportunities` on `https://yield.monis.dpdns.org/mcp` without an API key by passing `payWithX402: true` (to receive the Coinbase x402 v2 challenge in `_meta["x402/error"]`) and retrying with `params._meta["x402/payment"]` (or HTTP `PAYMENT-SIGNATURE`) settled atomically on Base or Solana USDC (also available directly over HTTP at `https://yield.monis.dpdns.org/api/x402/loops`).
