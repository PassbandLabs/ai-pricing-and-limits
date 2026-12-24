# Passband Labs — Copy-Ready Gumroad & Stripe Product Listings

Ready to paste directly into **Gumroad** or **Stripe Payment Links / Checkout** with zero editing required.

---

# PRODUCT 1: $79 One-Time — Team AI Spend Audit & CI Guardrail Starter Pack

## Listing Title
**Team AI Spend Audit & CI Guardrail Starter Pack (Dec 2026 Verified Rate Cards)**

## Price & Billing
- **Price:** `$79` USD (one-time payment, unlimited team seats, lifetime updates for v1.x)
- **Stripe Product Name:** `Passband Team AI Spend Audit & CI Guardrail Starter Pack`
- **Stripe Tax Code:** `txcd_10103001` (Software as a Service / Digital Dev Tooling)

## Headline & Hero Copy
**Stop Burning 30%–55% of Your AI Budget on Silent Context Cliffs, Uncached Prompts, and Upcoming 2027 Price Hikes.**

Audit your team's entire OpenAI, Anthropic, Google Gemini, xAI, and OpenRouter spend locally in **30 minutes**—without uploading API keys or prompt data—and deploy a GitHub Actions CI Guardrail that blocks expensive prompt regressions before they merge.

## The Problem (Why Teams Lose $2K–$15K/mo Silently)
Most engineering teams only notice an AI cost spike when the credit card statement hits at the end of the month:
- **The 272K Context Cliff:** One extra chunk on GPT-6.3 Astra or GPT-6.2 Sol triggers a **2x input / 1.5x output** surcharge across the entire request (`$8 -> $16/1M` input, `$40 -> $60/1M` output).
- **The Jan 12, 2027 Gemini Cache-Write Shock:** Gemini 4 API moves prompt cache writes from **1.0x to 1.25x** on January 12, 2027. Pre-warmed caches with `< 1.32` reads per write will silently lose money unless TTLs are tuned now.
- **Expiring Dec 31, 2026 Promos:** OpenRouter's 50% off Mistral 5 Flash/Nano and GitHub Copilot's 30% Fusion discount expire at year-end.
- **50% Batch/Flex Discounts Left on the Table:** Nightly evals, document extraction, and PR reviews running on synchronous endpoints pay **2x** what they should.

## What You Get Immediately After Checkout
1. **Master 30-Minute Team FinOps Operating Guide (`README.md`)** — Exact step-by-step CSV export playbooks for OpenAI, Anthropic, Google Gemini, and OpenRouter, plus exact CLI commands.
2. **3 Production-Validated `passband.budget.json` Templates:**
   - `startup-5k.budget.json` ($5K/mo cap, 5 realistic SaaS workloads)
   - `agency-15k.budget.json` ($15K/mo cap, 6 multi-client workloads)
   - `enterprise-50k.budget.json` ($50K/mo cap, 7 multi-provider platform workloads)
3. **Zero-Telemetry Local Audit Engine & GitHub Actions CI Guardrail (`packages/passband-cost`)** — Runs 100% locally in Node.js with zero external npm dependencies. Posts pass/fail spend tables directly on Pull Requests.
4. **Copy-Ready CFO / CTO Executive Savings Brief Template** — Turn raw token math into a board-ready 30-day savings plan with zero double-counting.
5. **Verified Dec 2026 Credit-Arbitrage & Negotiation Checklist** — Leverage Claude Max (`$100` API credits), Claude Ultra (`$200` API credits), Copilot Pro+/Max credit multipliers, and dual-provider fallback benchmarks.

## ROI Math
If your team spends just `$2,000/mo` on LLM APIs, eliminating a single uncached prompt or migrating one nightly eval pipeline to 50% Batch saves **$400–$800/mo**—paying back this `$79` starter pack **5x–10x in the first 30 days**.

## FAQ
- **Does any prompt data or API key leave our network?** No. The audit engine parses local token-count CSVs offline using Node.js built-ins only.
- **Which providers are supported?** OpenAI (`gpt-6.3-astra`, `gpt-6.2-sol`, `gpt-6-luna`), Google Gemini 4 (`carbon`, `neon`, `helium`, `hydrogen`), xAI (`grok-4.7`), OpenRouter (`mistral-5-flash`, `intellect-4`), and Anthropic Claude reference benchmarks (`opus`, `sonnet`, `haiku`).
- **What if we spend $15K+/mo and want Passband Labs to run the audit with our engineers?** Your `$79` purchase is 100% credited toward our Done-With-You AI FinOps Audit (`$1,500–$3,500`).

