'use strict';

const fs = require('fs');
const path = require('path');
const { parseUsageData, normalizeModelId } = require('./csv-parser');

function loadPricing(pricingPath) {
  const target = pricingPath || path.resolve(__dirname, '../../data/passband-finops-pricing.json');
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

function indexModels(pricing) {
  const map = new Map();
  for (const m of pricing.api_models || []) {
    map.set(m.id, m);
  }
  return map;
}

function getEffectiveCacheWriteMultiplier(model, asOfDate) {
  let mult = model.cache_write_multiplier != null ? model.cache_write_multiplier : 1.0;
  if (Array.isArray(model.scheduled_changes) && asOfDate) {
    for (const sc of model.scheduled_changes) {
      if (sc.field === 'cache_write_multiplier' && asOfDate >= sc.effective_date) {
        mult = sc.new_value;
      }
    }
  }
  return mult;
}

function computeRecordCost(record, model, options = {}) {
  const asOfDate = options.asOfDate || '2026-12-22';
  const useBatch = Boolean(options.useBatch);
  const stripLongCliff = Boolean(options.stripLongCliff);

  let inMult = 1.0;
  let outMult = 1.0;
  let hitCliff = false;

  if (
    !stripLongCliff &&
    model.long_context_cliff &&
    record.avg_context_tokens > model.long_context_cliff.threshold_tokens
  ) {
    hitCliff = true;
    inMult = model.long_context_cliff.input_multiplier;
    outMult = model.long_context_cliff.output_multiplier;
  }

  const batchFactor = useBatch && model.batch_discount ? 1 - model.batch_discount : 1.0;
  const cachedMult = model.cached_input_multiplier != null ? model.cached_input_multiplier : 1.0;
  const cacheWriteMult = getEffectiveCacheWriteMultiplier(model, asOfDate);

  const cachedReadTokens = Math.min(record.cached_input_tokens || 0, record.input_tokens || 0);
  const remainingAfterRead = Math.max(0, (record.input_tokens || 0) - cachedReadTokens);
  const cacheWriteTokens = Math.min(record.cache_write_tokens || 0, remainingAfterRead);
  const standardInputTokens = Math.max(0, remainingAfterRead - cacheWriteTokens);

  const inputPrice = model.input_per_1m * inMult * batchFactor;
  const outputPrice = model.output_per_1m * outMult * batchFactor;

  const standardInputCost = (standardInputTokens / 1e6) * inputPrice;
  const cacheWriteCost = (cacheWriteTokens / 1e6) * inputPrice * cacheWriteMult;
  const cacheReadCost = (cachedReadTokens / 1e6) * inputPrice * cachedMult;
  const outputCost = ((record.output_tokens || 0) / 1e6) * outputPrice;

  return {
    total_usd: standardInputCost + cacheWriteCost + cacheReadCost + outputCost,
    standard_input_usd: standardInputCost,
    cache_write_usd: cacheWriteCost,
    cache_read_usd: cacheReadCost,
    output_usd: outputCost,
    hit_long_cliff: hitCliff,
    cache_write_multiplier_used: cacheWriteMult,
  };
}

/**
 * Audits an array of normalized usage records against verified Passband Labs rate cards.
 * Returns exact spend, individual savings levers, realistic combined savings (no double-counting),
 * Jan 12, 2027 Gemini cache-write shock impact, and subscription arbitrage opportunities.
 */
function auditUsage(records, pricing, options = {}) {
  const asOfDate = options.asOfDate || '2026-12-22';
  const targetCacheHitRate = options.targetCacheHitRate != null ? options.targetCacheHitRate : 0.65;
  const routingShare = options.routingShare != null ? options.routingShare : 0.7;
  const modelMap = indexModels(pricing);

  let currentTotal = 0;
  let postJan12Total = 0;
  let unknownModels = new Set();

  let cliffSavings = 0;
  let batchSavings = 0;
  let cacheSavings = 0;
  let routingSavings = 0;
  let combinedOptimizedTotal = 0;

  const byModel = {};
  const byProvider = {};
  const findings = [];
  const warnings = [];
  const rowDetails = [];

  for (const rec of records) {
    const model = modelMap.get(rec.model);
    if (!model) {
      unknownModels.add(rec.raw_model || rec.model);
      continue;
    }

    const rowFlags = Array.isArray(rec.flags) ? [...rec.flags] : [];
    const contextUnknownFlag = 'context size unknown, long-prompt tier not applied';
    if (
      rec.context_size_known === false &&
      (model.long_context_cliff || Array.isArray(model.prompt_length_tiers)) &&
      !rowFlags.includes(contextUnknownFlag)
    ) {
      rowFlags.push(contextUnknownFlag);
    }
    for (const flag of rowFlags) {
      warnings.push(`${rec.endpoint} (${model.display_name}): ${flag}`);
    }

    const base = computeRecordCost(rec, model, { asOfDate });
    const postJan12 = computeRecordCost(rec, model, { asOfDate: '2027-01-12' });

    currentTotal += base.total_usd;
    postJan12Total += postJan12.total_usd;

    // Lever 1: Long-context cliff avoidance (>272K)
    let rowCliffSave = 0;
    if (base.hit_long_cliff) {
      const noCliff = computeRecordCost(rec, model, { asOfDate, stripLongCliff: true });
      rowCliffSave = Math.max(0, base.total_usd - noCliff.total_usd);
      cliffSavings += rowCliffSave;
      findings.push({
        lever: 'long_context_cliff',
        severity: 'high',
        endpoint: rec.endpoint,
        model: model.display_name,
        monthly_savings_usd: rowCliffSave,
        detail: `Avg context ${rec.avg_context_tokens.toLocaleString()} tokens crosses ${model.long_context_cliff.threshold_tokens.toLocaleString()} cliff (2x input / 1.5x output). Chunking or RAG below 272K saves $${rowCliffSave.toFixed(2)}.`,
      });
    }

    // Lever 2: Async Batch / Flex (50% off)
    let rowBatchSave = 0;
    if (rec.is_async_batchable && model.batch_discount > 0) {
      const batched = computeRecordCost(rec, model, { asOfDate, useBatch: true });
      rowBatchSave = Math.max(0, base.total_usd - batched.total_usd);
      batchSavings += rowBatchSave;
      findings.push({
        lever: 'batch_api',
        severity: rowBatchSave >= 100 ? 'high' : 'medium',
        endpoint: rec.endpoint,
        model: model.display_name,
        monthly_savings_usd: rowBatchSave,
        detail: `Async/batchable endpoint "${rec.endpoint}" qualifies for ${Math.round(model.batch_discount * 100)}% Batch/Flex discount ($${rowBatchSave.toFixed(2)}).`,
      });
    }

    // Lever 3: Prompt Caching optimization (for prompts >= 4,000 tokens with low hit rate)
    let rowCacheSave = 0;
    const currentHitRate = rec.input_tokens > 0 ? rec.cached_input_tokens / rec.input_tokens : 0;
    if (
      model.cached_input_multiplier < 0.5 &&
      rec.avg_context_tokens >= 4000 &&
      currentHitRate < targetCacheHitRate - 0.1
    ) {
      const targetCachedTokens = Math.round(rec.input_tokens * targetCacheHitRate);
      // Assume ~15% of input is periodic cache writes to maintain the prefix
      const estWriteTokens = Math.round(rec.input_tokens * 0.15);
      const simRec = {
        ...rec,
        cached_input_tokens: targetCachedTokens,
        cache_write_tokens: Math.max(rec.cache_write_tokens || 0, estWriteTokens),
      };
      // Model post-Jan 12 write rules for Gemini so savings aren't overstated!
      const evalDate = model.provider === 'google-gemini' ? '2027-01-12' : asOfDate;
      const withCache = computeRecordCost(simRec, model, { asOfDate: evalDate });
      const baseEval = computeRecordCost(rec, model, { asOfDate: evalDate });
      rowCacheSave = Math.max(0, baseEval.total_usd - withCache.total_usd);
      if (rowCacheSave > 1) {
        cacheSavings += rowCacheSave;
        findings.push({
          lever: 'prompt_caching',
          severity: rowCacheSave >= 100 ? 'high' : 'medium',
          endpoint: rec.endpoint,
          model: model.display_name,
          monthly_savings_usd: rowCacheSave,
          detail: `Current cache hit rate is ${Math.round(currentHitRate * 100)}% on ${rec.avg_context_tokens.toLocaleString()}-token prompts. Raising cache hits to ${Math.round(targetCacheHitRate * 100)}% saves $${rowCacheSave.toFixed(2)} (modeled with ${withCache.cache_write_multiplier_used}x cache write rate).`,
        });
      }
    }

    // Lever 4: Model Right-Sizing / Routing (short-context flagship calls -> balanced tier)
    let rowRoutingSave = 0;
    if (
      model.tier === 'flagship' &&
      model.recommended_downgrade_id &&
      rec.context_size_known !== false &&
      rec.avg_context_tokens <= 20000
    ) {
      const altModel = modelMap.get(model.recommended_downgrade_id);
      if (altModel) {
        const altCost = computeRecordCost(rec, altModel, { asOfDate });
        rowRoutingSave = Math.max(0, (base.total_usd - altCost.total_usd) * routingShare);
        if (rowRoutingSave > 1) {
          routingSavings += rowRoutingSave;
          findings.push({
            lever: 'model_routing',
            severity: rowRoutingSave >= 100 ? 'high' : 'medium',
            endpoint: rec.endpoint,
            model: `${model.display_name} -> ${altModel.display_name}`,
            monthly_savings_usd: rowRoutingSave,
            detail: `Short-context (${rec.avg_context_tokens.toLocaleString()} tok) flagship workload "${rec.endpoint}". Routing ${Math.round(routingShare * 100)}% of calls to ${altModel.display_name} saves $${rowRoutingSave.toFixed(2)}.`,
          });
        }
      }
    }

    // Combined realistic sequential optimization (avoids double-counting!)
    let optRec = { ...rec };
    let optModel = model;
    const optStripCliff = base.hit_long_cliff;
    const optUseBatch = rec.is_async_batchable && model.batch_discount > 0;
    if (
      model.cached_input_multiplier < 0.5 &&
      rec.avg_context_tokens >= 4000 &&
      currentHitRate < targetCacheHitRate - 0.1
    ) {
      optRec.cached_input_tokens = Math.round(rec.input_tokens * targetCacheHitRate);
      optRec.cache_write_tokens = Math.max(rec.cache_write_tokens || 0, Math.round(rec.input_tokens * 0.15));
    }

    let seqCost;
    if (
      model.tier === 'flagship' &&
      model.recommended_downgrade_id &&
      rec.context_size_known !== false &&
      rec.avg_context_tokens <= 20000
    ) {
      const altModel = modelMap.get(model.recommended_downgrade_id);
      const keepShareCost =
        computeRecordCost(optRec, optModel, {
          asOfDate: model.provider === 'google-gemini' ? '2027-01-12' : asOfDate,
          useBatch: optUseBatch,
          stripLongCliff: optStripCliff,
        }).total_usd *
        (1 - routingShare);
      const routedShareCost =
        computeRecordCost(optRec, altModel, {
          asOfDate: altModel.provider === 'google-gemini' ? '2027-01-12' : asOfDate,
          useBatch: optUseBatch,
          stripLongCliff: optStripCliff,
        }).total_usd * routingShare;
      seqCost = keepShareCost + routedShareCost;
    } else {
      seqCost = computeRecordCost(optRec, optModel, {
        asOfDate: model.provider === 'google-gemini' ? '2027-01-12' : asOfDate,
        useBatch: optUseBatch,
        stripLongCliff: optStripCliff,
      }).total_usd;
    }
    combinedOptimizedTotal += Math.min(base.total_usd, seqCost);

    // Aggregate by model & provider
    if (!byModel[model.id]) {
      byModel[model.id] = {
        id: model.id,
        display_name: model.display_name,
        provider: model.provider,
        requests: 0,
        input_tokens: 0,
        cached_input_tokens: 0,
        cache_write_tokens: 0,
        output_tokens: 0,
        spend_usd: 0,
        post_jan12_usd: 0,
      };
    }
    const bm = byModel[model.id];
    bm.requests += rec.requests;
    bm.input_tokens += rec.input_tokens;
    bm.cached_input_tokens += rec.cached_input_tokens;
    bm.cache_write_tokens += rec.cache_write_tokens;
    bm.output_tokens += rec.output_tokens;
    bm.spend_usd += base.total_usd;
    bm.post_jan12_usd += postJan12.total_usd;

    byProvider[model.provider] = (byProvider[model.provider] || 0) + base.total_usd;

    rowDetails.push({
      endpoint: rec.endpoint,
      model: model.display_name,
      requests: rec.requests,
      avg_context_tokens: rec.avg_context_tokens,
      context_size_known: rec.context_size_known !== false,
      flags: rowFlags,
      hit_long_cliff: base.hit_long_cliff,
      current_usd: base.total_usd,
      optimized_usd: Math.min(base.total_usd, seqCost),
      savings_usd: Math.max(0, base.total_usd - Math.min(base.total_usd, seqCost)),
    });
  }

  // Lever 5: Subscription / Included Credit Arbitrage
  const arbitrageOpportunities = [];
  if ((byProvider.anthropic || 0) >= 100) {
    const creditPlan = byProvider.anthropic >= 200 ? 'Claude Ultra ($200/mo)' : 'Claude Max ($100/mo)';
    const includedCredit = byProvider.anthropic >= 200 ? 200 : 100;
    arbitrageOpportunities.push({
      provider: 'anthropic',
      plan: creditPlan,
      included_credits_usd: includedCredit,
      detail: `Your Anthropic API spend ($${byProvider.anthropic.toFixed(2)}) exceeds $${includedCredit}. ${creditPlan} includes $${includedCredit}/mo in API credits — effectively giving a heavy builder/founder seat for $0 net marginal cost.`,
    });
  }

  const jan12DeltaUsd = Math.max(0, postJan12Total - currentTotal);
  const realisticSavingsUsd = Math.max(0, currentTotal - combinedOptimizedTotal);
  const realisticSavingsPct = currentTotal > 0 ? (realisticSavingsUsd / currentTotal) * 100 : 0;

  findings.sort((a, b) => b.monthly_savings_usd - a.monthly_savings_usd);

  return {
    as_of_date: asOfDate,
    records_analyzed: rowDetails.length,
    unknown_models: Array.from(unknownModels),
    warnings,
    summary: {
      current_spend_usd: round2(currentTotal),
      post_jan12_2027_spend_usd: round2(postJan12Total),
      jan12_2027_cache_write_shock_usd: round2(jan12DeltaUsd),
      realistic_optimized_spend_usd: round2(combinedOptimizedTotal),
      realistic_savings_usd: round2(realisticSavingsUsd),
      realistic_savings_pct: round2(realisticSavingsPct),
      annualized_savings_usd: round2(realisticSavingsUsd * 12),
    },
    levers: {
      long_context_cliff_usd: round2(cliffSavings),
      batch_api_usd: round2(batchSavings),
      prompt_caching_usd: round2(cacheSavings),
      model_routing_usd: round2(routingSavings),
    },
    arbitrage: arbitrageOpportunities,
    by_model: Object.values(byModel).sort((a, b) => b.spend_usd - a.spend_usd),
    by_provider: byProvider,
    top_findings: findings.slice(0, 10),
    rows: rowDetails,
  };
}

/**
 * Exact simulation of the Jan 12, 2027 Gemini 4 API 1.25x cache write pricing change.
 */
function simulateGeminiCacheImpact(params, pricing) {
  const modelMap = indexModels(pricing);
  const modelId = normalizeModelId(params.model || 'gemini-4-carbon');
  const model = modelMap.get(modelId);
  if (!model) {
    throw new Error(`Unknown model: ${params.model}`);
  }

  const writeMillions = Number(params.cache_write_millions || 0);
  const reuseRatio = Number(params.reads_per_write || 0);
  const readMillions = params.cache_read_millions != null ? Number(params.cache_read_millions) : writeMillions * reuseRatio;
  const effectiveReuse = writeMillions > 0 ? readMillions / writeMillions : 0;
  const prewarmMode = Boolean(params.prewarm_separate_write);

  const pIn = model.input_per_1m;
  const readMult = model.cached_input_multiplier != null ? model.cached_input_multiplier : 0.05;

  const preJan12Usd = writeMillions * pIn * 1.0 + readMillions * pIn * readMult;
  const postJan12Usd = writeMillions * pIn * 1.25 + readMillions * pIn * readMult;
  const uncachedUsd = prewarmMode ? readMillions * pIn : (writeMillions + readMillions) * pIn;

  const jan12IncreaseUsd = postJan12Usd - preJan12Usd;
  const jan12IncreasePct = preJan12Usd > 0 ? (jan12IncreaseUsd / preJan12Usd) * 100 : 0;
  const netSavingsVsUncachedPostJan12 = uncachedUsd - postJan12Usd;

  // Break-even reuse reads per write after Jan 12, 2027:
  // Inline write (first request writes, subsequent k requests read): 1.25 + 0.05k <= 1 + k => k >= 0.25 / (1 - readMult)
  // Pre-warm write (dedicated cache write call, k subsequent reads): 1.25 + 0.05k <= k => k >= 1.25 / (1 - readMult)
  const breakEvenInline = 0.25 / (1 - readMult);
  const breakEvenPrewarm = 1.25 / (1 - readMult);

  return {
    model: model.display_name,
    model_id: model.id,
    input_per_1m_usd: pIn,
    cache_read_discount_pct: Math.round((1 - readMult) * 100),
    cache_write_millions: round2(writeMillions),
    cache_read_millions: round2(readMillions),
    effective_reads_per_write: round2(effectiveReuse),
    pre_jan12_usd: round2(preJan12Usd),
    post_jan12_usd: round2(postJan12Usd),
    uncached_baseline_usd: round2(uncachedUsd),
    jan12_monthly_increase_usd: round2(jan12IncreaseUsd),
    jan12_annual_increase_usd: round2(jan12IncreaseUsd * 12),
    jan12_increase_pct: round2(jan12IncreasePct),
    post_jan12_savings_vs_uncached_usd: round2(netSavingsVsUncachedPostJan12),
    caching_still_profitable_post_jan12: netSavingsVsUncachedPostJan12 > 0,
    break_even_reads_per_write_inline: round2(breakEvenInline),
    break_even_reads_per_write_prewarm: round2(breakEvenPrewarm),
  };
}

function formatAuditMarkdown(report) {
  const s = report.summary;
  const lines = [
    `# Passband Labs — AI Spend & Savings Audit Blueprint`,
    ``,
    `- **Records analyzed:** ${report.records_analyzed}`,
    `- **Current spend:** $${s.current_spend_usd.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
    `- **Optimized spend (combined realistic):** $${s.realistic_optimized_spend_usd.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
    `- **Recoverable savings:** **$${s.realistic_savings_usd.toLocaleString('en-US', { minimumFractionDigits: 2 })}/mo** (**${s.realistic_savings_pct}%**, or **$${s.annualized_savings_usd.toLocaleString('en-US', { minimumFractionDigits: 2 })}/yr**)`,
  ];
  if (s.jan12_2027_cache_write_shock_usd > 0) {
    lines.push(
      `- **Jan 12, 2027 Gemini 1.25x Cache Write Shock:** +$${s.jan12_2027_cache_write_shock_usd.toLocaleString('en-US', { minimumFractionDigits: 2 })}/mo if unchanged`
    );
  }
  lines.push(``, `## Savings Breakdown by Lever (Standalone Impact)`, ``);
  lines.push(`| Lever | Standalone Monthly Impact |`);
  lines.push(`| --- | ---: |`);
  lines.push(`| Long-Context Cliff Avoidance (>272K) | $${report.levers.long_context_cliff_usd.toFixed(2)} |`);
  lines.push(`| Batch / Flex Async Migration (50% off) | $${report.levers.batch_api_usd.toFixed(2)} |`);
  lines.push(`| Prompt Caching Optimization | $${report.levers.prompt_caching_usd.toFixed(2)} |`);
  lines.push(`| Model Right-Sizing / Routing | $${report.levers.model_routing_usd.toFixed(2)} |`);

  if (report.top_findings.length > 0) {
    lines.push(``, `## Highest-Impact Actions`, ``);
    report.top_findings.slice(0, 6).forEach((f, i) => {
      lines.push(`${i + 1}. **[${f.severity.toUpperCase()}] ${f.endpoint} (${f.model}) — Save $${f.monthly_savings_usd.toFixed(2)}/mo:** ${f.detail}`);
    });
  }
  if (report.arbitrage.length > 0) {
    lines.push(``, `## Subscription Credit Arbitrage`, ``);
    report.arbitrage.forEach((a) => lines.push(`- **${a.plan}:** ${a.detail}`));
  }
  if (Array.isArray(report.warnings) && report.warnings.length > 0) {
    lines.push(``, `## Data Quality & Tier Warnings`, ``);
    report.warnings.forEach((w) => lines.push(`- ${w}`));
  }
  if (Array.isArray(report.unknown_models) && report.unknown_models.length > 0) {
    lines.push(``, `## Unmatched Models`, ``);
    report.unknown_models.forEach((m) => lines.push(`- ${m}`));
  }
  lines.push(``, `_Generated locally with Passband Labs verified rate cards (https://passband-labs-ai-cost-calculator.vercel.app/). Zero API keys or logs left your machine._`);
  return lines.join('\n');
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

module.exports = {
  loadPricing,
  parseUsageData,
  normalizeModelId,
  computeRecordCost,
  auditUsage,
  simulateGeminiCacheImpact,
  formatAuditMarkdown,
};
