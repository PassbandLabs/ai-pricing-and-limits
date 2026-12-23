'use strict';

/**
 * Rate-card diff & upcoming pricing catalyst alert engine.
 * Powers weekly pricing-diff webhooks, Slack/GitHub notifications, and Monday COB_QS_BRIEF syncs.
 */

function daysBetween(dateA, dateB) {
  const a = new Date(`${dateA}T00:00:00Z`).getTime();
  const b = new Date(`${dateB}T00:00:00Z`).getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

function getUpcomingCatalysts(pricing, options = {}) {
  const today = options.today || new Date().toISOString().slice(0, 10);
  const horizonDays = options.horizonDays != null ? options.horizonDays : 45;
  const providersFilter = options.providers ? new Set(options.providers) : null;

  return (pricing.upcoming_catalysts || [])
    .map((c) => ({
      ...c,
      days_until: daysBetween(today, c.effective_date),
    }))
    .filter((c) => {
      if (c.days_until < 0 || c.days_until > horizonDays) return false;
      if (providersFilter && !providersFilter.has(c.provider)) return false;
      return true;
    })
    .sort((a, b) => a.days_until - b.days_until);
}

function diffPricingDatasets(oldPricing, newPricing) {
  const oldMap = new Map((oldPricing.api_models || []).map((m) => [m.id, m]));
  const newMap = new Map((newPricing.api_models || []).map((m) => [m.id, m]));

  const changes = [];

  for (const [id, next] of newMap.entries()) {
    const prev = oldMap.get(id);
    if (!prev) {
      changes.push({
        type: 'model_added',
        severity: 'low',
        model_id: id,
        display_name: next.display_name,
        detail: `Added ${next.display_name} ($${next.input_per_1m}/$${next.output_per_1m} per 1M tokens).`,
      });
      continue;
    }

    const numericFields = [
      ['input_per_1m', 'Input price / 1M'],
      ['output_per_1m', 'Output price / 1M'],
      ['cached_input_multiplier', 'Cached input multiplier'],
      ['cache_write_multiplier', 'Cache write multiplier'],
      ['batch_discount', 'Batch discount'],
    ];

    for (const [field, label] of numericFields) {
      if (prev[field] !== next[field]) {
        const direction =
          field === 'batch_discount'
            ? next[field] < prev[field]
              ? 'worse'
              : 'better'
            : next[field] > prev[field]
              ? 'worse'
              : 'better';
        changes.push({
          type: direction === 'worse' ? 'price_increase' : 'price_decrease',
          severity: direction === 'worse' ? 'high' : 'low',
          model_id: id,
          display_name: next.display_name,
          field,
          previous: prev[field],
          current: next[field],
          detail: `${next.display_name} ${label}: ${prev[field]} -> ${next[field]}.`,
        });
      }
    }
  }

  for (const [id, prev] of oldMap.entries()) {
    if (!newMap.has(id)) {
      changes.push({
        type: 'model_removed',
        severity: 'medium',
        model_id: id,
        display_name: prev.display_name,
        detail: `Removed ${prev.display_name} from verified rate card.`,
      });
    }
  }

  return {
    from_date: oldPricing.verified_date,
    to_date: newPricing.verified_date,
    total_changes: changes.length,
    high_severity_count: changes.filter((c) => c.severity === 'high').length,
    changes,
  };
}

module.exports = {
  getUpcomingCatalysts,
  diffPricingDatasets,
  daysBetween,
};
