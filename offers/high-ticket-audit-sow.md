# Passband Labs — Done-With-You AI FinOps Audit
## Executive Scope of Work (SOW)

**Provider:** Passband Labs (`passband-labs-ai-cost-calculator.vercel.app`)  
**Client:** `[Client Company Name]`  
**Target Spend Profile:** Engineering & product teams spending **`$15,000+/month`** across OpenAI, Google Gemini, Anthropic, xAI, and/or OpenRouter APIs.  
**Engagement Window:** **5 Business Days** from kickoff.

---

### 1. Engagement Tiers & Fixed-Fee Pricing

| Tier | Client Monthly AI Spend | Fixed Fee | Included Scope |
| :--- | :--- | ---: | :--- |
| **Growth Team Audit** | `$15,000 – $35,000 / mo` | **`$1,500`** | Up to 10 production workloads, full 5-lever FinOps audit, Jan 12 Gemini cache-write remediation plan, 1 repository CI Cost Guardrail PR, and CFO/CTO executive readout. |
| **Scale / Enterprise Audit** | `$35,000+ / mo` | **`$3,500`** | Up to 30 production workloads across multi-provider stacks, custom shadow-routing benchmark plan, up to 3 repository CI Guardrail PRs, Slack/Discord pricing-diff webhook setup (includes 6 months Passband Cost Pro), and vendor negotiation brief. |

*Note: Any prior purchase of the $79 Team Starter Pack is credited 100% toward either tier.*

---

### 2. Zero-Data-Exfiltration Security Posture
- **No prompt bodies, customer PII, or production API keys** are ever requested or transmitted.
- All billing analysis runs on **aggregated token-count CSV/JSON exports** (model, endpoint/project tag, request count, input/cached/cache-write/output token totals) or inside the Client's own VPC/laptop via Passband Labs' zero-dependency local CLI.

---

### 3. Five-Day Delivery Schedule & Concrete Deliverables

| Day | Milestone | Deliverables |
| :---: | :--- | :--- |
| **Day 1** | **Kickoff & Log Intake** (30-min call) | Map top 10–30 LLM endpoints, export 30–60 days of token-count billing CSVs, confirm latency/SLA constraints per endpoint. |
| **Day 2–3** | **Deep-Dive FinOps Modeling** | Non-double-counted savings model across all 5 levers: (1) `>272K` context-cliff elimination, (2) 50% Batch/Flex migration candidates, (3) prompt cache TTL & **Jan 12, 2027 Gemini 1.25x cache-write** break-even analysis, (4) flagship-to-balanced routing map, (5) subscription/credit arbitrage & expiring promo mitigation. |
| **Day 4** | **CI Guardrail & PR Implementation** | Pull-request-ready `passband.budget.json` + GitHub Actions workflow enforcing hard monthly caps, model allowlists, and `>272K` cliff blocking—plus configured Slack/Discord pricing-diff alerts (Scale tier). |
| **Day 5** | **Executive Readout & Handoff** (45-min call) | Board-ready CFO/CTO Executive Savings Brief, prioritized 30-day engineering ticket backlog with exact dollar impact per PR, and 30-day post-implementation billing check-in. |

---

### 4. Savings Target & Engagement Deliverables

> **Scope & Benchmark:** Passband Labs structures every FinOps Audit Blueprint to identify concrete, annualized, non-double-counted LLM optimization opportunities across the 5 core levers calculated against verified provider rate cards—without requiring degradation of user-facing model quality or latency SLAs.
>
> All findings, unit-economics assumptions, and PR-ready CI guardrails are walked through with your engineering and finance stakeholders at the Day 5 Executive Readout. Any custom commercial guarantee or refund terms must be explicitly approved and appended in writing prior to SOW execution.

---

### 5. Payment Terms & Authorization
- **Schedule:** **50% upon SOW signature** (Stripe Invoice / ACH / Card) to lock Day 1 kickoff; **50% upon delivery** of the Day 5 Executive Readout & CI Guardrail PRs.
- **Confidentiality:** Mutual NDA / confidentiality applies to all usage volumes, architecture notes, and unit economics reviewed during the audit.

| **Client Authorized Signatory** | **Passband Labs Signatory** |
| :--- | :--- |
| Name & Title: \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_ | Name & Title: \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_ |
| Signature & Date: \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_ | Signature & Date: \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_ |
| Selected Tier: `[ ] Growth ($1,500)` `[ ] Scale ($3,500)` | Target Kickoff Date: \_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_\_ |
