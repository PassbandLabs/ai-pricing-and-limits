# Passband Labs — Team AI Spend Audit & CI Guardrail Starter Pack ($79)

**Master Operating Guide | Rate-Card Verified: December 24, 2026**

Audit your team's monthly LLM API bill locally in **30 minutes**—without sending API keys, prompt text, or customer PII outside your network—and enforce budget and context-cliff guardrails in GitHub Actions CI before expensive prompt changes merge.

---

## What Is Included in This Pack

1. **This Master Operating Guide** (`README.md`) — End-to-end 30-minute audit playbook, provider CSV export instructions, GitHub Action deployment guide, CFO/CTO executive brief template, and verified credit-arbitrage negotiation checklist.
2. **3 Production-Validated `passband.budget.json` Templates** (`budgets/`):
   - [`budgets/startup-5k.budget.json`](./budgets/startup-5k.budget.json) — **$5,000/mo cap** (baseline projection: `$3,415.85/mo` across 5 workloads)
   - [`budgets/agency-15k.budget.json`](./budgets/agency-15k.budget.json) — **$15,000/mo cap** (baseline projection: `$12,732.19/mo` across 6 multi-client workloads)
   - [`budgets/enterprise-50k.budget.json`](./budgets/enterprise-50k.budget.json) — **$50,000/mo cap** (baseline projection: `$35,352.10/mo` across 7 enterprise workloads)
3. **Local Zero-Telemetry FinOps Engine** (`packages/passband-cost/`) — Node.js CLI with zero external dependencies, deterministic rate-card math, and GitHub Actions PR annotations.

> **Data Accuracy Notice:** Anthropic API per-token rates (`claude-fable-5.2`, `claude-opus-5.6`, `claude-sonnet-5.6`, `claude-haiku-5.5` <=100K and >100K tiers, `claude-opus-5.5`, `claude-sonnet-5.5`) and Cursor / Grok Build (The X Subscription) plans are verified against official provider documentation (`platform.claude.com/docs/en/about-claude/pricing`, `docs.grok.com/x-subscription/pricing`, `docs.grok.com/build/agents-window/account/teams/pricing`) as of **December 24, 2026**. OpenAI (`gpt-6.3-astra`, `gpt-6.2-sol`, `gpt-6-luna`), Google Gemini 4 (`carbon`, `neon`, `helium`, `hydrogen`), xAI (`grok-4.7`), OpenRouter (`mistral-5-flash`, `intellect-4`), and Claude Max/Ultra included API credit tiers were verified **December 21, 2026**.

---

## Part 1: The 30-Minute Team Spend Audit Playbook

Run every step locally on your laptop or inside your VPC. **Zero prompt content or API keys ever leave your machine.**

### Minute 0–10: Export Your Last 30 Days of Usage CSVs

Export token-count CSVs (no prompt bodies needed) from each provider below, or normalize your internal telemetry logs to the Passband canonical CSV header:

```csv
endpoint,model,requests,input_tokens,cached_input_tokens,cache_write_tokens,output_tokens,avg_context_tokens,is_async_batchable
```

#### Provider-by-Provider Export Guide

| Provider | Where to Export | Native Columns Auto-Mapped by `passband-cost` | Quick Normalization Tip |
| :--- | :--- | :--- | :--- |
| **OpenAI API** | Platform Dashboard → **Usage** → **Export CSV** (group by `model` + `api_key_name` / `project`) | `snapshot_id`/`model`, `num_model_requests`, `n_context_tokens_total`, `n_cached_context_tokens_total`, `n_generated_tokens_total`, `project` | Use one API key or Project per service (`rag-qa`, `nightly-eval`) so Passband attributes spend by endpoint automatically. |
| **Anthropic Console** | Console → **Usage & Billing** → **Export CSV** (group by `model` + `workspace`/`api_key`) | `model`, `uncached_input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens` | Passband automatically sums `uncached_input_tokens + cache_read_input_tokens` and applies the 1.25x cache write multiplier. |
| **Google Gemini API / AI Studio** | Google Cloud Billing / AI Studio → **Reports** → **Export CSV** (or application logs) | `model_id`, `prompt_tokens`, `cached_tokens`, `cache_write_tokens`, `completion_tokens` | Ensure `cache_write_tokens` is populated so the **Jan 12, 2027 1.25x cache write shock** is calculated accurately. |
| **OpenRouter** | OpenRouter Dashboard → **Activity** → **Export CSV** | `model` (strip provider prefix automatically, e.g. `mistralai/mistral-5-flash`), `prompt_tokens`, `completion_tokens`, `requests` | Watch for the **Dec 31, 2026** expiration of the 50% Mistral 5 Flash & Nano promotion. |

