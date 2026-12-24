'use strict';

const fs = require('fs');
const { loadPricing, computeRecordCost, normalizeModelId } = require('./index');
const { getUpcomingCatalysts } = require('./diff');

/**
 * CI Cost Guardrail evaluator.
 * Reads a repository's passband.budget.json, simulates monthly spend for every declared
 * workload against Passband Labs verified rate cards, checks long-context cliffs (>272K),
 * unapproved models, and upcoming pricing catalysts, and returns pass/fail + PR Markdown.
 */
function runCiCheck(budgetConfig, pricing, options = {}) {
  const today = options.today || '2026-12-22';
  const horizonDays = options.catalystHorizonDays != null ? options.catalystHorizonDays : 30;
  const modelMap = new Map((pricing.api_models || []).map((m) => [m.id, m]));

  const allowedModels = budgetConfig.allowed_models ? new Set(budgetConfig.allowed_models.map(normalizeModelId)) : null;
  const maxMonthlyUsd = Number(budgetConfig.max_monthly_usd || 0);
  const blockLongContextCliff = budgetConfig.block_long_context_cliff !== false;

  const errors = [];
  const warnings = [];
  const workloadReports = [];
  const usedProviders = new Set();

  let projectedMonthlyUsd = 0;
  let projectedPostJan12Usd = 0;

  for (const wl of budgetConfig.workloads || []) {
    const modelId = normalizeModelId(wl.model);
    const model = modelMap.get(modelId);
    if (!model) {
      errors.push(`Workload "${wl.name}" references unknown model "${wl.model}".`);
      continue;
    }

    usedProviders.add(model.provider);

    if (allowedModels && !allowedModels.has(modelId)) {
      errors.push(`Workload "${wl.name}" uses unapproved model "${model.display_name}" (allowed: ${Array.from(allowedModels).join(', ')}).`);
    }

    const monthlyRequests = Number(wl.monthly_requests || 0);
    const avgInput = Number(wl.avg_input_tokens || 0);
    const avgOutput = Number(wl.avg_output_tokens || 0);
    const cacheHitRate = Math.min(1, Math.max(0, Number(wl.cache_hit_rate || 0)));
    const cacheWriteRate = Math.min(1 - cacheHitRate, Math.max(0, Number(wl.cache_write_rate || 0)));

    const totalInput = monthlyRequests * avgInput;
    const rec = {
      endpoint: wl.name,
      model: modelId,
      requests: monthlyRequests,
      input_tokens: totalInput,
      cached_input_tokens: Math.round(totalInput * cacheHitRate),
      cache_write_tokens: Math.round(totalInput * cacheWriteRate),
      output_tokens: monthlyRequests * avgOutput,
      avg_context_tokens: avgInput,
      is_async_batchable: Boolean(wl.use_batch),
    };

    const currentCost = computeRecordCost(rec, model, { asOfDate: today, useBatch: Boolean(wl.use_batch) });
    const postJan12Cost = computeRecordCost(rec, model, { asOfDate: '2027-01-12', useBatch: Boolean(wl.use_batch) });

    projectedMonthlyUsd += currentCost.total_usd;
    projectedPostJan12Usd += postJan12Cost.total_usd;

    if (currentCost.hit_long_cliff) {
      const msg = `Workload "${wl.name}" (${model.display_name}) averages ${avgInput.toLocaleString()} input tokens, crossing the ${model.long_context_cliff.threshold_tokens.toLocaleString()}-token cliff (2x input / 1.5x output).`;
      if (blockLongContextCliff && !wl.allow_long_context_cliff) {
        errors.push(msg);
      } else {
        warnings.push(msg);
      }
    }

    if (wl.max_workload_usd && currentCost.total_usd > wl.max_workload_usd) {
      errors.push(
        `Workload "${wl.name}" projected at $${currentCost.total_usd.toFixed(2)}/mo, exceeding cap of $${Number(wl.max_workload_usd).toFixed(2)}/mo.`
      );
    }

    if (postJan12Cost.total_usd > currentCost.total_usd + 1) {
      warnings.push(
        `Workload "${wl.name}" (${model.display_name}) will rise by +$${(postJan12Cost.total_usd - currentCost.total_usd).toFixed(2)}/mo on Jan 12, 2027 due to 1.25x cache write pricing.`
      );
    }

    workloadReports.push({
      name: wl.name,
      model: model.display_name,
      monthly_requests: monthlyRequests,
      avg_input_tokens: avgInput,
      hit_long_cliff: currentCost.hit_long_cliff,
      monthly_usd: Math.round(currentCost.total_usd * 100) / 100,
      post_jan12_usd: Math.round(postJan12Cost.total_usd * 100) / 100,
    });
  }

  if (maxMonthlyUsd > 0 && projectedMonthlyUsd > maxMonthlyUsd) {
    errors.push(
      `Total projected AI spend ($${projectedMonthlyUsd.toFixed(2)}/mo) exceeds repo budget cap ($${maxMonthlyUsd.toFixed(2)}/mo).`
    );
  }

  const catalysts = getUpcomingCatalysts(pricing, {
    today,
    horizonDays,
    providers: Array.from(usedProviders),
  });

  for (const c of catalysts) {
    warnings.push(`[${c.effective_date} — in ${c.days_until}d] ${c.title}: ${c.impact_summary}`);
  }

  return {
    passed: errors.length === 0,
    today,
    projected_monthly_usd: Math.round(projectedMonthlyUsd * 100) / 100,
    projected_post_jan12_usd: Math.round(projectedPostJan12Usd * 100) / 100,
    budget_cap_usd: maxMonthlyUsd,
    errors,
    warnings,
    workloads: workloadReports,
    upcoming_catalysts: catalysts,
  };
}

