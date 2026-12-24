# AI pricing and limits

Official subscription prices, API token rates, and usage limits for nine providers. The machine-readable snapshot is [`data/pricing.json`](data/pricing.json) (`schema_version` 1.0, updated 2026-12-21). Maintained by Passband Labs.

Numbers come from the provider pages linked below. They go stale. Check the source before you spend against one.

## Snapshot

Token rates are USD per 1 million tokens, input then output. Consumer prices are USD per month unless the cell says otherwise. A dash means this snapshot has no figure.

| Provider | Consumer | API per 1M (in / out) | Limits | Adjustments |
| --- | --- | --- | --- | --- |
| [OpenAI](https://developers.openai.com/api/docs/pricing) | ChatGPT Free $0, Go $8, Plus $20, Pro $100–$500, Business $20–$25/seat. [Plans](https://learn.chatgpt.com/docs/pricing) | GPT-6.3 Astra $8 / $40; GPT-6.2 Sol $2 / $10; GPT-6 Luna $0.10 / $0.50 | Short context ≤272K tokens. Above 272K: 2× input, 1.5× output | Batch 50% off. Cached input 95% off |
| [Anthropic](https://claude.com/pricing) | Claude Free $0, Pro $20 ($17/mo billed annually), Max $100, Ultra $200, Team $20–$125 | — | Up to 1M tokens | Max is 5× Pro and includes $100/mo of API credits. Ultra is 10× weekly, has no 5-hour limit, and includes $200/mo of API credits |
| [Google Gemini](https://ai.google.dev/gemini-api/docs/pricing) | — | Gemini 4 Carbon $4 / $20; Neon $3 / $15; Helium $1.50 / $7.50; Hydrogen $1.50 / $7.50 | 1M tokens | Batch and Flex 50% off. Priority 1.8×. Cache reads 95% off. Cache writes 1.25× starting 2027-01-12 |
| [xAI](https://docs.x.ai/docs/models) | Grok $0–$200 | Grok 4.7 $2 / $6 | 500K tokens | Voice STS $0.08/min |
| [Perplexity](https://www.perplexity.ai/hub/pricing) | Free $0, Pro $17/mo billed annually, Max $167/mo billed annually | — | — | — |
| [Cursor](https://www.cursor.com/pricing) | Hobby $0. Pro, Ultra, and Business: verify on next sync | — | — | — |
| [GitHub Copilot](https://github.com/features/copilot/plans) | Free $0, Pro $10, Pro+ $39, Max $100 | — | — | Copilot Fusion is 30% off through 2026-12-31 |
| [Notion](https://www.notion.com/pricing) | Free $0, Plus $10, Business $20/seat, Enterprise custom | — | Business: 1,500 Standard and 500 Select AI credits per seat per month | — |
| [OpenRouter](https://openrouter.ai/models) | Pay as you go | Pass-through: Gemini Helium $1.50 / $7.50; Mistral 5 Flash $0.084 / $0.24; INTELLECT-4 $0.10 / $0.40 | — | Catalog benchmarks, not a full price list |

## Calculator

Passband Labs maintains a live calculator at <https://passband-labs-ai-cost-calculator.vercel.app/>. Source: [PassbandLabs/ai-cost-calculator](https://github.com/PassbandLabs/ai-cost-calculator).

## Updates

Prices are refreshed on Mondays. Change `data/pricing.json` and this table in the same pull request. To correct a figure, open an [issue](https://github.com/PassbandLabs/ai-pricing-and-limits/issues) or a pull request and include the official page plus the date you checked it.

`verification` is `verified` or `verify_on_next_sync`. Cursor Pro, Ultra, and Business are the second kind: the tier exists here, the dollar amount does not, until the next sync.

## Schema

`data/pricing.json` is the source of truth.

- Top level: `schema_version`, `updated_at`, `maintainer`, `currency` (`USD`), `token_price_unit` (`per_1m_tokens`), `providers`.
- Each provider has `id`, `name`, `sources`, `consumer_plans`, `api_models`, `other_rates`, `limits`, `modifiers`, and `deltas`.
- A plan price is `price.usd`, a `usd_min` / `usd_max` range, or `usd_monthly_billed_annually` when the figure is the monthly price on an annual bill. `price.label` is `custom` or `pass_through` when there is no dollar amount. `price` is `null` when the rate is `verify_on_next_sync`.
- Token rates are `input_usd_per_1m` and `output_usd_per_1m`.
- `modifiers[].discount_fraction` of `0.5` is 50% off. `0.95` on cached input is a 95% discount. Multipliers are `multiplier`, or `input_multiplier` and `output_multiplier` when the two sides differ.
- `deltas` holds time-bounded changes. Gemini cache writes start 2027-01-12. The Copilot Fusion discount runs through 2026-12-31.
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
