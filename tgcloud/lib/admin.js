import { api, db, BotApiError } from 'sdk';
import { eq, sql } from 'sdk/db';
import { admins } from '../schema.js';
import { ADMIN_CODE } from './secrets.js';

const USERS_PER_PAGE = 8;
const EXCHANGES_PER_PAGE = 5;
const TEXT_LIMIT = 4096;

function escapeHtml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function clip(value, max) {
  const text = String(value ?? '').trim();
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function ago(ms) {
  const seconds = Math.max(0, Math.round((Date.now() - Number(ms)) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

function when(ms) {
  return `${new Date(Number(ms)).toISOString().slice(0, 16).replace('T', ' ')} UTC (${ago(ms)})`;
}

function who(row) {
  const handle = row.username ? `@${row.username}` : `id ${row.user_id}`;
  return row.name ? `${handle} (${row.name})` : handle;
}

function whoShort(row) {
  return row.username ? `@${row.username}` : clip(row.name || `id ${row.user_id}`, 20);
}

export async function isAdmin(userId) {
  if (!userId) return false;
  const row = await db.select().from(admins).where(eq(admins.userId, userId)).get();
  return Boolean(row);
}

// ---- views: each returns { text, keyboard } ----

export async function homeView(page) {
  const totals = await db.get(sql`SELECT count(*) AS messages, count(DISTINCT user_id) AS people FROM transcript`);
  const people = Number(totals?.people || 0);
  const pages = Math.max(1, Math.ceil(people / USERS_PER_PAGE));
  const safe = Math.min(Math.max(page, 0), pages - 1);
  const rows = await db.all(sql`
    SELECT user_id, max(username) AS username, max(name) AS name, count(*) AS n,
           sum(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END) AS failed, max(created_at) AS last
    FROM transcript GROUP BY user_id ORDER BY last DESC
    LIMIT ${USERS_PER_PAGE} OFFSET ${safe * USERS_PER_PAGE}`);

  const lines = [`<b>Admin</b>`, `${people} ${people === 1 ? 'person' : 'people'} · ${Number(totals?.messages || 0)} messages`, ''];
  if (!rows.length) lines.push('Nobody has texted the bot yet.');
  rows.forEach((row, i) => {
    const failed = Number(row.failed) ? `, ${row.failed} failed` : '';
    lines.push(`${safe * USERS_PER_PAGE + i + 1}. ${escapeHtml(who(row))}: ${row.n} msgs${failed}, ${ago(row.last)}`);
  });
  if (pages > 1) lines.push('', `Page ${safe + 1} of ${pages}`);

  const keyboard = rows.map((row) => [{ text: `${whoShort(row)} · ${row.n}`, callback_data: `a:u:${row.user_id}:0` }]);
  const nav = [];
  if (safe > 0) nav.push({ text: '‹ Prev', callback_data: `a:h:${safe - 1}` });
  nav.push({ text: 'Latest messages', callback_data: 'a:r:0' });
  if (safe < pages - 1) nav.push({ text: 'Next ›', callback_data: `a:h:${safe + 1}` });
  keyboard.push(nav);
  keyboard.push([{ text: '↻ Refresh', callback_data: `a:h:${safe}` }]);
  return { text: lines.join('\n'), keyboard };
}

function exchangeLines(row, { showWho, budget }) {
  const where = row.chat_type === 'private' ? '' : ` in ${escapeHtml(row.chat_title || 'a group')}`;
  const head = showWho ? `<b>${escapeHtml(who(row))}</b>${where} · ${when(row.created_at)}` : `<b>${when(row.created_at)}</b>${where}`;
  const answer = row.reply != null
    ? `🤖 ${escapeHtml(clip(row.reply, budget))}`
    : `⚠️ <i>${escapeHtml(clip(row.error || 'No reply', 200))}</i>`;
  return [head, `<blockquote>👤 ${escapeHtml(clip(row.prompt, Math.round(budget * 0.6)))}</blockquote>`, answer, ''];
}

export async function exchangesView({ userId, page }) {
  const filter = userId == null ? sql`` : sql`WHERE user_id = ${userId}`;
  const count = await db.get(sql`SELECT count(*) AS n FROM transcript ${filter}`);
  const total = Number(count?.n || 0);
  const pages = Math.max(1, Math.ceil(total / EXCHANGES_PER_PAGE));
  const safe = Math.min(Math.max(page, 0), pages - 1);
  const rows = await db.all(sql`
    SELECT * FROM transcript ${filter} ORDER BY id DESC
    LIMIT ${EXCHANGES_PER_PAGE} OFFSET ${safe * EXCHANGES_PER_PAGE}`);

  const title = userId == null
    ? '<b>Latest messages</b>'
    : `<b>${escapeHtml(rows[0] ? who(rows[0]) : `id ${userId}`)}</b> · ${total} messages`;
  const lines = [title, `Newest first · page ${safe + 1} of ${pages}`, ''];
  if (!rows.length) lines.push('Nothing yet.');
  // Share the 4096-character message limit between the exchanges on the page.
  const budget = Math.max(200, Math.floor((TEXT_LIMIT - 400) / Math.max(rows.length, 1)) - 150);
  for (const row of rows) lines.push(...exchangeLines(row, { showWho: userId == null, budget }));

  const base = userId == null ? 'a:r' : `a:u:${userId}`;
  const nav = [];
  if (safe > 0) nav.push({ text: '‹ Newer', callback_data: `${base}:${safe - 1}` });
  if (safe < pages - 1) nav.push({ text: 'Older ›', callback_data: `${base}:${safe + 1}` });
  const keyboard = [];
  if (nav.length) keyboard.push(nav);
  keyboard.push([{ text: '« People', callback_data: 'a:h:0' }, { text: '↻ Refresh', callback_data: `${base}:${safe}` }]);
  return { text: clip(lines.join('\n'), TEXT_LIMIT), keyboard };
}

async function show(chatId, view, messageId) {
  const params = {
    chat_id: chatId,
    text: view.text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: view.keyboard },
  };
  if (messageId) {
    try {
      await api.editMessageText({ ...params, message_id: messageId });
      return;
    } catch (error) {
      if (!(error instanceof BotApiError)) throw error;
      if (/not modified/i.test(error.description || '')) return;
      // The message is too old to edit or is gone: send a new one.
    }
  }
  await api.sendMessage(params);
}

// ---- entry points ----

export async function onAdminCommand(message, text) {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  if (message.chat.type !== 'private') return; // never show transcripts in a group

  if (!(await isAdmin(userId))) {
    const code = text.split(/\s+/)[1] || '';
    if (ADMIN_CODE && code === ADMIN_CODE) {
      await db.insert(admins).values({ userId, addedAt: Date.now() }).onConflictDoNothing({ target: admins.userId }).run();
      await api.sendMessage({ chat_id: chatId, text: 'You are now an admin. You can delete your /admin message.' });
    } else {
      await api.sendMessage({ chat_id: chatId, text: 'Unknown command. Just send a message to chat, or /new to start over.' });
      return;
    }
  }
  await show(chatId, await homeView(0));
}

export async function onAdminCallback(query) {
  const data = query.data || '';
  if (!data.startsWith('a:')) return false;
  const allowed = await isAdmin(query.from?.id);
  await api.answerCallbackQuery({ callback_query_id: query.id, ...(allowed ? {} : { text: 'Admins only.' }) }).catch(() => {});
  if (!allowed) return true;

  const chatId = query.message?.chat.id ?? query.from.id;
  const messageId = query.message?.message_id;
  let match;
  if ((match = /^a:h:(\d+)$/.exec(data))) await show(chatId, await homeView(Number(match[1])), messageId);
  else if ((match = /^a:r:(\d+)$/.exec(data))) await show(chatId, await exchangesView({ page: Number(match[1]) }), messageId);
  else if ((match = /^a:u:(-?\d+):(\d+)$/.exec(data))) {
    await show(chatId, await exchangesView({ userId: Number(match[1]), page: Number(match[2]) }), messageId);
  }
  return true;
}
