'use strict';

const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');

const {
  loadPricing,
  parseUsageData,
  auditUsage,
  formatAuditMarkdown,
} = require('../passband-cost/index');
const { getUpcomingCatalysts, diffPricingDatasets } = require('../passband-cost/diff');
const { runCiCheck, formatCiMarkdown } = require('../passband-cost/ci-guardrail');
const {
  formatSlackDiff,
  formatSlackCatalysts,
  formatDiscordDiff,
  formatDiscordCatalysts,
  buildSignedGenericWebhook,
} = require('./webhook-formatters');

const API_VERSION = '1.0.0';
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const RATE_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_FREE_LIMIT = 60;
const DEFAULT_PRO_LIMIT = 1000;
const STRIPE_PRO_UPGRADE_URL =
  process.env.PASSBAND_PRO_CHECKOUT_URL ||
  process.env.PASSBAND_STRIPE_PRO_URL ||
  'https://passbandlabs.gumroad.com';

function getUpgradePayload(reason, detail) {
  return {
    error: reason,
    message: detail,
    upgrade: {
      plan: 'Passband Cost Pro',
      price_usd_monthly: 49,
      includes: [
        '1,000 API requests/hour (vs 60/hr Free)',
        'Hosted CI Cost Guardrail API (POST /api/v1/ci-check)',
        'Slack Block Kit, Discord Embed & HMAC-signed Webhook Engine (POST /api/v1/webhook-preview)',
        'Weekly verified Monday COB rate-card diff alerts across OpenAI, Anthropic, Gemini, xAI & OpenRouter',
      ],
      checkout_url: STRIPE_PRO_UPGRADE_URL,
      checkout_status:
        process.env.PASSBAND_PRO_CHECKOUT_URL || process.env.PASSBAND_STRIPE_PRO_URL
          ? 'live'
          : 'storefront_pending_pro_listing',
      how_to_authenticate: [
        'Authorization: Bearer <your_passband_pro_key>',
        'X-API-Key: <your_passband_pro_key>',
      ],
      self_host_env: 'Set PASSBAND_PRO_KEYS=pb_pro_yourkey in Vercel or Node environment variables.',
    },
  };
}

function parseProKeys(overrideKeys) {
  if (Array.isArray(overrideKeys)) {
    return new Set(overrideKeys.map((k) => String(k).trim()).filter(Boolean));
  }
  const raw = process.env.PASSBAND_PRO_KEYS || '';
  return new Set(
    raw
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean)
  );
}

function extractApiKey(req) {
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const xApiKey = req.headers['x-api-key'] || req.headers['x-passband-key'];
  if (typeof xApiKey === 'string' && xApiKey.trim()) {
    return xApiKey.trim();
  }
  return null;
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || '127.0.0.1';
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'string') return resolve(req.body);
      if (Buffer.isBuffer(req.body)) return resolve(req.body.toString('utf8'));
      try {
        return resolve(JSON.stringify(req.body));
      } catch (err) {
        return reject(err);
      }
    }

    const chunks = [];
    let total = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        aborted = true;
        const err = new Error(`Request body exceeds maximum size of ${MAX_BODY_BYTES} bytes.`);
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!aborted) {
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });
    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

function computeEtag(str) {
  const hash = crypto.createHash('sha256').update(str, 'utf8').digest('hex').slice(0, 16);
  return `"pb-${hash}"`;
}

function setCommonHeaders(res, meta = {}) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-API-Key, X-Passband-Key, If-None-Match'
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'ETag, X-Passband-Plan, X-Passband-Verified-Date, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset'
  );
  res.setHeader('X-Powered-By', 'Passband-Labs-API');
  if (meta.verifiedDate) {
    res.setHeader('X-Passband-Verified-Date', meta.verifiedDate);
  }
  if (meta.plan) {
    res.setHeader('X-Passband-Plan', meta.plan);
  }
  if (meta.rateLimit) {
    res.setHeader('X-RateLimit-Limit', String(meta.rateLimit.limit));
    res.setHeader('X-RateLimit-Remaining', String(meta.rateLimit.remaining));
    res.setHeader('X-RateLimit-Reset', String(meta.rateLimit.resetEpochSec));
  }
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload, null, 2);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(body);
  return body;
}

