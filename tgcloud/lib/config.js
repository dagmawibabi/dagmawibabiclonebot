import { db } from 'sdk';
import { and, eq, inArray } from 'sdk/db';
import { settings } from '../schema.js';
import * as ENV from './secrets.js';

export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

// Every setting a user or admin can change in chat. `env` is the .env name it falls back to.
export const FIELDS = {
  key: {
    label: 'ScholarXIV API key',
    env: 'SCHOLARXIV_API_KEY',
    secret: true,
    prompt: 'Send your ScholarXIV API key (starts with sxv_). I delete your message as soon as it is saved.\n\nGet one at https://www.scholarxiv.com/settings',
    parse: (text) => (/^sxv_[A-Za-z0-9_-]{16,}$/.test(text) ? text : null),
    invalid: 'That does not look like a ScholarXIV key. It starts with sxv_.',
  },
  model: {
    label: 'Model',
    env: 'CLONE_MODEL',
    costly: true,
    prompt: 'Send the model to talk to:\n• finetune:<run id> (one of your ScholarXIV fine-tunes)\n• a Tinker model id, e.g. thinkingmachines/Inkling-2-Mini\n• a Tinker Serving model string or tinker:// path',
    parse: (text) => (/^\S{3,400}$/.test(text) && /^(finetune:|tinker:\/\/|[\w.-]+\/)/.test(text) ? text : null),
    invalid: 'Send finetune:<run id>, a tinker:// path, or a model id like org/Model.',
  },
  system: {
    label: 'System prompt',
    env: 'SYSTEM_PROMPT',
    prompt: 'Send the system prompt the model should get before every conversation.',
    parse: (text) => (text.length <= 4000 ? text : null),
    invalid: 'Keep it under 4000 characters.',
  },
  temperature: {
    label: 'Temperature',
    env: 'TEMPERATURE',
    builtin: '0.7',
    prompt: 'Send a temperature from 0 to 2 (higher is more random). 0.7 is a good default.',
    parse: (text) => {
      const n = Number(text.replace(',', '.'));
      return Number.isFinite(n) && n >= 0 && n <= 2 ? String(n) : null;
    },
    invalid: 'Send a number from 0 to 2.',
  },
  maxTokens: {
    label: 'Max tokens',
    env: 'MAX_TOKENS',
    builtin: '2048',
    costly: true,
    prompt: 'Send the most tokens a reply may use (64 to 16384). Reasoning models think first, so leave room: 2048 or more.',
    parse: (text) => {
      const n = Math.round(Number(text));
      return Number.isFinite(n) && n >= 64 && n <= 16384 ? String(n) : null;
    },
    invalid: 'Send a whole number from 64 to 16384.',
  },
  reasoning: {
    label: 'Reasoning effort',
    env: 'REASONING_EFFORT',
    costly: true,
    choices: EFFORTS,
    prompt: 'Pick how hard the model thinks (Tinker Serving only).',
    parse: (text) => (EFFORTS.includes(text.toLowerCase()) ? text.toLowerCase() : null),
    invalid: `Send one of: ${EFFORTS.join(', ')}.`,
  },
};

export const FIELD_ORDER = ['key', 'model', 'system', 'temperature', 'maxTokens', 'reasoning'];

export const userScope = (userId) => `u:${userId}`;

function envValue(name) {
  const value = ENV[name];
  return value == null || value === '' ? '' : String(value);
}

export async function readScope(scope) {
  const rows = await db.select().from(settings).where(eq(settings.scope, scope)).all();
  return Object.fromEntries(rows.map((row) => [row.field, row.value]));
}

export async function setValue(scope, field, value, by) {
  await db.delete(settings).where(and(eq(settings.scope, scope), eq(settings.field, field))).run();
  await db.insert(settings).values({ scope, field, value, updatedAt: Date.now(), updatedBy: by }).run();
}

export async function clearValue(scope, field) {
  await db.delete(settings).where(and(eq(settings.scope, scope), eq(settings.field, field))).run();
}

export async function clearScope(scope) {
  await db.delete(settings).where(eq(settings.scope, scope)).run();
}

/**
 * The settings a request runs with, each with where it came from:
 * 'you' (the user's own) › 'bot' (bot default set in chat) › 'env' (.env) › 'builtin'.
 * Settings that spend the owner's credits (model, max tokens, reasoning) only come from the
 * user when they also set their own key, or are an admin.
 */
export async function resolveConfig(userId, { admin = false } = {}) {
  const scopes = ['global', ...(userId ? [userScope(userId)] : [])];
  const rows = await db.select().from(settings).where(inArray(settings.scope, scopes)).all();
  const global = {};
  const mine = {};
  for (const row of rows) (row.scope === 'global' ? global : mine)[row.field] = row.value;
  const ownKey = Boolean(mine.key);

  const config = {};
  const sources = {};
  for (const field of FIELD_ORDER) {
    const spec = FIELDS[field];
    const userAllowed = !spec.costly || ownKey || admin;
    let value = '';
    let source = 'none';
    if (userAllowed && mine[field] != null) [value, source] = [mine[field], 'you'];
    else if (global[field] != null) [value, source] = [global[field], 'bot'];
    else if (envValue(spec.env)) [value, source] = [envValue(spec.env), 'env'];
    else if (spec.builtin) [value, source] = [spec.builtin, 'builtin'];
    config[field] = value;
    sources[field] = source;
  }
  return {
    key: config.key,
    model: config.model,
    system: config.system,
    temperature: Number(config.temperature || 0.7),
    maxTokens: Number(config.maxTokens || 2048),
    reasoning: config.reasoning,
    sources,
    ownKey,
    lockedForUser: !ownKey && !admin,
    raw: { mine, global },
  };
}

export function mask(value) {
  const text = String(value || '');
  if (!text) return '';
  return text.length <= 10 ? '••••' : `${text.slice(0, 6)}…${text.slice(-4)}`;
}

export function display(field, value) {
  if (!value) return '—';
  if (FIELDS[field].secret) return mask(value);
  if (field === 'system') return value.length > 60 ? `${value.slice(0, 59)}…` : value;
  return value;
}