### Minute 10–18: Run the Local FinOps Audit

```bash
# 1. Generate a Markdown executive audit blueprint
node packages/passband-cost/bin/passband-cost.js audit path/to/last-30d-usage.csv > audit-report.md

# 2. Export structured JSON for spreadsheets, BI dashboards, or Finance review
node packages/passband-cost/bin/passband-cost.js audit path/to/last-30d-usage.csv --format json > audit-report.json

# 3. Check upcoming pricing catalysts & expiring promos (next 60 days)
node packages/passband-cost/bin/passband-cost.js catalysts --days 60
```

Passband evaluates **5 non-double-counted savings levers** sequentially:
1. **Long-Context Cliff Avoidance (`>272K` tokens):** GPT-6.3 Astra and GPT-6.2 Sol jump to **2x input / 1.5x output** on requests strictly exceeding 272,000 tokens (`$8 -> $16/1M` input and `$40 -> $60/1M` output on Astra). Chunking, sliding windows, or RAG retrieval below 272K eliminates this penalty immediately.
2. **Async Batch / Flex Migration (50% Off):** Any endpoint tagged `is_async_batchable=true` (or named `nightly`, `batch`, `eval`, `bulk`, `offline`, `extract`, `audit`, `backfill`, `review`, `pipeline`) qualifies for **50% off** on OpenAI, Google Gemini, Anthropic, and xAI.
3. **Prompt Caching Optimization (90%–95% Off Reads):** Flags prompts `>= 4,000` tokens with cache hit rates below 65%, modeling realistic 15% write maintenance overhead **and** post-Jan 12, 2027 Gemini 1.25x write pricing so savings are never overstated.
4. **Model Right-Sizing / Tier Routing:** Identifies short-context (`<= 20,000` tokens) flagship calls (`gpt-6.3-astra`, `gemini-4-carbon`, `claude-fable-5.2`, `claude-opus-5.6`, `claude-opus-5.5`) where routing 70% of traffic to balanced-tier models (`gpt-6.2-sol`, `gemini-4-neon`, `claude-sonnet-5.6`, `claude-sonnet-5.5`) lowers per-token spend when flagship capability is unnecessary.
5. **Subscription Credit Arbitrage:** Flags direct API spend that exceeds included monthly API credits on builder/team seats (see Part 5).

### Minute 18–25: Run the Jan 12, 2027 Gemini Cache-Write Stress Test

Starting **January 12, 2027**, Google Gemini 4 API (`Carbon`, `Neon`, `Helium`, `Hydrogen`) moves prompt cache writes from **1.0x to 1.25x** input pricing while keeping cache reads at **95% off (0.05x)**.

```bash
# Example: 100M monthly cache write tokens on Gemini 4 Carbon with 2.0x reuse ratio
node packages/passband-cost/bin/passband-cost.js gemini-cache \
  --model gemini-4-carbon \
  --writes 100 \
  --reads-per-write 2
```

**Break-Even Math to Share with Engineering:**
- **Inline cache writes** (first request serves user + writes cache): Break-even is **`0.26` reads per write** (`0.25 / 0.95`). Caching remains strongly profitable whenever a prefix is reused even once.
- **Dedicated pre-warm writes** (background job warms cache before traffic arrives): Break-even is **`1.32` reads per write** (`1.25 / 0.95`). Any pre-warm job with `< 1.32x` read reuse **loses money** starting Jan 12, 2027—increase cache TTLs or disable pre-warming on low-traffic tenants.

### Minute 25–30: Lock Savings into CI & Deliver the CFO/CTO Brief

1. Pick the matching template from `budgets/` (`startup-5k`, `agency-15k`, or `enterprise-50k`).
2. Copy it to `passband.budget.json` at the root of your repo and paste in your audited workloads.
3. Add the GitHub Action workflow below and send the CFO/CTO brief (Part 4).

---

## Part 2: Deploying the GitHub Action CI Cost Guardrail

### Step 1: Copy and Customize Your Budget File

```bash
# Choose the template closest to your monthly AI spend:
cp offers/team-finops-audit-kit/budgets/startup-5k.budget.json ./passband.budget.json
# Or: agency-15k.budget.json / enterprise-50k.budget.json

# Test locally before pushing:
node packages/passband-cost/bin/passband-cost.js ci-check ./passband.budget.json
```

### Step 2: Add `.github/workflows/passband-cost-guardrail.yml`

