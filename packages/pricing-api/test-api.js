'use strict';

const assert = require('assert');
const http = require('http');
const { Readable } = require('stream');

const { createServer, createHandler } = require('./server');
const { verifyWebhookSignature, COLORS } = require('./webhook-formatters');
const { loadPricing } = require('../passband-cost/index');

const PRO_KEY = 'pb_pro_test_live_999';
const WEBHOOK_SECRET = 'whsec_test_secret_passband_2026';

function invokeInMemory(handler, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const reqHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      reqHeaders[k.toLowerCase()] = v;
    }
    let payloadBuf = null;
    if (body !== undefined && body !== null) {
      payloadBuf = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(JSON.stringify(body), 'utf8');
      if (!reqHeaders['content-type']) {
        reqHeaders['content-type'] = typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json';
      }
      reqHeaders['content-length'] = String(payloadBuf.length);
    }

    const req = new Readable({
      read() {
        if (payloadBuf) {
          this.push(payloadBuf);
          payloadBuf = null;
        }
        this.push(null);
      },
    });
    req.method = method;
    req.url = path;
    req.headers = reqHeaders;
    req.socket = { remoteAddress: '127.0.0.1' };

    const resHeaders = {};
    const chunks = [];
    const res = {
      statusCode: 200,
      setHeader(name, value) {
        resHeaders[String(name).toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
      },
      getHeader(name) {
        return resHeaders[String(name).toLowerCase()];
      },
      writeHead(code, hdrs) {
        this.statusCode = code;
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) this.setHeader(k, v);
        }
      },
      write(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        if (text && (resHeaders['content-type'] || '').includes('application/json')) {
          try {
            json = JSON.parse(text);
          } catch (_) {
            json = null;
          }
        }
        resolve({ status: this.statusCode, headers: resHeaders, text, json });
      },
    };

    Promise.resolve(handler(req, res)).catch(reject);
  });
}

function request(target, method, path, opts = {}) {
  if (typeof target === 'function') {
    return invokeInMemory(target, method, path, opts);
  }
  const { headers = {}, body } = opts;
  const port = target;
  return new Promise((resolve, reject) => {
    const reqHeaders = { ...headers };
    let payloadBuf = null;
    if (body !== undefined && body !== null) {
      payloadBuf = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(JSON.stringify(body), 'utf8');
      if (!reqHeaders['Content-Type']) {
        reqHeaders['Content-Type'] = typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json';
      }
      reqHeaders['Content-Length'] = String(payloadBuf.length);
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: reqHeaders,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          if (text && (res.headers['content-type'] || '').includes('application/json')) {
            try {
              json = JSON.parse(text);
            } catch (_) {
              json = null;
            }
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text,
            json,
          });
        });
      }
    );

    req.on('error', reject);
    if (payloadBuf) req.write(payloadBuf);
    req.end();
  });
}

