'use strict';

const crypto = require('crypto');

const BRAND_URL = 'https://passband-labs-ai-cost-calculator.vercel.app';
const COLORS = {
  green: 0x10b981,
  blue: 0x38bdf8,
  amber: 0xf59e0b,
  red: 0xef4444,
};

function severityRank(severity) {
  if (severity === 'high') return 3;
  if (severity === 'medium') return 2;
  return 1;
}

function severityBadge(severity) {
  if (severity === 'high') return '[HIGH]';
  if (severity === 'medium') return '[MED]';
  return '[LOW]';
}

function pickDiscordColor(items) {
  let max = 0;
  for (const item of items || []) {
    max = Math.max(max, severityRank(item.severity));
  }
  if (max >= 3) return COLORS.red;
  if (max === 2) return COLORS.amber;
  if (max === 1) return COLORS.blue;
  return COLORS.green;
}

/**
 * Computes HMAC-SHA256 signatures for outbound Passband webhooks.
 * Supports both Stripe-style timestamped header (`X-Passband-Signature: t=<unix>,v1=<hex>`)
 * and standard GitHub-style header (`X-Passband-Signature-256: sha256=<hex>`).
 */
function signWebhookPayload(payload, secret, timestampSec) {
  if (!secret || typeof secret !== 'string') {
    throw new Error('A non-empty webhook secret string is required to sign payloads.');
  }
  const rawBody = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const ts = Number.isFinite(Number(timestampSec))
    ? Math.floor(Number(timestampSec))
    : Math.floor(Date.now() / 1000);

  const signedContent = `${ts}.${rawBody}`;
  const v1 = crypto.createHmac('sha256', secret).update(signedContent, 'utf8').digest('hex');
  const bodyOnly = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');

  return {
    timestamp: ts,
    raw_body: rawBody,
    v1_signature: v1,
    sha256_signature: bodyOnly,
    signature_header: `t=${ts},v1=${v1}`,
    signature_256_header: `sha256=${bodyOnly}`,
  };
}

/**
 * Constant-time HMAC-SHA256 verification helper for webhook receivers.
 */
function verifyWebhookSignature(rawBody, signatureHeader, secret, options = {}) {
  if (!rawBody || !signatureHeader || !secret) {
    return { valid: false, reason: 'missing_parameters' };
  }
  const bodyStr = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);
  const headerStr = String(signatureHeader).trim();

  if (headerStr.startsWith('sha256=')) {
    const provided = headerStr.slice('sha256='.length);
    const expected = crypto.createHmac('sha256', secret).update(bodyStr, 'utf8').digest('hex');
    return compareHex(provided, expected);
  }

  const parts = {};
  for (const seg of headerStr.split(',')) {
    const idx = seg.indexOf('=');
    if (idx !== -1) {
      parts[seg.slice(0, idx).trim()] = seg.slice(idx + 1).trim();
    }
  }
  if (!parts.t || !parts.v1) {
    return { valid: false, reason: 'malformed_header' };
  }

  const ts = Number(parts.t);
  if (!Number.isFinite(ts)) {
    return { valid: false, reason: 'invalid_timestamp' };
  }

  const toleranceSec = options.toleranceSeconds != null ? Number(options.toleranceSeconds) : 300;
  const nowSec = options.nowSec != null ? Number(options.nowSec) : Math.floor(Date.now() / 1000);
  if (toleranceSec > 0 && Math.abs(nowSec - ts) > toleranceSec) {
    return { valid: false, reason: 'timestamp_out_of_tolerance', age_seconds: Math.abs(nowSec - ts) };
  }

  const expected = crypto.createHmac('sha256', secret).update(`${ts}.${bodyStr}`, 'utf8').digest('hex');
  return compareHex(parts.v1, expected);
}

function compareHex(providedHex, expectedHex) {
  if (!/^[a-f0-9]+$/i.test(providedHex) || providedHex.length !== expectedHex.length) {
    return { valid: false, reason: 'signature_mismatch' };
  }
  const a = Buffer.from(providedHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length) {
    return { valid: false, reason: 'signature_mismatch' };
  }
  const ok = crypto.timingSafeEqual(a, b);
  return ok ? { valid: true, reason: 'ok' } : { valid: false, reason: 'signature_mismatch' };
}

