#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const {
  loadPricing,
  parseUsageData,
  auditUsage,
  simulateGeminiCacheImpact,
  formatAuditMarkdown,
} = require('../index');
const { getUpcomingCatalysts, diffPricingDatasets } = require('../diff');
const { runCiCheckFromFile, formatCiMarkdown } = require('../ci-guardrail');

function parseFlags(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
        flags[a.slice(2)] = argv[++i];
      } else {
        flags[a.slice(2)] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

function printHelp() {
  console.log(`Passband Cost CLI (Passband Labs — Verified AI FinOps Engine)

Usage:
  passband-cost audit <usage.csv|json> [--format md|json] [--as-of YYYY-MM-DD]
  passband-cost gemini-cache --model <gemini-4-carbon|neon|helium> --writes <millions> --reads-per-write <num> [--prewarm]
  passband-cost catalysts [--days 45] [--today YYYY-MM-DD] [--format json]
  passband-cost diff <old-pricing.json> <new-pricing.json> [--format json]
  passband-cost ci-check <passband.budget.json> [--today YYYY-MM-DD] [--format md|json] [--github-annotations]
  passband-cost validate [pricing.json]

Examples:
  passband-cost audit data/samples/openai_usage_sample.csv
  passband-cost gemini-cache --model gemini-4-carbon --writes 100 --reads-per-write 2
  passband-cost ci-check passband.budget.example.json --github-annotations
`);
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === '-h' || cmd === '--help') {
    printHelp();
    process.exit(0);
  }

  const { flags, positional } = parseFlags(args.slice(1));
  const pricing = loadPricing(flags.pricing);

  if (cmd === 'audit') {
    const file = positional[0];
    if (!file) {
      console.error('Error: Please specify a CSV or JSON usage file.');
      process.exit(1);
    }
    const content = fs.readFileSync(path.resolve(file), 'utf8');
    const records = parseUsageData(content);
    const report = auditUsage(records, pricing, {
      asOfDate: flags['as-of'] || '2026-12-22',
    });
    if (flags.format === 'json') {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatAuditMarkdown(report));
    }
    return;
  }

  if (cmd === 'gemini-cache') {
    const res = simulateGeminiCacheImpact(
      {
        model: flags.model || 'gemini-4-carbon',
        cache_write_millions: Number(flags.writes || 100),
        reads_per_write: Number(flags['reads-per-write'] || 2),
        prewarm_separate_write: Boolean(flags.prewarm),
      },
      pricing
    );
    if (flags.format === 'json') {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Gemini Jan 12, 2027 1.25x Cache Write Impact — ${res.model}`);
      console.log(`- Cache writes: ${res.cache_write_millions}M tokens | Cache reads: ${res.cache_read_millions}M tokens (${res.effective_reads_per_write}x reuse)`);
      console.log(`- Pre-Jan 12 cost:  $${res.pre_jan12_usd.toFixed(2)}/mo`);
      console.log(`- Post-Jan 12 cost: $${res.post_jan12_usd.toFixed(2)}/mo (+$${res.jan12_monthly_increase_usd.toFixed(2)}/mo, +${res.jan12_increase_pct}%)`);
      console.log(`- Uncached baseline: $${res.uncached_baseline_usd.toFixed(2)}/mo`);
      console.log(`- Still profitable post-Jan 12? ${res.caching_still_profitable_post_jan12 ? 'YES' : 'NO'} (net vs uncached: $${res.post_jan12_savings_vs_uncached_usd.toFixed(2)}/mo)`);
      console.log(`- Break-even reuse ratio: ${res.break_even_reads_per_write_inline}x (inline write) / ${res.break_even_reads_per_write_prewarm}x (separate pre-warm write)`);
    }
    return;
  }

  if (cmd === 'catalysts') {
    const items = getUpcomingCatalysts(pricing, {
      today: flags.today || '2026-12-22',
      horizonDays: flags.days ? Number(flags.days) : 60,
    });
    if (flags.format === 'json') {
      console.log(JSON.stringify(items, null, 2));
    } else {
      console.log(`Upcoming AI Pricing Catalysts (verified ${pricing.verified_date}):`);
      for (const c of items) {
        console.log(`- [${c.effective_date} | in ${c.days_until}d | ${c.severity.toUpperCase()}] ${c.title} (${c.provider})`);
        console.log(`  ${c.impact_summary}`);
      }
    }
    return;
  }

  if (cmd === 'diff') {
    if (positional.length < 2) {
      console.error('Error: Usage: passband-cost diff <old.json> <new.json>');
      process.exit(1);
    }
    const oldP = JSON.parse(fs.readFileSync(path.resolve(positional[0]), 'utf8'));
    const newP = JSON.parse(fs.readFileSync(path.resolve(positional[1]), 'utf8'));
    const res = diffPricingDatasets(oldP, newP);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'ci-check') {
    const budgetFile = positional[0] || 'passband.budget.json';
    const result = runCiCheckFromFile(path.resolve(budgetFile), flags.pricing, {
      today: flags.today || '2026-12-22',
    });
    if (flags['github-annotations']) {
      for (const w of result.warnings) console.log(`::warning::${w}`);
      for (const e of result.errors) console.log(`::error::${e}`);
    }
    if (flags.format === 'json') {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatCiMarkdown(result));
    }
    if (!result.passed) {
      process.exit(2);
    }
    return;
  }

  if (cmd === 'validate') {
    const target = positional[0] ? loadPricing(path.resolve(positional[0])) : pricing;
    const errs = [];
    if (!target.verified_date || !/^\d{4}-\d{2}-\d{2}$/.test(target.verified_date)) {
      errs.push('Invalid verified_date');
    }
    if (!Array.isArray(target.api_models) || target.api_models.length === 0) {
      errs.push('api_models must be a non-empty array');
    }
    for (const m of target.api_models || []) {
      if (typeof m.input_per_1m !== 'number' || typeof m.output_per_1m !== 'number') {
        errs.push(`Model ${m.id} missing numeric input/output pricing`);
      }
    }
    if (errs.length > 0) {
      console.error('Validation failed:\n- ' + errs.join('\n- '));
      process.exit(1);
    }
    console.log(
      `OK: ${target.api_models.length} API models, ${(target.subscriptions || []).length} subscriptions, ${(target.upcoming_catalysts || []).length} catalysts verified (${target.verified_date}).`
    );
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main();
