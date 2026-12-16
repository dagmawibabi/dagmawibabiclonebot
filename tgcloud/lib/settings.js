import { api, db, fetch } from 'sdk';
import { eq } from 'sdk/db';
import { pending } from '../schema.js';
import {
  EFFORTS,
  FIELDS,
  FIELD_ORDER,
  clearScope,
  clearValue,
  display,
  readScope,
  resolveConfig,
  setValue,
  userScope,
} from './config.js';
import { ModelError, listFinetunes, testModel } from './model.js';
import { isAdmin } from './admin.js';
import { escapeHtml, notice, show } from './ui.js';
import { logError } from './log.js';

const SOURCE = { you: 'yours', bot: 'bot default', env: '.env', builtin: 'built-in', none: 'not set' };
const PENDING_TTL_MS = 15 * 60_000;

// 'u' = the user's own settings, 'g' = bot defaults (admins only).
function scopeOf(code, userId) {
  return code === 'g' ? 'global' : userScope(userId);
}

async function allowed(code, userId) {
  return code === 'u' || (await isAdmin(userId));
}

// ---- views ----

async function mainView(code, userId) {
  const admin = await isAdmin(userId);
  const lines = [];
  if (code === 'g') {
    const global = await readScope('global');
    const effective = await resolveConfig(null, { admin: true });
    lines.push('<b>⚙️ Bot defaults</b>', 'Used by everyone who has not set their own. They override .env.', '');
    for (const field of FIELD_ORDER) {
      const own = global[field] != null;
      const value = own ? global[field] : effective[field === 'maxTokens' ? 'maxTokens' : field];
      const source = own ? 'set here' : SOURCE[effective.sources[field]];
      lines.push(`<b>${FIELDS[field].label}:</b> ${escapeHtml(display(field, value ? String(value) : ''))} <i>(${source})</i>`);
    }
  } else {
    const config = await resolveConfig(userId, { admin });
    lines.push('<b>⚙️ Your settings</b>', 'These apply to your messages. Anything you leave unset uses the bot default.', '');
    for (const field of FIELD_ORDER) {
      const value = config[field] == null ? '' : String(config[field]);
      lines.push(`<b>${FIELDS[field].label}:</b> ${escapeHtml(display(field, value))} <i>(${SOURCE[config.sources[field]]})</i>`);
    }
    if (config.lockedForUser) {
      lines.push('', '🔒 Model, max tokens and reasoning use the owner\'s credits, so they unlock once you add your own ScholarXIV key.');
    }
  }

  const button = (field) => ({ text: FIELDS[field].label, callback_data: `s:e:${code}:${field}` });
  const keyboard = [
    [button('key'), button('model')],
    [button('system'), button('temperature')],
    [button('maxTokens'), button('reasoning')],
    [{ text: '🧪 Test model', callback_data: `s:t:${code}` }, { text: '♻️ Reset all', callback_data: `s:R:${code}` }],
  ];
  const nav = [{ text: '« Menu', callback_data: 'm:home' }];
  if (admin) nav.push(code === 'g' ? { text: 'Your settings ›', callback_data: 's:m:u' } : { text: 'Bot defaults ›', callback_data: 's:m:g' });
  keyboard.push(nav);
  return { text: lines.join('\n'), keyboard };
}

async function fieldView(code, userId, field) {
  const spec = FIELDS[field];
  const scope = scopeOf(code, userId);
  const current = (await readScope(scope))[field];
  const lines = [
    `<b>${spec.label}</b> · ${code === 'g' ? 'bot default' : 'yours'}`,
    `Now: ${escapeHtml(display(field, current || ''))}${current == null ? ' <i>(not set here)</i>' : ''}`,
    '',
    escapeHtml(spec.prompt),
  ];
  const keyboard = [];
  if (spec.choices) {
    const row = [];
    for (const choice of spec.choices) {
      row.push({ text: choice === current ? `• ${choice}` : choice, callback_data: `s:v:${code}:${field}:${choice}` });
      if (row.length === 4) keyboard.push(row.splice(0));
    }
    if (row.length) keyboard.push(row);
  } else {
    lines.push('', 'Send it as your next message, or /cancel.');
  }
  if (field === 'model') keyboard.push([{ text: '📋 Pick from my fine-tunes', callback_data: `s:l:${code}` }]);
  const bottom = [];
  if (current != null) bottom.push({ text: '🗑 Clear', callback_data: `s:c:${code}:${field}` });
  bottom.push({ text: '« Back', callback_data: `s:m:${code}` });
  keyboard.push(bottom);
  return { text: lines.join('\n'), keyboard };
}