async function runTests() {
  const results = [];
  async function test(name, fn) {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  PASS  ${name}`);
    } catch (err) {
      results.push({ name, ok: false, err });
      console.error(`  FAIL  ${name}`);
      console.error(`        ${err && err.stack ? err.stack : err}`);
    }
  }

  const opts = {
    proKeys: [PRO_KEY],
    freeRateLimit: 100,
    proRateLimit: 1000,
  };
  let server = null;
  let port = null;
  let useInMemory = false;

  try {
    server = createServer(opts);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const probePort = server.address().port;
    await request(probePort, 'GET', '/api/v1/health');
    // Re-create clean server so rate limit counter starts fresh at 100
    await new Promise((resolve) => server.close(resolve));
    server = createServer(opts);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    console.log(`Running Passband Pricing API integration tests on http://127.0.0.1:${port}...\n`);
  } catch (err) {
    if (server && server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    server = null;
    useInMemory = true;
    port = createHandler(opts);
    console.log(`Running Passband Pricing API integration tests in-memory (loopback restricted: ${err.code || err.message})...\n`);
  }

  const canonicalPricing = loadPricing();

  try {
    await test('GET /api/v1/health returns status, schema_version, verified_date, and plan/rate headers', async () => {
      const res = await request(port, 'GET', '/api/v1/health');
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.status, 'ok');
      assert.strictEqual(res.json.schema_version, canonicalPricing.schema_version);
      assert.strictEqual(res.json.verified_date, canonicalPricing.verified_date);
      assert.strictEqual(res.headers['x-passband-plan'], 'free');
      assert.strictEqual(res.headers['access-control-allow-origin'], '*');
      assert.strictEqual(res.headers['x-ratelimit-limit'], '100');
      assert.ok(Number(res.headers['x-ratelimit-remaining']) < 100);
    });

    await test('OPTIONS preflight returns 204 with CORS headers', async () => {
      const res = await request(port, 'OPTIONS', '/api/v1/pricing');
      assert.strictEqual(res.status, 204);
      assert.strictEqual(res.headers['access-control-allow-origin'], '*');
      assert.ok(res.headers['access-control-allow-methods'].includes('POST'));
    });

    await test('GET /api/v1/pricing returns full dataset with ETag and honors If-None-Match 304', async () => {
      const res1 = await request(port, 'GET', '/api/v1/pricing');
      assert.strictEqual(res1.status, 200);
      assert.ok(res1.headers.etag && res1.headers.etag.startsWith('"pb-'));
      assert.strictEqual(res1.json.api_models.length, canonicalPricing.api_models.length);

      const res2 = await request(port, 'GET', '/api/v1/pricing', {
        headers: { 'If-None-Match': res1.headers.etag },
      });
      assert.strictEqual(res2.status, 304);
      assert.strictEqual(res2.text, '');
    });

    await test('GET /api/v1/pricing supports ?provider=openai&tier=flagship filtering', async () => {
      const res = await request(port, 'GET', '/api/v1/pricing?provider=openai&tier=flagship');
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.api_models.length, 1);
      assert.strictEqual(res.json.api_models[0].id, 'gpt-6.3-astra');
      assert.deepStrictEqual(res.json.filters_applied.provider, ['openai']);
      assert.deepStrictEqual(res.json.filters_applied.tier, ['flagship']);
    });

    await test('GET /api/v1/catalysts?days=45&provider=google-gemini returns Jan 12 Gemini cache-write shock', async () => {
      const res = await request(
        port,
        'GET',
        '/api/v1/catalysts?days=45&provider=google-gemini&today=2026-12-22'
      );
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.count, 1);
      const cat = res.json.catalysts[0];
      assert.strictEqual(cat.id, 'cat-2027-01-12-gemini-cache-write');
      assert.strictEqual(cat.days_until, 21);
      assert.strictEqual(cat.severity, 'high');
    });

    await test('POST /api/v1/audit parses CSV usage payload and computes cliff + Gemini shock + savings', async () => {
      const csv = [
        'endpoint,model,requests,input_tokens,cached_input_tokens,cache_write_tokens,output_tokens,is_async_batchable',
        'long-doc-rag,gpt-6.3-astra,500,150000000,10000000,0,2000000,false',
        'nightly-eval,gemini-4-carbon,1000,60000000,20000000,30000000,1000000,true',
      ].join('\n');

      const res = await request(port, 'POST', '/api/v1/audit?as_of=2026-12-22&include_markdown=true', {
        headers: { 'Content-Type': 'text/csv' },
        body: csv,
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.records_analyzed, 2);
      assert.ok(res.json.summary.current_spend_usd > 0);
      assert.ok(res.json.summary.realistic_savings_usd > 0);
      assert.ok(res.json.levers.long_context_cliff_usd > 0, 'Should detect >272K long-context cliff');
      assert.ok(res.json.levers.batch_api_usd > 0, 'Should detect async batch savings');
      assert.ok(res.json.summary.jan12_2027_cache_write_shock_usd > 0, 'Should compute Gemini Jan 12 shock');
      assert.ok(res.json.markdown.includes('# Passband Labs — AI Spend & Savings Audit Blueprint'));
    });

    await test('POST /api/v1/audit accepts JSON usage array', async () => {
      const payload = [
        {
          endpoint: 'support-triage',
          model: 'gpt-6.3-astra',
          requests: 10000,
          input_tokens: 50000000,
          cached_input_tokens: 0,
          output_tokens: 5000000,
        },
      ];
      const res = await request(port, 'POST', '/api/v1/audit', { body: payload });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.records_analyzed, 1);
      assert.ok(res.json.levers.model_routing_usd > 0);
    });

    await test('POST /api/v1/diff compares custom snapshot against canonical pricing and returns webhooks', async () => {
      const simulatedFuture = JSON.parse(JSON.stringify(canonicalPricing));
      simulatedFuture.verified_date = '2027-01-12';
      const carbon = simulatedFuture.api_models.find((m) => m.id === 'gemini-4-carbon');
      carbon.cache_write_multiplier = 1.25;

      const res = await request(port, 'POST', '/api/v1/diff', {
        body: {
          new_pricing: simulatedFuture,
          webhook_secret: WEBHOOK_SECRET,
        },
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.diff.total_changes, 1);
      assert.strictEqual(res.json.diff.high_severity_count, 1);
      assert.strictEqual(res.json.diff.changes[0].field, 'cache_write_multiplier');
      assert.ok(Array.isArray(res.json.webhooks.slack.blocks));
      assert.ok(Array.isArray(res.json.webhooks.discord.embeds));
      assert.strictEqual(res.json.webhooks.discord.embeds[0].color, COLORS.red);

      const generic = res.json.webhooks.generic;
      const checkSig = verifyWebhookSignature(
        generic.payload,
        generic.headers['X-Passband-Signature'],
        WEBHOOK_SECRET
      );
      assert.strictEqual(checkSig.valid, true);
    });

    await test('Auth middleware blocks Free tier on Pro endpoints with 401 + Stripe upgrade instructions', async () => {
      const ciRes = await request(port, 'POST', '/api/v1/ci-check', {
        body: { workloads: [] },
      });
      assert.strictEqual(ciRes.status, 401);
      assert.strictEqual(ciRes.json.error, 'pro_plan_required');
      assert.strictEqual(ciRes.json.upgrade.price_usd_monthly, 49);
      assert.ok(ciRes.json.upgrade.checkout_url.startsWith('https://'));

      const whRes = await request(port, 'POST', '/api/v1/webhook-preview', {
        body: { mode: 'catalysts' },
      });
      assert.strictEqual(whRes.status, 401);
      assert.strictEqual(whRes.json.error, 'pro_plan_required');

      const badKeyRes = await request(port, 'GET', '/api/v1/health', {
        headers: { Authorization: 'Bearer pb_pro_invalid_key' },
      });
      assert.strictEqual(badKeyRes.status, 401);
      assert.strictEqual(badKeyRes.json.error, 'invalid_api_key');
    });

    await test('POST /api/v1/ci-check succeeds with Pro Bearer key (pass & fail scenarios + PR Markdown)', async () => {
      const passingBudget = {
        project: 'api-test-pass',
        max_monthly_usd: 2000,
        block_long_context_cliff: true,
        allowed_models: ['gpt-6.2-sol', 'gpt-6-luna'],
        workloads: [
          {
            name: 'triage-router',
            model: 'gpt-6-luna',
            monthly_requests: 100000,
            avg_input_tokens: 2000,
            avg_output_tokens: 200,
          },
        ],
      };

      const resPass = await request(port, 'POST', '/api/v1/ci-check', {
        headers: { Authorization: `Bearer ${PRO_KEY}` },
        body: { budget: passingBudget, today: '2026-12-22' },
      });
      assert.strictEqual(resPass.status, 200);
      assert.strictEqual(resPass.headers['x-passband-plan'], 'pro');
      assert.strictEqual(resPass.headers['x-ratelimit-limit'], '1000');
      assert.strictEqual(resPass.json.passed, true);
      assert.ok(resPass.json.markdown.includes('Passband Cost Guardrail — PASS'));

      const failingBudget = {
        project: 'api-test-fail',
        max_monthly_usd: 500,
        block_long_context_cliff: true,
        workloads: [
          {
            name: 'unbounded-context-job',
            model: 'gpt-6.3-astra',
            monthly_requests: 200,
            avg_input_tokens: 300000,
            avg_output_tokens: 2000,
          },
        ],
      };

      const resFail = await request(port, 'POST', '/api/v1/ci-check', {
        headers: { 'X-API-Key': PRO_KEY },
        body: failingBudget,
      });
      assert.strictEqual(resFail.status, 200);
      assert.strictEqual(resFail.json.passed, false);
      assert.ok(resFail.json.errors.length >= 2, 'Expected both cliff and budget errors');
      assert.ok(resFail.json.markdown.includes('Passband Cost Guardrail — FAIL'));
    });

    await test('POST /api/v1/webhook-preview generates Slack, Discord, and verifiable HMAC-SHA256 payloads', async () => {
      const fixedTs = 1798000000;
      const res = await request(port, 'POST', '/api/v1/webhook-preview', {
        headers: { 'X-API-Key': PRO_KEY },
        body: {
          mode: 'catalysts',
          days: 45,
          provider: 'google-gemini',
          today: '2026-12-22',
          secret: WEBHOOK_SECRET,
          timestamp_sec: fixedTs,
        },
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.ok, true);
      assert.strictEqual(res.json.summary.count, 1);

      const { slack, discord, generic } = res.json.payloads;
      assert.ok(slack.blocks.some((b) => b.type === 'header'));
      assert.ok(slack.text.includes('Catalyst Radar'));
      assert.strictEqual(discord.embeds[0].color, COLORS.red);
      assert.strictEqual(generic.headers['X-Passband-Event'], 'pricing.catalysts');

      const v1Check = verifyWebhookSignature(
        generic.payload,
        generic.headers['X-Passband-Signature'],
        WEBHOOK_SECRET,
        { nowSec: fixedTs + 10 }
      );
      assert.strictEqual(v1Check.valid, true);

      const shaCheck = verifyWebhookSignature(
        generic.payload,
        generic.headers['X-Passband-Signature-256'],
        WEBHOOK_SECRET
      );
      assert.strictEqual(shaCheck.valid, true);

      const tamperCheck = verifyWebhookSignature(
        { ...generic.payload, tampered: true },
        generic.headers['X-Passband-Signature'],
        WEBHOOK_SECRET,
        { nowSec: fixedTs + 10 }
      );
      assert.strictEqual(tamperCheck.valid, false);
      assert.strictEqual(tamperCheck.reason, 'signature_mismatch');

      const replayCheck = verifyWebhookSignature(
        generic.payload,
        generic.headers['X-Passband-Signature'],
        WEBHOOK_SECRET,
        { nowSec: fixedTs + 999, toleranceSeconds: 300 }
      );
      assert.strictEqual(replayCheck.valid, false);
      assert.strictEqual(replayCheck.reason, 'timestamp_out_of_tolerance');
    });

    await test('Error handling: 404 unknown route, 405 wrong method, 400 malformed inputs', async () => {
      const r404 = await request(port, 'GET', '/api/v1/does-not-exist');
      assert.strictEqual(r404.status, 404);

      const r405 = await request(port, 'POST', '/api/v1/health');
      assert.strictEqual(r405.status, 405);
      assert.ok(r405.headers.allow.includes('GET'));

      const r400a = await request(port, 'POST', '/api/v1/diff', { body: {} });
      assert.strictEqual(r400a.status, 400);

      const r400b = await request(port, 'GET', '/api/v1/catalysts?days=notanumber');
      assert.strictEqual(r400b.status, 400);

      const r400c = await request(port, 'POST', '/api/v1/audit', {
        headers: { 'Content-Type': 'text/plain' },
        body: '   ',
      });
      assert.strictEqual(r400c.status, 400);
    });

    await test('Rate limiter enforces Free tier quota with 429 + Retry-After + Stripe upgrade instructions', async () => {
      const tightOpts = {
        proKeys: [PRO_KEY],
        freeRateLimit: 2,
        proRateLimit: 10,
      };
      let tightServer = null;
      let tightPort = null;
      if (useInMemory) {
        tightPort = createHandler(tightOpts);
      } else {
        tightServer = createServer(tightOpts);
        await new Promise((resolve) => tightServer.listen(0, '127.0.0.1', resolve));
        tightPort = tightServer.address().port;
      }

      try {
        const a = await request(tightPort, 'GET', '/api/v1/health');
        const b = await request(tightPort, 'GET', '/api/v1/health');
        const c = await request(tightPort, 'GET', '/api/v1/health');
        assert.strictEqual(a.status, 200);
        assert.strictEqual(b.status, 200);
        assert.strictEqual(b.headers['x-ratelimit-remaining'], '0');
        assert.strictEqual(c.status, 429);
        assert.ok(Number(c.headers['retry-after']) >= 1);
        assert.strictEqual(c.json.error, 'rate_limit_exceeded');
        assert.strictEqual(c.json.upgrade.price_usd_monthly, 49);

        // Pro key has its own higher bucket and still succeeds!
        const proRes = await request(tightPort, 'GET', '/api/v1/health', {
          headers: { Authorization: `Bearer ${PRO_KEY}` },
        });
        assert.strictEqual(proRes.status, 200);
        assert.strictEqual(proRes.headers['x-passband-plan'], 'pro');
      } finally {
        if (tightServer) {
          await new Promise((resolve) => tightServer.close(resolve));
        }
      }
    });
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`\nSummary: ${passed}/${results.length} tests passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