/**
 * Formats a Passband pricing diff result into a Slack Block Kit payload.
 */
function formatSlackDiff(diff, options = {}) {
  const changes = diff.changes || [];
  const highCount = diff.high_severity_count || 0;
  const title =
    changes.length === 0
      ? 'Passband Rate-Card Sync: No Pricing Changes'
      : highCount > 0
        ? `Passband Pricing Alert: ${highCount} High-Severity Change${highCount === 1 ? '' : 's'}`
        : `Passband Rate-Card Update: ${changes.length} Change${changes.length === 1 ? '' : 's'}`;

  const blocks = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: title.slice(0, 150),
        emoji: false,
      },
    },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: `*From Rate Card:*\n\`${diff.from_date || 'unknown'}\`` },
        { type: 'mrkdwn', text: `*To Rate Card:*\n\`${diff.to_date || 'unknown'}\`` },
        { type: 'mrkdwn', text: `*Total Changes:*\n\`${changes.length}\`` },
        { type: 'mrkdwn', text: `*High Severity:*\n\`${highCount}\`` },
      ],
    },
    { type: 'divider' },
  ];

  if (changes.length === 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: 'All tracked LLM API model prices, cache multipliers, and batch discounts match the previous verified snapshot.',
      },
    });
  } else {
    const lines = changes.slice(0, 12).map((c) => {
      return `- *${severityBadge(c.severity)} \`${c.model_id}\`* — ${c.detail}`;
    });
    if (changes.length > 12) {
      lines.push(`_...and ${changes.length - 12} more changes._`);
    }
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: lines.join('\n'),
      },
    });
  }

  blocks.push({
    type: 'context',
    elements: [
      {
        type: 'mrkdwn',
        text: `Passband Labs Verified Rate Cards | <${options.canonicalUrl || BRAND_URL}|Open Cost Calculator>`,
      },
    ],
  });

  return {
    text: `${title} (${diff.from_date || 'prev'} -> ${diff.to_date || 'curr'})`,
    blocks,
  };
}

/**
 * Formats upcoming pricing catalysts into a Slack Block Kit payload.
 */
function formatSlackCatalysts(catalysts, options = {}) {
  const list = catalysts || [];
  const today = options.today || new Date().toISOString().slice(0, 10);
  const horizonDays = options.horizonDays != null ? options.horizonDays : 45;
  const highCount = list.filter((c) => c.severity === 'high').length;

  const title =
    list.length === 0
      ? `Passband Catalyst Radar: 0 Changes in Next ${horizonDays}d`
      : `Passband Catalyst Radar: ${list.length} Upcoming AI Pricing Event${list.length === 1 ? '' : 's'}`;

  const blocks = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: title.slice(0, 150),
        emoji: false,
      },
    },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: `*As-Of Date:*\n\`${today}\`` },
        { type: 'mrkdwn', text: `*Lookahead Window:*\n\`${horizonDays} days\`` },
        { type: 'mrkdwn', text: `*Events Found:*\n\`${list.length}\`` },
        { type: 'mrkdwn', text: `*High Impact:*\n\`${highCount}\`` },
      ],
    },
    { type: 'divider' },
  ];

  if (list.length === 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `No scheduled price increases or promo expirations detected within the next ${horizonDays} days.`,
      },
    });
  } else {
    for (const c of list.slice(0, 10)) {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${severityBadge(c.severity)} ${c.title}*\n\`${c.effective_date}\` (in \`${c.days_until}d\`) | Provider: \`${c.provider}\`\n${c.impact_summary}`,
        },
      });
    }
  }

  blocks.push({
    type: 'context',
    elements: [
      {
        type: 'mrkdwn',
        text: `Passband Labs Rate-Card Radar (Verified ${options.verifiedDate || today}) | <${options.canonicalUrl || BRAND_URL}|Simulate Impact>`,
      },
    ],
  });

  return {
    text: `${title} (as of ${today})`,
    blocks,
  };
}

/**
 * Formats a Passband pricing diff result into a Discord Webhook Embed payload.
 */