function parseListParam(val) {
  if (!val) return null;
  const items = String(val)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return items.length > 0 ? items : null;
}

function isIsoDate(val) {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function createHandler(options = {}) {
  const rateBuckets = new Map();
  const startedAt = Date.now();

  const freeLimit = Number(options.freeRateLimit || process.env.PASSBAND_FREE_RATE_LIMIT || DEFAULT_FREE_LIMIT);
  const proLimit = Number(options.proRateLimit || process.env.PASSBAND_PRO_RATE_LIMIT || DEFAULT_PRO_LIMIT);
  const windowMs = Number(options.rateWindowMs || RATE_WINDOW_MS);

  function getPricingData() {
    return loadPricing(options.pricingPath);
  }

  function checkRateLimit(bucketKey, limit) {
    const now = Date.now();
    let entry = rateBuckets.get(bucketKey);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(bucketKey, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, limit - entry.count);
    const resetEpochSec = Math.ceil(entry.resetAt / 1000);
    return {
      allowed: entry.count <= limit,
      limit,
      remaining,
      resetEpochSec,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  function resolveAuth(req) {
    const proKeys = parseProKeys(options.proKeys);
    const suppliedKey = extractApiKey(req);
    if (!suppliedKey) {
      return { plan: 'free', valid: true, keyHash: null };
    }
    if (proKeys.has(suppliedKey)) {
      const keyHash = crypto.createHash('sha256').update(suppliedKey).digest('hex').slice(0, 12);
      return { plan: 'pro', valid: true, keyHash };
    }
    return { plan: 'free', valid: false, keyHash: null };
  }

  async function handler(req, res) {
    const pricing = getPricingData();
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      setCommonHeaders(res, { verifiedDate: pricing.verified_date, plan: 'free' });
      res.statusCode = 204;
      res.end();
      return;
    }

    const auth = resolveAuth(req);
    if (!auth.valid) {
      setCommonHeaders(res, { verifiedDate: pricing.verified_date, plan: 'free' });
      sendJson(
        res,
        401,
        getUpgradePayload(
          'invalid_api_key',
          'The supplied API key is not recognized. Verify your Passband Cost Pro key or upgrade via Stripe.'
        )
      );
      return;
    }

    const plan = auth.plan;
    const limit = plan === 'pro' ? proLimit : freeLimit;
    const bucketKey = plan === 'pro' ? `pro:${auth.keyHash}` : `free:${getClientIp(req)}`;
    const rate = checkRateLimit(bucketKey, limit);

    setCommonHeaders(res, {
      verifiedDate: pricing.verified_date,
      plan,
      rateLimit: rate,
    });

    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      sendJson(
        res,
        429,
        getUpgradePayload(
          'rate_limit_exceeded',
          plan === 'free'
            ? `Free tier rate limit (${limit} requests/hour) exceeded. Upgrade to Passband Cost Pro ($49/mo) for ${proLimit} req/hr + CI & Webhook automation.`
            : `Pro tier rate limit (${limit} requests/hour) exceeded. Retry in ${rate.retryAfterSec}s.`
        )
      );
      return;
    }

    // Route: GET / or GET /api/v1
    if (pathname === '/' || pathname === '/api/v1') {
      if (method !== 'GET') {
        res.setHeader('Allow', 'GET, OPTIONS');
        return sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET'] });
      }
      return sendJson(res, 200, {
        service: 'Passband Labs Pricing-Diff & FinOps API',
        version: API_VERSION,
        verified_date: pricing.verified_date,
        plan,
        endpoints: {
          health: 'GET /api/v1/health',
          pricing: 'GET /api/v1/pricing?provider=openai&tier=flagship',
          catalysts: 'GET /api/v1/catalysts?days=45&provider=google-gemini',
          audit: 'POST /api/v1/audit',
          diff: 'POST /api/v1/diff',
          ci_check: 'POST /api/v1/ci-check (Pro)',
          webhook_preview: 'POST /api/v1/webhook-preview (Pro)',
        },
      });
    }

    // Route: GET /api/v1/health
    if (pathname === '/api/v1/health') {
      if (method !== 'GET') {
        res.setHeader('Allow', 'GET, OPTIONS');
        return sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET'] });
      }
      return sendJson(res, 200, {
        status: 'ok',
        service: 'passband-pricing-api',
        version: API_VERSION,
        schema_version: pricing.schema_version,
        verified_date: pricing.verified_date,
        canonical_url: pricing.canonical_url,
        counts: {
          api_models: (pricing.api_models || []).length,
          subscriptions: (pricing.subscriptions || []).length,
          upcoming_catalysts: (pricing.upcoming_catalysts || []).length,
        },
        uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
        timestamp: new Date().toISOString(),
      });
    }

    // Route: GET /api/v1/pricing
    if (pathname === '/api/v1/pricing') {
      if (method !== 'GET') {
        res.setHeader('Allow', 'GET, OPTIONS');
        return sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET'] });
      }

      const providers = parseListParam(parsedUrl.searchParams.get('provider'));
      const tiers = parseListParam(parsedUrl.searchParams.get('tier'));
      const verifiedParam = parsedUrl.searchParams.get('verified');

      let models = pricing.api_models || [];
      let subscriptions = pricing.subscriptions || [];
      let catalysts = pricing.upcoming_catalysts || [];

      if (providers) {
        const providerSet = new Set(providers);
        models = models.filter((m) => providerSet.has(String(m.provider || '').toLowerCase()));
        subscriptions = subscriptions.filter((s) => providerSet.has(String(s.provider || '').toLowerCase()));
        catalysts = catalysts.filter((c) => providerSet.has(String(c.provider || '').toLowerCase()));
      }
      if (tiers) {
        const tierSet = new Set(tiers);
        models = models.filter((m) => tierSet.has(String(m.tier || '').toLowerCase()));
      }
      if (verifiedParam === 'true' || verifiedParam === 'false') {
        const wantVerified = verifiedParam === 'true';
        models = models.filter((m) => Boolean(m.verified) === wantVerified);
      }

      const filtered = Boolean(providers || tiers || verifiedParam === 'true' || verifiedParam === 'false');
      const payload = {
        schema_version: pricing.schema_version,
        brand: pricing.brand,
        verified_date: pricing.verified_date,
        generated_by: pricing.generated_by,
        canonical_url: pricing.canonical_url,
        filters_applied: filtered
          ? {
              provider: providers || null,
              tier: tiers || null,
              verified: verifiedParam === 'true' ? true : verifiedParam === 'false' ? false : null,
            }
          : null,
        api_models: models,
        subscriptions,
        upcoming_catalysts: catalysts,
        grounding_and_addons: pricing.grounding_and_addons,
      };

      const serialized = JSON.stringify(payload, null, 2);
      const etag = computeEtag(serialized);
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');

      const ifNoneMatch = req.headers['if-none-match'];
      if (ifNoneMatch && String(ifNoneMatch).trim() === etag) {
        res.statusCode = 304;
        res.end();
        return;
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(serialized);
      return;
    }

    // Route: GET /api/v1/catalysts
    if (pathname === '/api/v1/catalysts') {
      if (method !== 'GET') {
        res.setHeader('Allow', 'GET, OPTIONS');
        return sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET'] });
      }

      const daysRaw = parsedUrl.searchParams.get('days');
      const horizonDays = daysRaw !== null ? Math.min(365, Math.max(0, Number(daysRaw))) : 45;
      if (!Number.isFinite(horizonDays)) {
        return sendJson(res, 400, { error: 'invalid_parameter', message: '`days` must be a valid number.' });
      }

      const todayParam = parsedUrl.searchParams.get('today');
      const today = todayParam || new Date().toISOString().slice(0, 10);
      if (!isIsoDate(today)) {
        return sendJson(res, 400, { error: 'invalid_parameter', message: '`today` must use YYYY-MM-DD format.' });
      }

      const providers = parseListParam(parsedUrl.searchParams.get('provider'));
      const severityFilter = parseListParam(parsedUrl.searchParams.get('severity'));

      let catalysts = getUpcomingCatalysts(pricing, {
        today,
        horizonDays,
        providers: providers || undefined,
      });

      if (severityFilter) {
        const sevSet = new Set(severityFilter);
        catalysts = catalysts.filter((c) => sevSet.has(String(c.severity || '').toLowerCase()));
      }

      return sendJson(res, 200, {
        verified_date: pricing.verified_date,
        today,
        horizon_days: horizonDays,
        providers: providers || null,
        severity: severityFilter || null,
        count: catalysts.length,
        catalysts,
      });
    }

    // Route: POST /api/v1/audit
    if (pathname === '/api/v1/audit') {
      if (method !== 'POST') {
        res.setHeader('Allow', 'POST, OPTIONS');
        return sendJson(res, 405, { error: 'method_not_allowed', allowed: ['POST'] });
      }

      let rawBody;
      try {
        rawBody = await readRawBody(req);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: 'body_read_error', message: err.message });
      }

      if (!rawBody || !rawBody.trim()) {
        return sendJson(res, 400, {
          error: 'empty_body',
          message: 'Provide CSV text or JSON usage payload in the request body.',
        });
      }

      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      let auditOpts = {
        asOfDate: parsedUrl.searchParams.get('as_of') || new Date().toISOString().slice(0, 10),
      };
      let includeMarkdown = parsedUrl.searchParams.get('include_markdown') === 'true';
      let records;

      try {
        const trimmed = rawBody.trim();
        if (contentType.includes('application/json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
          const parsed = JSON.parse(trimmed);
          if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') {
            if (parsed.as_of_date) auditOpts.asOfDate = parsed.as_of_date;
            if (parsed.target_cache_hit_rate != null) {
              auditOpts.targetCacheHitRate = Number(parsed.target_cache_hit_rate);
            }
            if (parsed.routing_share != null) {
              auditOpts.routingShare = Number(parsed.routing_share);
            }
            if (parsed.include_markdown != null) {
              includeMarkdown = Boolean(parsed.include_markdown);
            }
            if (typeof parsed.csv === 'string') {
              records = parseUsageData(parsed.csv);
            } else {
              records = parseUsageData(JSON.stringify(parsed));
            }
          } else {
            records = parseUsageData(trimmed);
          }
        } else {
          records = parseUsageData(rawBody);
        }
      } catch (err) {
        return sendJson(res, 400, {
          error: 'invalid_usage_payload',
          message: `Could not parse CSV/JSON usage payload: ${err.message}`,
        });
      }

      if (!Array.isArray(records) || records.length === 0) {
        return sendJson(res, 400, {
          error: 'no_usage_records',
          message: 'No valid usage records found. Expected CSV with header row or JSON array of usage records.',
        });
      }

      const report = auditUsage(records, pricing, auditOpts);
      const response = includeMarkdown
        ? { ...report, markdown: formatAuditMarkdown(report) }
        : report;

      return sendJson(res, 200, response);
    }

    // Route: POST /api/v1/diff
    if (pathname === '/api/v1/diff') {
      if (method !== 'POST') {
        res.setHeader('Allow', 'POST, OPTIONS');
        return sendJson(res, 405, { error: 'method_not_allowed', allowed: ['POST'] });
      }

      let body;
      try {
        const raw = await readRawBody(req);
        body = raw.trim() ? JSON.parse(raw) : {};
      } catch (err) {
        return sendJson(res, err.statusCode || 400, {
          error: 'invalid_json',
          message: `Invalid JSON body: ${err.message}`,
        });
      }

      if (!body.old_pricing && !body.new_pricing) {
        return sendJson(res, 400, {
          error: 'missing_pricing_snapshot',
          message: 'Provide `old_pricing`, `new_pricing`, or both. An omitted side defaults to the current verified Passband rate card.',
        });
      }

      const oldPricing = body.old_pricing || pricing;
      const newPricing = body.new_pricing || pricing;

      if (!Array.isArray(oldPricing.api_models) || !Array.isArray(newPricing.api_models)) {
        return sendJson(res, 400, {
          error: 'invalid_pricing_schema',
          message: 'Both pricing snapshots must include an `api_models` array.',
        });
      }

      const diff = diffPricingDatasets(oldPricing, newPricing);
      const webhookOpts = {
        verifiedDate: newPricing.verified_date || pricing.verified_date,
        canonicalUrl: pricing.canonical_url,
        secret: body.webhook_secret || process.env.PASSBAND_WEBHOOK_SECRET || 'whsec_passband_preview_demo',
      };

      const slack = formatSlackDiff(diff, webhookOpts);
      const discord = formatDiscordDiff(diff, webhookOpts);
      const generic = buildSignedGenericWebhook('pricing.diff', diff, webhookOpts);

      return sendJson(res, 200, {
        diff,
        webhooks: {
          slack,
          discord,
          generic,
        },
      });
    }

    // Pro-tier Gate Check for CI Guardrail & Webhook Preview Automation Endpoints
    const requirePro =
      options.requireProForAutomation !== undefined
        ? Boolean(options.requireProForAutomation)
        : process.env.PASSBAND_DEV_UNLOCK !== 'true';

    // Route: POST /api/v1/ci-check (Pro)
    if (pathname === '/api/v1/ci-check') {
      if (method !== 'POST') {
        res.setHeader('Allow', 'POST, OPTIONS');
        return sendJson(res, 405, { error: 'method_not_allowed', allowed: ['POST'] });
      }
      if (requirePro && plan !== 'pro') {
        return sendJson(
          res,
          401,
          getUpgradePayload(
            'pro_plan_required',
            'POST /api/v1/ci-check requires a Passband Cost Pro API key ($49/mo). Use the local open-source CLI or upgrade via Stripe for hosted CI checks.'
          )
        );
      }

      let body;
      try {
        const raw = await readRawBody(req);
        body = raw.trim() ? JSON.parse(raw) : null;
      } catch (err) {
        return sendJson(res, err.statusCode || 400, {
          error: 'invalid_json',
          message: `Invalid JSON body: ${err.message}`,
        });
      }

      const budgetConfig = body && body.budget ? body.budget : body;
      if (!budgetConfig || !Array.isArray(budgetConfig.workloads)) {
        return sendJson(res, 400, {
          error: 'invalid_budget_config',
          message: 'Request body must be a valid passband.budget.json object with a `workloads` array.',
        });
      }

      const today = (body && body.today) || parsedUrl.searchParams.get('today') || new Date().toISOString().slice(0, 10);
      const horizonDays =
        body && body.catalyst_horizon_days != null ? Number(body.catalyst_horizon_days) : 30;

      const result = runCiCheck(budgetConfig, pricing, {
        today,
        catalystHorizonDays: horizonDays,
      });
      const markdown = formatCiMarkdown(result);

      return sendJson(res, 200, {
        ...result,
        markdown,
      });
    }

    // Route: POST /api/v1/webhook-preview (Pro)
    if (pathname === '/api/v1/webhook-preview') {
      if (method !== 'POST') {
        res.setHeader('Allow', 'POST, OPTIONS');
        return sendJson(res, 405, { error: 'method_not_allowed', allowed: ['POST'] });
      }
      if (requirePro && plan !== 'pro') {
        return sendJson(
          res,
          401,
          getUpgradePayload(
            'pro_plan_required',
            'POST /api/v1/webhook-preview requires a Passband Cost Pro API key ($49/mo) for Slack Block Kit, Discord Embed, and HMAC-signed webhook generation.'
          )
        );
      }

      let body;
      try {
        const raw = await readRawBody(req);
        body = raw.trim() ? JSON.parse(raw) : {};
      } catch (err) {
        return sendJson(res, err.statusCode || 400, {
          error: 'invalid_json',
          message: `Invalid JSON body: ${err.message}`,
        });
      }

      const mode =
        body.mode || (body.diff || body.old_pricing || body.new_pricing ? 'diff' : 'catalysts');
      if (mode !== 'catalysts' && mode !== 'diff') {
        return sendJson(res, 400, {
          error: 'invalid_mode',
          message: '`mode` must be either "catalysts" or "diff".',
        });
      }

      const channel = String(body.channel || 'all').toLowerCase();
      const secret = body.secret || process.env.PASSBAND_WEBHOOK_SECRET || 'whsec_passband_preview_demo';
      const timestampSec = body.timestamp_sec != null ? Number(body.timestamp_sec) : undefined;

      let slackPayload;
      let discordPayload;
      let genericWebhook;
      let summary;

      if (mode === 'diff') {
        let diff = body.diff;
        if (!diff) {
          const oldP = body.old_pricing || pricing;
          const newP = body.new_pricing || pricing;
          if (!Array.isArray(oldP.api_models) || !Array.isArray(newP.api_models)) {
            return sendJson(res, 400, {
              error: 'invalid_pricing_schema',
              message: 'Provide `diff` or valid `old_pricing`/`new_pricing` snapshots.',
            });
          }
          diff = diffPricingDatasets(oldP, newP);
        }

        const fmtOpts = {
          verifiedDate: diff.to_date || pricing.verified_date,
          canonicalUrl: pricing.canonical_url,
          secret,
          timestampSec,
        };
        slackPayload = formatSlackDiff(diff, fmtOpts);
        discordPayload = formatDiscordDiff(diff, fmtOpts);
        genericWebhook = buildSignedGenericWebhook('pricing.diff', diff, fmtOpts);
        summary = {
          mode: 'diff',
          total_changes: diff.total_changes,
          high_severity_count: diff.high_severity_count,
        };
      } else {
        const today = body.today || new Date().toISOString().slice(0, 10);
        const horizonDays = body.days != null ? Number(body.days) : 45;
        const providers = Array.isArray(body.providers)
          ? body.providers.map((p) => String(p).toLowerCase())
          : parseListParam(body.provider);

        let catalysts =
          Array.isArray(body.catalysts)
            ? body.catalysts
            : getUpcomingCatalysts(pricing, {
                today,
                horizonDays,
                providers: providers || undefined,
              });

        if (body.severity) {
          const sevSet = new Set(parseListParam(body.severity));
          catalysts = catalysts.filter((c) => sevSet.has(String(c.severity || '').toLowerCase()));
        }

        const fmtOpts = {
          today,
          horizonDays,
          verifiedDate: pricing.verified_date,
          canonicalUrl: pricing.canonical_url,
          secret,
          timestampSec,
        };
        slackPayload = formatSlackCatalysts(catalysts, fmtOpts);
        discordPayload = formatDiscordCatalysts(catalysts, fmtOpts);
        genericWebhook = buildSignedGenericWebhook(
          'pricing.catalysts',
          { today, horizon_days: horizonDays, count: catalysts.length, catalysts },
          fmtOpts
        );
        summary = {
          mode: 'catalysts',
          today,
          horizon_days: horizonDays,
          count: catalysts.length,
        };
      }

      const payloads = {};
      if (channel === 'all' || channel === 'slack') payloads.slack = slackPayload;
      if (channel === 'all' || channel === 'discord') payloads.discord = discordPayload;
      if (channel === 'all' || channel === 'generic') payloads.generic = genericWebhook;

      return sendJson(res, 200, {
        ok: true,
        summary,
        payloads,
      });
    }

    // 404 Not Found
    return sendJson(res, 404, {
      error: 'not_found',
      message: `Route ${method} ${pathname} not found.`,
      available_endpoints: [
        'GET /api/v1/health',
        'GET /api/v1/pricing',
        'GET /api/v1/catalysts',
        'POST /api/v1/audit',
        'POST /api/v1/diff',
        'POST /api/v1/ci-check',
        'POST /api/v1/webhook-preview',
      ],
    });
  }

  handler.resetRateLimits = () => rateBuckets.clear();
  return handler;
}

function createServer(options = {}) {
  const handler = createHandler(options);
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((err) => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            error: 'internal_server_error',
            message: err && err.message ? err.message : 'Unexpected server error.',
          })
        );
      }
    });
  });
  server.resetRateLimits = handler.resetRateLimits;
  return server;
}

const defaultHandler = createHandler();
defaultHandler.createHandler = createHandler;
defaultHandler.createServer = createServer;

if (require.main === module) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '127.0.0.1';
  const server = createServer();
  server.listen(port, host, () => {
    const pricing = loadPricing();
    console.log(
      `Passband Pricing API v${API_VERSION} listening on http://${host}:${port} (rate card verified ${pricing.verified_date})`
    );
  });
}

module.exports = defaultHandler;
