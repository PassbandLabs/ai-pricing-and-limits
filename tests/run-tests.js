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

console.log(`\nAll ${passed} tests passed!`);