## Post-Purchase Receipt / Delivery Email Copy
> **Subject:** Your Passband Labs Team AI Spend Audit & CI Guardrail Starter Pack
>
> Thanks for grabbing the Starter Pack! Here is how to find your first $1,000+/mo in AI savings in the next 30 minutes:
> 1. Unzip the pack and open `offers/team-finops-audit-kit/README.md`.
> 2. Export your last 30 days of token usage CSV from OpenAI, Anthropic, Gemini, or OpenRouter.
> 3. Run `node packages/passband-cost/bin/passband-cost.js audit your-usage.csv` locally.
> 4. Copy the matching budget template from `budgets/` to `passband.budget.json` and enable the GitHub Action.
>
> Want automated weekly Monday rate-card diffs for Slack/Discord? See the self-hosted `packages/pricing-api` server (`npm run start:api`) included in the repository.

---

# PRODUCT 2: $49/mo Subscription — Passband Cost Pro [DRAFT — Pending Live Checkout & Hosted API Deploy]

## Listing Title
**Passband Cost Pro — Hosted AI Pricing-Diff API, CI Guardrail & Slack/Discord Webhooks**

## Price & Billing
- **Price:** `$49` USD / month (cancel anytime; annual option `$490/yr` — 2 months free)
- **Stripe Product Name:** `Passband Cost Pro (Monthly)`
- **Stripe Lookup Key:** `passband_cost_pro_monthly_49`

## Headline & Hero Copy
**Never Get Blindsided by an LLM Price Hike, Promo Expiration, or Runaway PR Again.**

Passband Cost Pro connects your engineering org directly to our verified Monday COB rate-card feed—delivering **Slack Block Kit alerts**, **Discord Embeds**, **HMAC-SHA256 signed webhooks**, and **hosted CI Cost Guardrail checks** via a single API key.

## What Is Included in Passband Cost Pro ($49/mo)
- **1,000 API Requests / Hour** (`X-Passband-Plan: pro` vs `60/hr` Free tier) with ETag caching and CORS support.
- **Hosted CI Cost Guardrail Endpoint (`POST /api/v1/ci-check`)** — Evaluate `passband.budget.json` across unlimited repositories and CI systems (GitHub Actions, GitLab CI, Buildkite, CircleCI) and receive ready-to-post PR Markdown tables.
- **Slack, Discord & Signed Webhook Alert Engine (`POST /api/v1/webhook-preview` + `POST /api/v1/diff`)** — Ready-to-deliver **Slack Block Kit**, **Discord Embeds**, and **HMAC-SHA256 signed generic webhooks** (`X-Passband-Signature: t=<unix>,v1=<hex>`) for every rate-card change and upcoming pricing catalyst.
- **Weekly Verified Monday COB Rate-Card Syncs** — Continuous verification across OpenAI, Google Gemini, Anthropic, xAI, GitHub Copilot, and OpenRouter so your budget guardrails never drift out of date.
- **Includes the $79 Team Audit Starter Pack** at no extra cost for active Pro subscribers.

## Free vs. Pro Comparison Table

| Feature | Free Tier (`$0`) | Passband Cost Pro (`$49/mo`) |
| :--- | :---: | :---: |
| Verified Rate-Card API (`GET /api/v1/pricing`) | 60 req/hr | **1,000 req/hr** |
| Upcoming Catalyst Radar (`GET /api/v1/catalysts`) | Included | **Included** |
| FinOps CSV/JSON Audit API (`POST /api/v1/audit`) | Included | **Included** |
| Rate-Card Diff Engine (`POST /api/v1/diff`) | Included | **Included** |
| Hosted CI Guardrail API (`POST /api/v1/ci-check`) | Local CLI only | **Hosted API + PR Markdown** |
| Slack Block Kit / Discord / HMAC Webhook Engine | — | **Full Access** |
| Weekly Verified Monday Rate-Card Diff Alerts | — | **Included** |

## Developer Quickstart Snippet (Local / Self-Hosted Server via `npm run start:api`)
```bash
# Start local/self-hosted server on port 8787
npm run start:api

# Authenticate with your configured key via Bearer token or X-API-Key
curl -sS -X POST http://127.0.0.1:8787/api/v1/webhook-preview \
  -H "Authorization: Bearer pb_pro_xxxxxxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{"mode":"catalysts","days":45}'
```

## Stripe Checkout Metadata & Onboarding Note
- Provisioning: Generate a unique `pb_pro_<24_hex>` key on `checkout.session.completed`, append to `PASSBAND_PRO_KEYS` (or KV store), and email key + OpenAPI 3.1 spec link (`packages/pricing-api/openapi.yaml`).
- Upgrade CTA copy for 401/429 API responses: *"Upgrade to Passband Cost Pro ($49/mo) for 1,000 req/hr, hosted CI Cost Guardrail checks, and Slack/Discord/HMAC pricing-diff webhooks."*