```yaml
name: Passband AI Cost Guardrail

on:
  pull_request:
    paths:
      - 'passband.budget.json'
      - 'prompts/**'
      - 'src/ai/**'
  schedule:
    # Weekly Monday 14:00 UTC check for upcoming provider price catalysts
    - cron: '0 14 * * 1'

jobs:
  cost-guardrail:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Run Passband AI Cost Guardrail
        uses: PassbandLabs/ai-pricing-and-limits@1e4a178a26b46279f829c4aacdbf2a658faedb46 # or ./ for in-repo use
        with:
          budget-file: passband.budget.json
```

**What gets blocked automatically on Pull Requests (exit code `2`):**
- Projected monthly spend exceeds `max_monthly_usd` or any individual `max_workload_usd` cap.
- Any workload crosses the `>272,000`-token long-context cliff (`block_long_context_cliff: true`) unless explicitly waived via `"allow_long_context_cliff": true`.
- Any engineer introduces an unapproved model outside `allowed_models`.
- **Non-blocking warnings (`::warning::`)** alert reviewers whenever an upcoming pricing change (e.g., Jan 12, 2027 Gemini 1.25x cache write, Dec 31, 2026 OpenRouter Mistral promo end) falls within 30 days.

### Optional: Local / Self-Hosted API & Slack/Discord Webhooks (`packages/pricing-api`)

If you manage multiple repositories or want Monday COB rate-card diffs formatted for `#ai-finops` in Slack or Discord without managing GitHub schedules, start the included zero-dependency API server locally (`npm run start:api`, port `8787`):

```bash
# Start the self-hosted API server (port 8787)
npm run start:api

# Run CI guardrail via local/self-hosted API
curl -sS -X POST http://127.0.0.1:8787/api/v1/ci-check \
  -H "Authorization: Bearer $PASSBAND_PRO_KEY" \
  -H "Content-Type: application/json" \
  --data @passband.budget.json

# Preview Slack Block Kit, Discord Embed, and HMAC-SHA256 signed webhook payloads
curl -sS -X POST http://127.0.0.1:8787/api/v1/webhook-preview \
  -H "X-API-Key: $PASSBAND_PRO_KEY" \
  -H "Content-Type: application/json" \
  -d '{"mode":"catalysts","days":45,"provider":"google-gemini"}'
```

---

## Part 3: Budget Template Reference Matrix

All three templates in `budgets/` are pre-validated against `packages/passband-cost/ci-guardrail.js` (as of `2026-12-24`):

| Template | Monthly Cap | Projected Spend | Post-Jan 12, 2027 | Headroom | Best For |
| :--- | ---: | ---: | ---: | ---: | :--- |
| `startup-5k.budget.json` | `$5,000.00` | `$3,415.85` | `$3,526.55` (`+$110.70`) | `31.7%` | Seed–Series A SaaS & AI apps |
| `agency-15k.budget.json` | `$15,000.00` | `$12,732.19` | `$13,045.39` (`+$313.20`) | `15.1%` | Multi-client AI studios & dev shops |
| `enterprise-50k.budget.json` | `$50,000.00` | `$35,352.10` | `$36,239.73` (`+$887.63`) | `29.3%` | Multi-team production AI platforms |

---

## Part 4: Copy-Ready CFO / CTO Executive Savings Brief Template

Paste the numbers from `audit-report.md` into the template below for leadership sign-off:

```markdown
# AI Infrastructure FinOps Brief — [Company Name]
**Prepared:** [Date] | **Audit Period:** Last 30 Days | **Rate Cards:** Passband Labs Verified (Dec 24, 2026)

## Executive Summary
- **Current Annualized LLM Run-Rate:** $[current_spend * 12]/yr ($[current_spend]/mo)
- **Projected Post-Jan 12, 2027 Exposure (Unchanged):** +$[jan12_shock]/mo (+$[jan12_shock * 12]/yr)
- **Realistic Recoverable Savings (No Double-Counting):** **$[realistic_savings]/mo ($[annualized_savings]/yr — [pct]% reduction)**
- **Quality & Latency Impact:** Zero user-facing degradation (offline jobs moved to Batch; short-context routing shadow-tested before cutover).

## Savings Breakdown & 30-Day Execution Plan

| Priority | Lever | Target Workloads | Est. Monthly Savings | Owner | Target Date |
| :---: | :--- | :--- | ---: | :--- | :--- |
| P0 | Eliminate >272K Long-Context Cliffs | `[endpoint_1]` | `$[cliff_usd]` | `@eng-lead` | Week 1 |
| P0 | Migrate Async Jobs to 50% Batch/Flex | `[endpoint_2]` | `$[batch_usd]` | `@platform` | Week 1 |
| P1 | Tune Prompt Cache TTLs (Pre-Jan 12) | `[endpoint_3]` | `$[cache_usd]` | `@ml-eng` | Week 2 |
| P1 | Route Short-Context Flagship -> Balanced | `[endpoint_4]` | `$[routing_usd]` | `@product-ai` | Week 3 |
| P2 | Subscription Credit Arbitrage | Founder/Core Eng Seats | `$[arb_usd]` | `@finance` | Week 2 |

## Governance & Guardrail Status
- Deployed `passband.budget.json` with a hard monthly ceiling of **$[max_monthly_usd]/mo**.
- Enabled Passband AI Cost Guardrail in GitHub Actions to block PRs introducing unapproved models, >272K context cliffs, or budget overruns.
```