function formatDiscordDiff(diff, options = {}) {
  const changes = diff.changes || [];
  const highCount = diff.high_severity_count || 0;
  const color = pickDiscordColor(changes);

  const fields =
    changes.length === 0
      ? [
          {
            name: 'Status',
            value: 'No token price, cache multiplier, or batch discount changes detected.',
            inline: false,
          },
        ]
      : changes.slice(0, 10).map((c) => ({
          name: `${severityBadge(c.severity)} ${c.display_name || c.model_id}`,
          value: c.detail,
          inline: false,
        }));

  return {
    username: 'Passband Labs FinOps Radar',
    embeds: [
      {
        title: `AI Pricing Diff: ${diff.from_date || 'prev'} -> ${diff.to_date || 'curr'}`,
        url: options.canonicalUrl || BRAND_URL,
        description:
          changes.length === 0
            ? 'Verified rate cards are unchanged.'
            : `Detected **${changes.length}** rate-card change${changes.length === 1 ? '' : 's'} (**${highCount}** high severity).`,
        color,
        fields,
        footer: {
          text: `Passband Labs Verified Rate Cards • ${diff.to_date || options.verifiedDate || ''}`.trim(),
        },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

/**
 * Formats upcoming pricing catalysts into a Discord Webhook Embed payload.
 */
function formatDiscordCatalysts(catalysts, options = {}) {
  const list = catalysts || [];
  const today = options.today || new Date().toISOString().slice(0, 10);
  const horizonDays = options.horizonDays != null ? options.horizonDays : 45;
  const color = pickDiscordColor(list);

  const fields =
    list.length === 0
      ? [
          {
            name: 'All Clear',
            value: `No scheduled price increases or promo expirations in the next ${horizonDays} days.`,
            inline: false,
          },
        ]
      : list.slice(0, 10).map((c) => ({
          name: `${severityBadge(c.severity)} ${c.effective_date} (in ${c.days_until}d) — ${c.title}`,
          value: `Provider: \`${c.provider}\`\n${c.impact_summary}`,
          inline: false,
        }));

  return {
    username: 'Passband Labs FinOps Radar',
    embeds: [
      {
        title: `Upcoming AI Pricing Catalysts (Next ${horizonDays} Days)`,
        url: options.canonicalUrl || BRAND_URL,
        description: `Found **${list.length}** scheduled pricing event${list.length === 1 ? '' : 's'} as of \`${today}\`.`,
        color,
        fields,
        footer: {
          text: `Passband Labs Verified Rate Cards • ${options.verifiedDate || today}`,
        },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

/**
 * Builds a canonical generic JSON webhook envelope with HMAC-SHA256 signing headers.
 */
function buildSignedGenericWebhook(eventType, data, options = {}) {
  const deliveryId =
    options.deliveryId || `whd_${crypto.randomBytes(12).toString('hex')}`;
  const createdAt = options.createdAt || new Date().toISOString();
  const payload = {
    id: deliveryId,
    event: eventType,
    api_version: '2026-12-21',
    created_at: createdAt,
    verified_date: options.verifiedDate || '2026-12-21',
    source: options.canonicalUrl || `${BRAND_URL}/data/pricing.json`,
    data,
  };

  const secret = options.secret || 'whsec_passband_preview_demo';
  const signed = signWebhookPayload(payload, secret, options.timestampSec);

  return {
    payload,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Passband-Labs-Webhook/1.0',
      'X-Passband-Event': eventType,
      'X-Passband-Delivery': deliveryId,
      'X-Passband-Signature': signed.signature_header,
      'X-Passband-Signature-256': signed.signature_256_header,
    },
    signing_meta: {
      algorithm: 'HMAC-SHA256',
      timestamp: signed.timestamp,
      replay_window_seconds: 300,
      signed_content_format: '<unix_timestamp>.<raw_json_body>',
    },
  };
}

module.exports = {
  signWebhookPayload,
  verifyWebhookSignature,
  formatSlackDiff,
  formatSlackCatalysts,
  formatDiscordDiff,
  formatDiscordCatalysts,
  buildSignedGenericWebhook,
  COLORS,
};