async function pickerView(code, userId) {
  const admin = await isAdmin(userId);
  const config = code === 'g' ? await resolveConfig(null, { admin: true }) : await resolveConfig(userId, { admin });
  const models = await listFinetunes(fetch, config.key);
  const lines = ['<b>📋 Fine-tunes for this key</b>'];
  if (!models.length) lines.push('', 'This key\'s account has no fine-tunes with saved weights yet.');
  else lines.push('', 'Tap one to use it. ✅ = Tinker Serving can answer for it.');
  const keyboard = models.slice(0, 20).map((m) => {
    const id = m.id.replace(/^finetune:/, '');
    return [{ text: `${m.servable ? '✅ ' : ''}${m.name}`.slice(0, 60), callback_data: `s:p:${code}:${id}` }];
  });
  keyboard.push([{ text: '« Back', callback_data: `s:e:${code}:model` }]);
  return { text: lines.join('\n'), keyboard };
}

// ---- writes ----

// Refuses a costly field for a user without their own key (the owner would pay).
async function guard(code, userId, field) {
  if (code !== 'u' || !FIELDS[field].costly) return null;
  if (await isAdmin(userId)) return null;
  const mine = await readScope(userScope(userId));
  return mine.key ? null : `🔒 ${FIELDS[field].label} uses the owner's credits. Add your own ScholarXIV key first.`;
}

async function save(chatId, userId, code, field, value) {
  const blocked = await guard(code, userId, field);
  if (blocked) return notice(chatId, blocked);
  await setValue(scopeOf(code, userId), field, value, userId);
  await notice(chatId, `✅ ${FIELDS[field].label} saved: ${display(field, value)}`);
  await show(chatId, await mainView(code, userId));
}

// ---- entry points ----

export async function openSettings(chatId, userId, code = 'u', messageId) {
  if (!(await allowed(code, userId))) code = 'u';
  await show(chatId, await mainView(code, userId), messageId);
}

export async function cancelPending(chatId, userId) {
  await db.delete(pending).where(eq(pending.key, `${chatId}:${userId}`)).run();
}

/** If this user is mid-way through setting something, take `text` as the value. Returns true when consumed. */
export async function takePendingInput(message, text) {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  if (!userId || message.chat.type !== 'private') return false;
  const key = `${chatId}:${userId}`;
  const row = await db.select().from(pending).where(eq(pending.key, key)).get();
  if (!row) return false;
  if (Date.now() - row.createdAt > PENDING_TTL_MS) {
    await cancelPending(chatId, userId);
    return false;
  }
  const spec = FIELDS[row.field];
  const code = row.scope === 'global' ? 'g' : 'u';
  if (spec.secret) {
    // Never leave a key sitting in the chat history.
    await api.deleteMessage({ chat_id: chatId, message_id: message.message_id }).catch(() => {});
  }
  const value = spec.parse(text.trim());
  if (value == null) {
    await notice(chatId, `${spec.invalid}\n\nTry again, or /cancel.`);
    return true;
  }
  await cancelPending(chatId, userId);
  if (code === 'g' && !(await isAdmin(userId))) return true;
  await save(chatId, userId, code, row.field, value);
  return true;
}

/** "/set model finetune:…" style shortcut. */
export async function quickSet(message, args) {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  const [name, ...rest] = args.trim().split(/\s+/);
  const field = FIELD_ORDER.find((f) => f.toLowerCase() === String(name || '').toLowerCase());
  if (!field || !rest.length) {
    await notice(chatId, `Usage: /set <${FIELD_ORDER.join('|')}> <value>\nOr open /settings for buttons.`);
    return;
  }
  if (FIELDS[field].secret) await api.deleteMessage({ chat_id: chatId, message_id: message.message_id }).catch(() => {});
  const value = FIELDS[field].parse(rest.join(' '));
  if (value == null) return notice(chatId, FIELDS[field].invalid);
  await save(chatId, userId, 'u', field, value);
}

