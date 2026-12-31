# AI pricing and limits

Official subscription prices, API token rates, and usage limits for nine providers. The machine-readable snapshot is [`data/pricing.json`](data/pricing.json) (`schema_version` 1.0, updated 2026-12-28). Maintained by Passband Labs.

Numbers come from the provider pages linked below. They go stale. Check the source before you spend against one.

## Snapshot

Token rates are USD per 1 million tokens, input then output. Consumer prices are USD per month unless the cell says otherwise. A dash means this snapshot has no figure.

| Provider | Consumer | API per 1M (in / out) | Limits | Adjustments |
| --- | --- | --- | --- | --- |
| [OpenAI](https://developers.openai.com/api/docs/pricing) | ChatGPT Free $0, Go $8, Plus $20, Pro $100–$500, Business $20–$25/seat. [Plans](https://learn.chatgpt.com/docs/pricing) | GPT-6.3 Astra $8 / $40; GPT-6.2 Sol $2 / $10; GPT-6 Luna $0.10 / $0.50 | Short context ≤272K tokens. Above 272K: 2× input, 1.5× output | Batch 50% off. Cached input 95% off. Upcoming: ChatGPT Business Fast-mode promo ends 2026-12-31 (2× after) and OpenAI Sites overages billed from 2027-02-01 (usage shown 2027-01-01) ([Plans](https://learn.chatgpt.com/docs/pricing)); Ultrafast promo (3× Standard) ends 2027-02-28, 6× Standard from 2027-03-01 ([API Pricing](https://developers.openai.com/api/docs/pricing)) |
| [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) | Claude Free $0, Pro $20 ($17/mo billed annually), Max $100, Ultra $200, Team $20–$125 | Fable 5.2 $8 / $40; Opus 5.6 & 5.5 $4 / $20; Sonnet 5.6 & 5.5 $2 / $10; Haiku 5.5 $0.10 / $0.50 (≤100K) or $0.50 / $2.50 (>100K) | Up to 1M tokens (Haiku 5.5 >100K prompts at 5×) | Batch 50% off. 5m cache write 1.25×, 1h 2× (Opus 5.6: $5 / $8). Cache hit: Fable 0.025× ($0.20), Opus 0.05× ($0.20), Sonnet 0.05× ($0.10), Haiku 0.1× ($0.01/$0.05). Fast mode 2× (Fable $16/$80, Opus $8/$40) |
| [Google Gemini](https://ai.google.dev/gemini-api/docs/pricing) | — | Gemini 4 Carbon $4 / $20; Neon $3 / $15; Helium $1.50 / $7.50; Hydrogen $1.50 / $7.50; Gemini 3.8 Flash $0.75 / $3.75 | 1M tokens | Batch and Flex 50% off. Priority 1.8×. Cache reads 95% off (0.05×). Cache writes 1.25× starting 2027-01-12. Gemini 3.8 Flash doubles to $1.50 / $7.50 starting 2027-01-01 |
| [xAI](https://docs.x.ai/docs/models) | Grok $0–$200 | Grok 4.7 $2 / $6 | 500K tokens | Voice STS $0.08/min |
| [Perplexity](https://www.perplexity.ai/hub/pricing) | Free $0, Pro $17/mo billed annually, Max $167/mo billed annually | — | — | — |
| [Cursor / Grok Build](https://docs.grok.com/x-subscription/pricing) | The X Subscription (Grok Build): Free $0, Plus $8 ($80/yr), Premium $30 ($300/yr), Super $100 ($1,000/yr), Ultra $200 ($2,000/yr); Teams $30/$100/$200/seat/mo (monthly only). Legacy Cursor: Hobby $0, Start (India) INR 649, Pro $20, Pro+ $60, Ultra $200, Teams Std $40/seat, Teams Prem $120/seat | — | 3P models (Claude/GPT/Gemini) on Premium+ bill at API list price from prepaid credit from req #1; Teams +$0.25/MTok on eligible 3P requests | Legacy Cursor plans apply to existing customers only |
| [GitHub Copilot](https://github.com/features/copilot/plans) | Free $0, Pro $10, Pro+ $39, Max $100 | — | — | Copilot Fusion is 30% off through 2026-12-31 |
| [Notion](https://www.notion.com/pricing) | Free $0, Plus $10, Business $20/seat, Enterprise custom | — | Business: 1,500 Standard and 500 Select AI credits per seat per month | — |
| [OpenRouter](https://openrouter.ai/models) | Pay as you go. [Pricing](https://openrouter.ai/pricing) | Pass-through (no token markup): Gemini Helium $1.50 / $7.50; Mistral 5 Flash $0.084 / $0.24; INTELLECT-4 $0.10 / $0.40 | — | 5.5% Standard / 8% Business credit-purchase fee charged at credit purchase. BYOK: $25,000/month list-price inference with no fee, then 5%. Catalog benchmarks, not a full price list |

## Calculator

Passband Labs maintains a live calculator at <https://passband-labs-ai-cost-calculator.vercel.app/>. Source: [PassbandLabs/ai-cost-calculator](https://github.com/PassbandLabs/ai-cost-calculator).

## Updates

Prices are refreshed on Mondays. Change `data/pricing.json` and this table in the same pull request. To correct a figure, open an [issue](https://github.com/PassbandLabs/ai-pricing-and-limits/issues) or a pull request and include the official page plus the date you checked it.

`verification` is `verified` or `verify_on_next_sync`. All Anthropic API, OpenRouter fee terms, and Cursor / Grok Build rates in this snapshot are `verified` as of 2026-12-28.

## Schema

`data/pricing.json` is the source of truth.

- Top level: `schema_version`, `updated_at`, `maintainer`, `currency` (`USD`), `token_price_unit` (`per_1m_tokens`), `providers`.
- Each provider has `id`, `name`, `sources`, `consumer_plans`, `api_models`, `other_rates`, `limits`, `modifiers`, and `deltas`.
- A plan price is `price.usd`, a `usd_min` / `usd_max` range, or `usd_monthly_billed_annually` when the figure is the monthly price on an annual bill. `price.label` is `custom` or `pass_through` when there is no dollar amount. `price` is `null` when the rate is `verify_on_next_sync`.
- Token rates are `input_usd_per_1m` and `output_usd_per_1m`.
- `modifiers[].discount_fraction` of `0.5` is 50% off. `0.95` on cached input is a 95% discount. Multipliers are `multiplier`, or `input_multiplier` and `output_multiplier` when the two sides differ.
- `deltas` holds time-bounded changes. Gemini cache writes start 2027-01-12. Gemini 3.8 Flash doubles on 2027-01-01 ($0.75 / $3.75 to $1.50 / $7.50). The Copilot Fusion discount runs through 2026-12-31. ChatGPT Business Fast-mode promo ends 2026-12-31 ([ChatGPT Pricing](https://learn.chatgpt.com/docs/pricing)). OpenAI Sites overages are billed from 2027-02-01 ([ChatGPT Pricing](https://learn.chatgpt.com/docs/pricing)). OpenAI Ultrafast promo ends 2027-02-28, with 6× Standard from 2027-03-01 ([OpenAI API Pricing](https://developers.openai.com/api/docs/pricing)).
- An empty `api_models` array means this snapshot has no per-token rate for that provider.

License: [MIT](LICENSE), Passband Labs.

## FinOps CLI, CI Cost Guardrail & Serverless API

This repository also includes the zero-dependency `passband-cost` CLI, reusable GitHub Action ([`action.yml`](action.yml), `uses: ./` in-repo or `PassbandLabs/ai-pricing-and-limits@1e4a178a26b46279f829c4aacdbf2a658faedb46`), and local/self-hosted `/api/v1/*` Pricing-Diff API (`packages/pricing-api/`, start with `npm run start:api`):

```bash
# Audit an OpenAI, Anthropic, Gemini, or OpenRouter usage CSV locally (zero uploads)
node packages/passband-cost/bin/passband-cost.js audit data/samples/openai_usage_sample.csv

# Model the Jan 12, 2027 Gemini 4 1.25x cache write pricing change
node packages/passband-cost/bin/passband-cost.js gemini-cache --model gemini-4-carbon --writes 250 --reads-per-write 2

# Enforce repo budget caps & >272K context cliff guardrails in CI
node packages/passband-cost/bin/passband-cost.js ci-check passband.budget.example.json

# Run full test suite (CLI + Serverless API)
npm test
```

## Team Audit Pack

A team runbook and ready-made budget templates (startup 5k, agency 15k, enterprise 50k) are available as a paid pack at <https://passbandlabs.gumroad.com/>.

Live calculator: <https://passband-labs-ai-cost-calculator.vercel.app/> | Passband Labs catalog: <https://passbandlabs.gumroad.com/>
