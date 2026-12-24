'use strict';

/**
 * Zero-dependency CSV & JSON usage log parser for OpenAI, Anthropic, Gemini,
 * OpenRouter, and generic LLM billing exports.
 */

function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

const HAIKU_LONG_CONTEXT_THRESHOLD = 100000;
const CONTEXT_UNKNOWN_FLAG = 'context size unknown, long-prompt tier not applied';

function isHaiku55(normalizedId) {
  return normalizedId.includes('haiku') && /(?:^|[^0-9])5[._-]5(?:[^0-9]|$)/.test(normalizedId);
}

function resolveContextTokens(contextOrOptions) {
  if (typeof contextOrOptions === 'number') {
    return Number.isFinite(contextOrOptions) ? contextOrOptions : 0;
  }
  if (contextOrOptions && typeof contextOrOptions === 'object' && !Array.isArray(contextOrOptions)) {
    if (contextOrOptions.contextSizeKnown === false) return 0;
    return toNum(
      pickField(contextOrOptions, ['avgContextTokens', 'avg_context_tokens', 'contextTokens', 'promptTokens']),
      0
    );
  }
  return 0;
}

function normalizeModelId(raw, contextOrOptions) {
  if (!raw) return 'unknown';
  const s = String(raw).toLowerCase().trim().replace(/^[^/]+\//, '');
  if (s.includes('astra') || s.includes('6.3')) return 'gpt-6.3-astra';
  if (s.includes('sol') || s.includes('6.2')) return 'gpt-6.2-sol';
  if (s.includes('luna') || s === 'gpt-6') return 'gpt-6-luna';
  if (s.includes('carbon')) return 'gemini-4-carbon';
  if (s.includes('neon')) return 'gemini-4-neon';
  if (s.includes('helium')) return 'gemini-4-helium';
  if (s.includes('hydrogen')) return 'gemini-4-hydrogen';
  if (s.includes('grok')) return 'grok-4.7';
  if (s.includes('fable')) return 'claude-fable-5.2';
  if (s.includes('opus') && s.includes('5.6')) return 'claude-opus-5.6';
  if (s.includes('opus')) return 'claude-opus-5.5';
  if (s.includes('sonnet') && s.includes('5.6')) return 'claude-sonnet-5.6';
  if (s.includes('sonnet')) return 'claude-sonnet-5.5';
  if (isHaiku55(s)) {
    if (s.includes('long') || s.includes('>100k') || s.includes('> 100k')) {
      return 'claude-haiku-5.5-long';
    }
    return resolveContextTokens(contextOrOptions) > HAIKU_LONG_CONTEXT_THRESHOLD
      ? 'claude-haiku-5.5-long'
      : 'claude-haiku-5.5';
  }
  if (s.includes('mistral')) return 'mistral-5-flash';
  if (s.includes('intellect')) return 'intellect-4';
  return s;
}

function toNum(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  const cleaned = String(val).replace(/[$,_\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function toBool(val) {
  if (typeof val === 'boolean') return val;
  if (val === undefined || val === null) return false;
  const s = String(val).toLowerCase().trim();
  return s === 'true' || s === 'yes' || s === '1' || s === 'async' || s === 'batch';
}

function pickField(obj, candidates) {
  for (const key of candidates) {
    if (obj[key] !== undefined && obj[key] !== '') return obj[key];
  }
  return undefined;
}

function normalizeRecord(rawObj, idx) {
  const lowered = {};
  for (const [k, v] of Object.entries(rawObj)) {
    lowered[k.toLowerCase().trim().replace(/[^a-z0-9_]/g, '_')] = v;
  }

  const rawModel = pickField(lowered, ['model', 'model_id', 'model_name', 'snapshot_id']);
  const endpoint = String(
    pickField(lowered, ['endpoint', 'workload', 'feature', 'operation', 'project', 'api_key_name', 'tag']) ||
      `workload-${idx + 1}`
  );
  const rawRequests = pickField(lowered, ['requests', 'num_model_requests', 'request_count', 'calls', 'n_requests']);
  const parsedRequests = toNum(rawRequests, NaN);
  const hasRequestsSignal = Number.isFinite(parsedRequests) && parsedRequests > 0;
  const requests = hasRequestsSignal ? Math.max(1, parsedRequests) : 0;

  const inputTokens = toNum(
    pickField(lowered, [
      'input_tokens',
      'n_context_tokens_total',
      'prompt_tokens',
      'total_input_tokens',
      'uncached_input_tokens',
    ]),
    0
  );
  const cachedInputTokens = toNum(
    pickField(lowered, [
      'cached_input_tokens',
      'n_cached_context_tokens_total',
      'cache_read_input_tokens',
      'cached_tokens',
      'cache_hit_tokens',
    ]),
    0
  );
  const cacheWriteTokens = toNum(
    pickField(lowered, ['cache_write_tokens', 'cache_creation_input_tokens', 'cache_writes']),
    0
  );
  const outputTokens = toNum(
    pickField(lowered, ['output_tokens', 'n_generated_tokens_total', 'completion_tokens', 'total_output_tokens']),
    0
  );

  const totalInput = inputTokens + (lowered.uncached_input_tokens ? cachedInputTokens : 0);
  const effectiveInputTokens = Math.max(totalInput, cachedInputTokens + cacheWriteTokens);
  const rawContextTokens = pickField(lowered, [
    'avg_context_tokens',
    'context_tokens',
    'avg_prompt_tokens',
    'max_context_tokens',
  ]);
  const parsedExplicitContext = toNum(rawContextTokens, NaN);
  const hasExplicitContext = Number.isFinite(parsedExplicitContext) && parsedExplicitContext >= 0;
  const contextSizeKnown = hasExplicitContext || hasRequestsSignal;
  const exactPerRequestContext = hasExplicitContext
    ? parsedExplicitContext
    : hasRequestsSignal
      ? effectiveInputTokens / requests
      : 0;
  const avgContextTokens = contextSizeKnown ? Math.round(exactPerRequestContext) : 0;
  const model = normalizeModelId(rawModel, {
    avgContextTokens: exactPerRequestContext,
    contextSizeKnown,
  });
  const flags = [];
  if (model === 'claude-haiku-5.5' && !contextSizeKnown) {
    flags.push(CONTEXT_UNKNOWN_FLAG);
  }

  const asyncHint =
    toBool(pickField(lowered, ['is_async_batchable', 'async', 'batchable', 'is_batch'])) ||
    /(nightly|batch|eval|bulk|offline|summariz|extract|audit|backfill|tag|pipeline|review)/i.test(endpoint);

  return {
    date: String(pickField(lowered, ['date', 'timestamp', 'day', 'usage_date']) || ''),
    raw_model: String(rawModel || model),
    model,
    endpoint,
    requests,
    input_tokens: effectiveInputTokens,
    cached_input_tokens: Math.min(cachedInputTokens, effectiveInputTokens),
    cache_write_tokens: cacheWriteTokens,
    output_tokens: outputTokens,
    avg_context_tokens: avgContextTokens,
    context_size_known: contextSizeKnown,
    flags,
    is_async_batchable: asyncHint,
  };
}

function parseUsageData(content) {
  const trimmed = String(content || '').trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed) ? parsed : parsed.data || parsed.records || parsed.usage || [parsed];
    return arr.map((item, idx) => normalizeRecord(item, idx));
  }

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]);
  const records = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.every((c) => !c)) continue;
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] !== undefined ? cols[idx] : '';
    });
    records.push(normalizeRecord(row, i - 1));
  }
  return records;
}

module.exports = {
  parseUsageData,
  normalizeModelId,
  normalizeRecord,
};
