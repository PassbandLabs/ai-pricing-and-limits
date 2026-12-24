'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const {
  loadPricing,
  parseUsageData,
  auditUsage,
  simulateGeminiCacheImpact,
} = require('../packages/passband-cost/index');
const { getUpcomingCatalysts, diffPricingDatasets } = require('../packages/passband-cost/diff');
const { runCiCheck } = require('../packages/passband-cost/ci-guardrail');

const ROOT = path.resolve(__dirname, '..');
const BIN = path.join(ROOT, 'packages/passband-cost/bin/passband-cost.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('Running Passband Labs FinOps Test Suite...\n');

const pricing = loadPricing();

test('1. Canonical pricing.json contains all 10 verified providers & key catalysts', () => {
  assert(pricing.api_models.length >= 10, 'Expected >= 10 API models');
  assert(pricing.subscriptions.length >= 10, 'Expected >= 10 subscription plans');
  const jan12 = pricing.upcoming_catalysts.find((c) => c.effective_date === '2027-01-12');
  assert(jan12, 'Missing Jan 12, 2027 Gemini cache write catalyst');
});

test('2. OpenAI usage CSV audit detects >272K cliffs, Batch 50%, caching & routing without double-counting', () => {
  const csv = fs.readFileSync(path.join(ROOT, 'data/samples/openai_usage_sample.csv'), 'utf8');
  const recs = parseUsageData(csv);
  assert.strictEqual(recs.length, 8);
  const report = auditUsage(recs, pricing, { asOfDate: '2026-12-22' });
  assert(report.summary.current_spend_usd > 5000, 'Expected significant multi-agent bill');
  assert(report.levers.long_context_cliff_usd > 1000, 'Expected >272K cliff savings detected');
  assert(report.levers.batch_api_usd > 1000, 'Expected Batch API savings detected');
  assert(report.levers.model_routing_usd > 50, 'Expected short-prompt routing savings');
  assert(
    report.summary.realistic_optimized_spend_usd < report.summary.current_spend_usd,
    'Optimized spend must be lower than current spend'
  );
  assert(report.summary.realistic_optimized_spend_usd > 0, 'Optimized spend must remain positive');
});

test('3. Gemini usage CSV audit detects Jan 12, 2027 1.25x cache write shock', () => {
  const csv = fs.readFileSync(path.join(ROOT, 'data/samples/gemini_usage_sample.csv'), 'utf8');
  const recs = parseUsageData(csv);
  const report = auditUsage(recs, pricing, { asOfDate: '2026-12-22' });
  assert(report.summary.jan12_2027_cache_write_shock_usd > 200, 'Expected Jan 12 shock > $200/mo');
});

test('4. Anthropic usage CSV audit catches Claude Max/Ultra included API credit arbitrage', () => {
  const csv = fs.readFileSync(path.join(ROOT, 'data/samples/anthropic_usage_sample.csv'), 'utf8');
  const recs = parseUsageData(csv);
  const report = auditUsage(recs, pricing, { asOfDate: '2026-12-22' });
  assert(report.arbitrage.length >= 1, 'Expected Anthropic subscription credit arbitrage');
  assert(report.arbitrage[0].plan.includes('Claude Ultra'), 'Expected Claude Ultra recommendation');
});

test('5. Gemini Jan 12 cache simulation math is exact (inline vs pre-warm break-even)', () => {
  const inlineRes = simulateGeminiCacheImpact(
    { model: 'gemini-4-carbon', cache_write_millions: 100, reads_per_write: 2, prewarm_separate_write: false },
    pricing
  );
  // Pre: 100*4*1 + 200*4*0.05 = 400 + 40 = $440
  // Post: 100*4*1.25 + 200*4*0.05 = 500 + 40 = $540 (+$100)
  assert.strictEqual(inlineRes.pre_jan12_usd, 440);
  assert.strictEqual(inlineRes.post_jan12_usd, 540);
  assert.strictEqual(inlineRes.jan12_monthly_increase_usd, 100);
  assert.strictEqual(inlineRes.break_even_reads_per_write_inline, 0.26);
  assert.strictEqual(inlineRes.break_even_reads_per_write_prewarm, 1.32);

  // Pre-warm mode at 1.0x reuse must lose money post-Jan 12!
  const losingPrewarm = simulateGeminiCacheImpact(
    { model: 'gemini-4-carbon', cache_write_millions: 100, reads_per_write: 1.0, prewarm_separate_write: true },
    pricing
  );
  assert.strictEqual(losingPrewarm.caching_still_profitable_post_jan12, false);
});

test('6. Pricing diff engine & catalyst scanner detect price hikes and upcoming expirations', () => {
  const cats = getUpcomingCatalysts(pricing, { today: '2026-12-22', horizonDays: 30 });
  assert(cats.length >= 3, 'Expected >= 3 catalysts within 30 days of Dec 22, 2026');
  const modified = JSON.parse(JSON.stringify(pricing));
  modified.verified_date = '2026-12-28';
  modified.api_models[0].input_per_1m = 9.0;
  const diff = diffPricingDatasets(pricing, modified);
  assert.strictEqual(diff.high_severity_count, 1);
  assert.strictEqual(diff.changes[0].type, 'price_increase');
});

test('7. CI Cost Guardrail passes healthy budget and blocks >272K cliff / budget overrun', () => {
  const example = JSON.parse(fs.readFileSync(path.join(ROOT, 'passband.budget.example.json'), 'utf8'));
  const okRes = runCiCheck(example, pricing, { today: '2026-12-22' });
  assert.strictEqual(okRes.passed, true, 'Example budget should pass');
  assert(okRes.warnings.length >= 1, 'Should emit upcoming Jan 12 / Gemini warning');

  const badBudget = JSON.parse(JSON.stringify(example));
  badBudget.workloads[0].avg_input_tokens = 310000; // Crosses 272K cliff!
  const failRes = runCiCheck(badBudget, pricing, { today: '2026-12-22' });
  assert.strictEqual(failRes.passed, false, 'Expected guardrail to block >272K cliff');
});

test('8. CLI executes cleanly end-to-end (validate, audit, catalysts, ci-check)', () => {
  const outVal = execFileSync(process.execPath, [BIN, 'validate'], { encoding: 'utf8' });
  assert(outVal.includes('OK:'), 'Expected validate OK');
  const outAudit = execFileSync(process.execPath, [BIN, 'audit', path.join(ROOT, 'data/samples/openai_usage_sample.csv')], {
    encoding: 'utf8',
  });
  assert(outAudit.includes('Passband Labs — AI Spend & Savings Audit Blueprint'));
  const outCi = execFileSync(process.execPath, [BIN, 'ci-check', path.join(ROOT, 'passband.budget.example.json')], {
    encoding: 'utf8',
  });
  assert(outCi.includes('PASS'));
});

test('9. Dec 24 verified Anthropic API & Cursor/Grok Build rates are synced across pricing files', () => {
  assert.strictEqual(pricing.verified_date, '2026-12-24');
  const byId = new Map(pricing.api_models.map((m) => [m.id, m]));
  const expectedClaude = [
    ['claude-fable-5.2', 8, 40, 0.025],
    ['claude-opus-5.6', 4, 20, 0.05],
    ['claude-sonnet-5.6', 2, 10, 0.05],
    ['claude-haiku-5.5', 0.1, 0.5, 0.1],
    ['claude-haiku-5.5-long', 0.5, 2.5, 0.1],
    ['claude-opus-5.5', 4, 20, 0.05],
    ['claude-sonnet-5.5', 2, 10, 0.05],
  ];
  for (const [id, inp, out, cacheMult] of expectedClaude) {
    const m = byId.get(id);
    assert(m, `Missing verified model ${id}`);
    assert.strictEqual(m.verified, true, `${id} must have verified=true`);
    assert.strictEqual(m.last_verified, '2026-12-24', `${id} must have last_verified=2026-12-24`);
    assert.strictEqual(m.input_per_1m, inp, `${id} input mismatch`);
    assert.strictEqual(m.output_per_1m, out, `${id} output mismatch`);
    assert.strictEqual(m.cached_input_multiplier, cacheMult, `${id} cache multiplier mismatch`);
    assert.strictEqual(m.cache_write_multiplier, 1.25, `${id} 5m cache write multiplier mismatch`);
  }
  const subById = new Map(pricing.subscriptions.map((s) => [s.id, s]));
  assert.strictEqual(subById.get('x-premium').monthly_usd, 30);
  assert.strictEqual(subById.get('grok-build-teams-100').monthly_usd, 100);
  assert.strictEqual(subById.get('cursor-pro-legacy').legacy, true);
  assert.strictEqual(subById.get('cursor-pro-legacy').monthly_usd, 20);
  assert(!subById.has('cursor-pro'), 'Unverified cursor-pro must be replaced by cursor-pro-legacy');

  const rootPricing = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/pricing.json'), 'utf8'));
  assert.strictEqual(rootPricing.updated_at, '2026-12-24');
  const anth = rootPricing.providers.find((p) => p.id === 'anthropic');
  assert.strictEqual(anth.api_models.length, 7);
  const cur = rootPricing.providers.find((p) => p.id === 'cursor');
  assert(cur.consumer_plans.every((p) => p.price !== null && p.verification === 'verified'));
});

test('10. CSV matcher routes Haiku 5.5 prompts <=100K to $0.10/$0.50 and >100K to claude-haiku-5.5-long ($0.50/$2.50)', () => {
  const { normalizeModelId } = require('../packages/passband-cost/csv-parser');
  assert.strictEqual(normalizeModelId('claude-haiku-5.5', 100000), 'claude-haiku-5.5');
  assert.strictEqual(normalizeModelId('claude-haiku-5.5', 100001), 'claude-haiku-5.5-long');
  assert.strictEqual(normalizeModelId('claude-haiku-5.5-long'), 'claude-haiku-5.5-long');

  const haikuCsv = [
    'date,model,endpoint,requests,input_tokens,cached_input_tokens,output_tokens,avg_context_tokens',
    '2026-12-24,claude-haiku-5.5,short-triage,100,2000000,0,500000,20000',
    '2026-12-24,claude-haiku-5.5,boundary-100k,10,1000000,0,100000,100000',
    '2026-12-24,claude-haiku-5.5,long-explicit-context,10,1500000,0,200000,150000',
    '2026-12-24,anthropic/claude-haiku-5.5,long-inferred-context,5,600000,0,100000,',
  ].join('\n');

  const recs = parseUsageData(haikuCsv);
  assert.strictEqual(recs.length, 4);
  assert.strictEqual(recs[0].model, 'claude-haiku-5.5');
  assert.strictEqual(recs[1].model, 'claude-haiku-5.5');
  assert.strictEqual(recs[2].model, 'claude-haiku-5.5-long');
  assert.strictEqual(recs[3].model, 'claude-haiku-5.5-long');

  const report = auditUsage(recs, pricing, { asOfDate: '2026-12-24' });
  // Row 0: 2M*$0.10 + 0.5M*$0.50 = $0.20 + $0.25 = $0.45
  // Row 1: 1M*$0.10 + 0.1M*$0.50 = $0.10 + $0.05 = $0.15
  // Row 2: 1.5M*$0.50 + 0.2M*$2.50 = $0.75 + $0.50 = $1.25
  // Row 3: 0.6M*$0.50 + 0.1M*$2.50 = $0.30 + $0.25 = $0.55
  // Total = $2.40
  const approx = (actual, expected) => assert(Math.abs(actual - expected) < 1e-9, `Expected ${expected}, got ${actual}`);
  approx(report.rows[0].current_usd, 0.45);
  approx(report.rows[1].current_usd, 0.15);
  approx(report.rows[2].current_usd, 1.25);
  approx(report.rows[3].current_usd, 0.55);
  assert.strictEqual(report.summary.current_spend_usd, 2.4);
});

test('11. HQ-026: aggregated daily Haiku 5.5 row without requests/context stays <=100K and flags unknown context; 100,001 boundary with requests routes to >100K', () => {
  const { normalizeModelId } = require('../packages/passband-cost/csv-parser');
  // Inferred boundary with requests column: 100,000 -> <=100K, 100,001 -> >100K
  const inferredBoundaryCsv = [
    'date,model,endpoint,requests,input_tokens,output_tokens',
    '2026-12-24,claude-haiku-5.5,exact-100k-with-requests,1,100000,10000',
    '2026-12-24,claude-haiku-5.5,boundary-100001-with-requests,1,100001,10000',
    '2026-12-24,claude-haiku-5.5,multi-req-100001-with-requests,2,200002,10000',
  ].join('\n');

  const inferredRecs = parseUsageData(inferredBoundaryCsv);
  assert.strictEqual(inferredRecs[0].model, 'claude-haiku-5.5');
  assert.strictEqual(inferredRecs[0].context_size_known, true);
  assert.deepStrictEqual(inferredRecs[0].flags, []);
  assert.strictEqual(inferredRecs[1].model, 'claude-haiku-5.5-long');
  assert.strictEqual(inferredRecs[1].context_size_known, true);
  assert.deepStrictEqual(inferredRecs[1].flags, []);
  assert.strictEqual(inferredRecs[2].model, 'claude-haiku-5.5-long');

  // Aggregated daily row with NO requests column and NO context-size column
  const dailyAggCsv = [
    'date,model,endpoint,input_tokens,output_tokens',
    '2026-12-24,claude-haiku-5.5,daily-aggregate-no-requests,2000000,500000',
  ].join('\n');

  const aggRecs = parseUsageData(dailyAggCsv);
  assert.strictEqual(aggRecs.length, 1);
  assert.strictEqual(aggRecs[0].model, 'claude-haiku-5.5');
  assert.strictEqual(aggRecs[0].context_size_known, false);
  assert.strictEqual(aggRecs[0].avg_context_tokens, 0);
  assert(
    aggRecs[0].flags.includes('context size unknown, long-prompt tier not applied'),
    'Expected context size unknown flag on parsed record'
  );

  const aggReport = auditUsage(aggRecs, pricing, { asOfDate: '2026-12-24' });
  // Priced at <=100K tier ($0.10/$0.50): 2M*$0.10 + 0.5M*$0.50 = $0.45 (not $2.25)
  assert(Math.abs(aggReport.rows[0].current_usd - 0.45) < 1e-9, `Expected $0.45, got ${aggReport.rows[0].current_usd}`);
  assert(
    aggReport.rows[0].flags.includes('context size unknown, long-prompt tier not applied'),
    'Expected flag on audit report row'
  );
  assert(
    aggReport.warnings.some((w) => w.includes('context size unknown, long-prompt tier not applied')),
    'Expected warning in audit report'
  );

  // Direct normalizeModelId with contextSizeKnown: false must not escalate
  assert.strictEqual(
    normalizeModelId('claude-haiku-5.5', { avgContextTokens: 200000, contextSizeKnown: false }),
    'claude-haiku-5.5'
  );
});

test('12. HQ-026: only Haiku 5.5 maps to Haiku 5.5 pricing; claude-haiku-4.5 matches own entry or reports unmatched', () => {
  const { normalizeModelId } = require('../packages/passband-cost/csv-parser');
  assert.strictEqual(normalizeModelId('claude-haiku-5.5'), 'claude-haiku-5.5');
  assert.strictEqual(normalizeModelId('claude-haiku-5-5-20261201'), 'claude-haiku-5.5');
  assert.strictEqual(normalizeModelId('Claude Haiku 5.5 (>100K)'), 'claude-haiku-5.5-long');
  assert.strictEqual(normalizeModelId('claude-haiku-4.5'), 'claude-haiku-4.5');
  assert.strictEqual(normalizeModelId('claude-haiku-4.5', 200000), 'claude-haiku-4.5');
  assert.strictEqual(normalizeModelId('anthropic/claude-haiku-4.5'), 'claude-haiku-4.5');
  assert.strictEqual(normalizeModelId('claude-3-5-haiku'), 'claude-3-5-haiku');
  assert.strictEqual(normalizeModelId('claude-haiku'), 'claude-haiku');

  const olderHaikuCsv = [
    'date,model,endpoint,requests,input_tokens,output_tokens,avg_context_tokens',
    '2026-12-24,claude-haiku-4.5,legacy-haiku-job,100,1000000,500000,10000',
  ].join('\n');
  const recs = parseUsageData(olderHaikuCsv);
  assert.strictEqual(recs[0].model, 'claude-haiku-4.5');

  // Without a claude-haiku-4.5 entry in canonical pricing, it must be reported unmatched (not priced as 5.5)
  const unmatchedReport = auditUsage(recs, pricing, { asOfDate: '2026-12-24' });
  assert.strictEqual(unmatchedReport.records_analyzed, 0);
  assert.strictEqual(unmatchedReport.summary.current_spend_usd, 0);
  assert(unmatchedReport.unknown_models.includes('claude-haiku-4.5'), 'Expected claude-haiku-4.5 in unknown_models');

  // When pricing includes an explicit claude-haiku-4.5 entry, it must use its own rates
  const customPricing = JSON.parse(JSON.stringify(pricing));
  customPricing.api_models.push({
    id: 'claude-haiku-4.5',
    provider: 'anthropic',
    provider_name: 'Anthropic Claude',
    display_name: 'Claude Haiku 4.5',
    tier: 'economy',
    input_per_1m: 1.0,
    output_per_1m: 5.0,
    cached_input_multiplier: 0.1,
    cache_write_multiplier: 1.25,
    batch_discount: 0.5,
    context_window: 200000,
    long_context_cliff: null,
    recommended_downgrade_id: null,
  });
  const matchedReport = auditUsage(recs, customPricing, { asOfDate: '2026-12-24' });
  assert.strictEqual(matchedReport.records_analyzed, 1);
  assert.strictEqual(matchedReport.unknown_models.length, 0);
  // 1M*$1.00 + 0.5M*$5.00 = $3.50
  assert(Math.abs(matchedReport.rows[0].current_usd - 3.5) < 1e-9, `Expected $3.50, got ${matchedReport.rows[0].current_usd}`);
});

console.log(`\nAll ${passed} tests passed!`);