---

## Part 5: Provider Credit-Arbitrage & Negotiation Checklist

Use these verified December 2026 facts during quarterly SaaS & API vendor reviews:

### 1. Immediate Subscription-to-API Credit Arbitrage (Zero Net Seat Cost)
- [ ] **Anthropic Claude Max (`$100/mo` -> `$100/mo` included API credits):** If any engineer or founder already spends `>= $100/mo` on Anthropic API calls, moving that spend under Claude Max effectively yields the interactive chat/coding seat for **$0 net marginal cost** (verified Dec 21, 2026).
- [ ] **Anthropic Claude Ultra (`$200/mo` -> `$200/mo` included API credits):** Same 100% API credit offset for power users spending `>= $200/mo` on Anthropic API (verified Dec 21, 2026).
- [ ] **GitHub Copilot Credit Multipliers:**
  - Copilot Pro: `$10/mo` includes `$15` credits (`1.5x` face value)
  - Copilot Pro+: `$39/mo` includes `$70` credits (`1.79x` face value; note 30% Fusion promo expires **Dec 31, 2026**)
  - Copilot Max: `$100/mo` includes `$200` credits (`2.0x` face value) across frontier models
- [ ] **Perplexity Pro (`$20/mo` or `$17/mo` annual -> `$40` bonus credits):** Net-positive for research analysts already running web-grounded API queries.

### 2. Promotional Expiration Traps (Action Before Dates Below)
- [ ] **Dec 31, 2026 — OpenRouter Mistral 5 Flash & Nano 50% Promo Ends:** Rates double on Jan 1, 2027. Benchmark `gpt-6-luna` (`$0.10/$0.50`) or `intellect-4` (`$0.10/$0.40`) as fallback economy routers before New Year's Eve.
- [ ] **Dec 31, 2026 — GitHub Copilot Fusion 30% Discount & ChatGPT Business Fast=Standard Promo End:** Audit team seats relying on Fast mode before credit burn spikes.
- [ ] **Jan 12, 2027 — Google Gemini 4 1.25x Cache Write Pricing:** Audit all pre-warmed caches; disable pre-warming on workloads with `< 1.32` reads/write.
- [ ] **Feb 28, 2027 — OpenAI GPT-6.2 Sol Ultrafast Promo Ends:** Standard Priority/Fast mode is `2.0x`; reserve Fast mode strictly for interactive P99 latency paths.

### 3. Enterprise Volume & Committed-Use Negotiation Playbook ($15K+/mo Spend)
- [ ] **Never negotiate on gross spend before auditing:** Eliminate avoidable waste via Batch, Caching, and Cliff elimination *first*, then negotiate committed spend discounts on the **clean baseline** so you don't over-commit to wasted tokens.
- [ ] **Ask for Provisioned Throughput / Committed Spend Rebates at `$15K+/mo`:** Request tiered discounts (typically 10%–20% on 12-month commits) plus dedicated TPM/RPM quota guarantees and waived data-egress/grounding overages (note Google Search grounding is `$14/1K` queries after 5,000 free/mo).
- [ ] **Maintain a dual-provider fallback benchmark:** Keep at least one balanced-tier model from a second provider (`gpt-6.2-sol` <-> `gemini-4-neon` <-> `grok-4.7`) in `allowed_models` so account reps know you can shift 60%+ of volume in a single PR.

---

*Need hands-on engineering execution for an AI bill above $15,000/mo? See [`offers/high-ticket-audit-sow.md`](../high-ticket-audit-sow.md) for the 5-day Done-With-You AI FinOps Audit.*