function formatCiMarkdown(result) {
  const badge = result.passed ? 'PASS' : 'FAIL';
  const lines = [
    `## Passband Cost Guardrail — ${badge}`,
    ``,
    `- **Projected Monthly Spend:** $${result.projected_monthly_usd.toFixed(2)} / $${result.budget_cap_usd.toFixed(2)} budget cap`,
    `- **Post-Jan 12, 2027 Projected Spend:** $${result.projected_post_jan12_usd.toFixed(2)}`,
    ``,
    `| Workload | Model | Requests/mo | Avg Context | Projected/mo | Cliff |`,
    `| --- | --- | ---: | ---: | ---: | :---: |`,
  ];
  for (const w of result.workloads) {
    lines.push(
      `| ${w.name} | ${w.model} | ${w.monthly_requests.toLocaleString()} | ${w.avg_input_tokens.toLocaleString()} | $${w.monthly_usd.toFixed(2)} | ${w.hit_long_cliff ? 'YES (>272K)' : 'OK'} |`
    );
  }
  if (result.errors.length > 0) {
    lines.push(``, `### Blocking Issues (${result.errors.length})`, ``);
    result.errors.forEach((e) => lines.push(`- ${e}`));
  }
  if (result.warnings.length > 0) {
    lines.push(``, `### Pricing & Catalyst Warnings (${result.warnings.length})`, ``);
    result.warnings.forEach((w) => lines.push(`- ${w}`));
  }
  lines.push(``, `_Powered by [Passband Labs](https://passband-labs-ai-cost-calculator.vercel.app/) verified AI rate cards._`);
  return lines.join('\n');
}

function runCiCheckFromFile(budgetFilePath, pricingPath, options = {}) {
  const budgetConfig = JSON.parse(fs.readFileSync(budgetFilePath, 'utf8'));
  const pricing = loadPricing(pricingPath);
  return runCiCheck(budgetConfig, pricing, options);
}

module.exports = {
  runCiCheck,
  runCiCheckFromFile,
  formatCiMarkdown,
};