export async function onSettingsCallback(query) {
  const data = query.data || '';
  if (!data.startsWith('s:')) return false;
  const userId = query.from.id;
  const chatId = query.message?.chat.id ?? userId;
  const messageId = query.message?.message_id;
  const [, action, code, field, extra] = data.split(':');
  const answer = (text) => api.answerCallbackQuery({ callback_query_id: query.id, ...(text ? { text } : {}) }).catch(() => {});

  if (query.message?.chat.type && query.message.chat.type !== 'private') {
    await answer('Open settings in a private chat with me.');
    return true;
  }
  if (!(await allowed(code, userId))) {
    await answer('Admins only.');
    return true;
  }

  try {
    if (action === 'm') {
      await answer();
      await show(chatId, await mainView(code, userId), messageId);
    } else if (action === 'e' && FIELDS[field]) {
      const blocked = await guard(code, userId, field);
      if (blocked) return void (await answer(blocked.slice(0, 190)));
      await answer();
      if (!FIELDS[field].choices) {
        await db.delete(pending).where(eq(pending.key, `${chatId}:${userId}`)).run();
        await db.insert(pending).values({ key: `${chatId}:${userId}`, scope: scopeOf(code, userId), field, createdAt: Date.now() }).run();
      }
      await show(chatId, await fieldView(code, userId, field), messageId);
    } else if (action === 'v' && FIELDS[field]?.choices?.includes(extra)) {
      await answer('Saved');
      const blocked = await guard(code, userId, field);
      if (blocked) return void (await notice(chatId, blocked));
      await setValue(scopeOf(code, userId), field, extra, userId);
      await show(chatId, await mainView(code, userId), messageId);
    } else if (action === 'c' && FIELDS[field]) {
      await answer('Cleared');
      await clearValue(scopeOf(code, userId), field);
      await cancelPending(chatId, userId);
      await show(chatId, await mainView(code, userId), messageId);
    } else if (action === 'l') {
      await answer('Loading your fine-tunes…');
      await cancelPending(chatId, userId);
      await show(chatId, await pickerView(code, userId), messageId);
    } else if (action === 'p' && field) {
      await answer('Model saved');
      const blocked = await guard(code, userId, 'model');
      if (blocked) return void (await notice(chatId, blocked));
      await setValue(scopeOf(code, userId), 'model', `finetune:${field}`, userId);
      await show(chatId, await mainView(code, userId), messageId);
    } else if (action === 't') {
      await answer('Testing…');
      const admin = await isAdmin(userId);
      const config = code === 'g' ? await resolveConfig(null, { admin: true }) : await resolveConfig(userId, { admin });
      const result = await testModel(fetch, config);
      const said = result.reply || (result.thought ? '(it only thought; raise Max tokens)' : '(empty reply)');
      await notice(chatId, `🧪 ${config.model}\nRoute: ${result.route} · ${(result.ms / 1000).toFixed(1)}s\n\n${said}`);
    } else if (action === 'R') {
      await answer();
      await show(chatId, {
        text: `Clear ${code === 'g' ? 'every bot default' : 'all your settings'}? Unset values fall back to ${code === 'g' ? '.env' : 'the bot defaults'}.`,
        keyboard: [[{ text: 'Yes, clear', callback_data: `s:X:${code}` }, { text: 'Cancel', callback_data: `s:m:${code}` }]],
      }, messageId);
    } else if (action === 'X') {
      await answer('Cleared');
      await clearScope(scopeOf(code, userId));
      await show(chatId, await mainView(code, userId), messageId);
    } else {
      await answer();
    }
  } catch (error) {
    await logError(chatId, userId, `settings ${data}: ${error.message}`);
    const text = error instanceof ModelError ? error.userMessage : 'That did not work. Send /logs to see why.';
    await notice(chatId, `⚠️ ${text}`);
  }
  return true;
}

export { EFFORTS };
