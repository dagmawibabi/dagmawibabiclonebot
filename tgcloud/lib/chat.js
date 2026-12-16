import { api, db, fetch, BotApiError } from 'sdk';
import { desc, eq } from 'sdk/db';
import { stops, transcript, turns } from '../schema.js';
import { HISTORY_LIMIT, RICH_TEXT_LIMIT, STORED_TURN_LIMIT } from './constants.js';
import { ModelError, streamReply } from './model.js';
import { logError, recentLogs } from './log.js';
import { isAdmin, onAdminCallback, onAdminCommand } from './admin.js';
import { resolveConfig } from './config.js';
import { cancelPending, onSettingsCallback, openSettings, quickSet, takePendingInput } from './settings.js';
import { onMenuCallback, openMenu } from './menu.js';

let me = null;
async function botUser() {
  if (!me) me = await api.getMe();
  return me;
}

function parseCommand(text) {
  const match = /^\/([a-z0-9_]+)(?:@(\S+))?/i.exec(text);
  return match ? { name: match[1].toLowerCase(), target: match[2] } : null;
}

function clip(value, max) {
  const text = String(value ?? '').trim();
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

// Fine-tunes trained on chat data sometimes wrap a whole answer in a fence.
function unwrapFence(text) {
  const match = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i.exec(text.trim());
  return match ? match[1] : text;
}

// Closes an unfinished code fence so a streaming draft renders.
function previewMarkdown(text) {
  return (text.split('```').length - 1) % 2 === 1 ? `${text}\n\`\`\`` : text;
}

function thinkingText(reasoning) {
  const clean = reasoning.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Thinking…';
  return clean.length > 180 ? `…${clean.slice(-180)}` : clean;
}

async function send(chatId, markdown, replyTo) {
  const reply = replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {};
  try {
    return await api.sendRichMessage({ chat_id: chatId, rich_message: { markdown }, ...reply });
  } catch (error) {
    if (!(error instanceof BotApiError)) throw error;
    return api.sendMessage({ chat_id: chatId, text: clip(markdown, 4000), ...reply });
  }
}

async function resetChat(chatId) {
  await db.delete(turns).where(eq(turns.chatId, chatId)).run();
  await send(chatId, 'Started a new conversation. I have forgotten what we said before.');
}

async function showLogs(chatId) {
  const rows = await recentLogs(chatId);
  if (!rows.length) {
    await api.sendMessage({ chat_id: chatId, text: 'No errors recorded for this chat.' });
    return;
  }
  const text = rows.map((row) => `${new Date(row.createdAt).toISOString().slice(0, 16).replace('T', ' ')} ${row.message}`).join('\n\n');
  await api.sendMessage({ chat_id: chatId, text: clip(text, 4000) });
}

async function stopped(id) {
  try {
    return Boolean(await db.select().from(stops).where(eq(stops.draftId, id)).get());
  } catch {
    return false;
  }
}

// Keeps a permanent record of the exchange for /admin. Never blocks the reply.
async function record(message, prompt, { reply = null, error = null } = {}) {
  const from = message.from || {};
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || null;
  try {
    await db.insert(transcript).values({
      createdAt: Date.now(),
      chatId: message.chat.id,
      chatType: message.chat.type || 'private',
      chatTitle: message.chat.title || null,
      userId: from.id || message.chat.id,
      username: from.username || null,
      name,
      prompt: prompt.slice(0, STORED_TURN_LIMIT),
      reply: reply == null ? null : reply.slice(0, STORED_TURN_LIMIT),
      error: error == null ? null : String(error).slice(0, 1_000),
    }).run();
  } catch (cause) {
    console.error('Could not record the exchange', cause?.message || cause);
  }
}

async function reply(message, text) {
  const chatId = message.chat.id;
  const userId = message.from?.id || chatId;
  const isPrivate = message.chat.type === 'private';
  const replyTo = isPrivate ? undefined : message.message_id;

  const [saved] = await db.insert(turns)
    .values({ chatId, role: 'user', content: text.slice(0, STORED_TURN_LIMIT) })
    .returning()
    .run();
  const recent = await db.select().from(turns)
    .where(eq(turns.chatId, chatId))
    .orderBy(desc(turns.id))
    .limit(HISTORY_LIMIT)
    .all();
  const history = recent.reverse().map((turn) => ({ role: turn.role, content: turn.content }));
  // Some chat templates want the conversation to open with a user turn.
  while (history.length && history[0].role !== 'user') history.shift();

  // The sender's settings: theirs, else the bot defaults, else .env.
  const config = await resolveConfig(userId, { admin: await isAdmin(userId) });

  // Drafts stream into private chats only; groups get the finished message.
  const draftId = Math.floor(Math.random() * 2_000_000_000) + 1;
  let content = '';
  let reasoning = '';
  let draftMode = isPrivate ? 'rich' : 'off';
  let lastDraftAt = 0;

  const pushDraft = async (force) => {
    if (draftMode === 'off') return;
    const now = Date.now();
    if (!force && now - lastDraftAt < 300) return;
    lastDraftAt = now;
    try {
      if (draftMode === 'rich') {
        await api.sendRichMessageDraft({
          chat_id: chatId,
          draft_id: draftId,
          rich_message: content
            ? { markdown: previewMarkdown(content).slice(0, RICH_TEXT_LIMIT) }
            : { blocks: [{ type: 'thinking', text: thinkingText(reasoning) }] },
          can_stop: true,
          keep_on_stop: true,
        });
      } else {
        await api.sendMessageDraft({
          chat_id: chatId,
          draft_id: draftId,
          text: content ? content.slice(0, 4000) : '…',
          can_stop: true,
          keep_on_stop: true,
        });
      }
    } catch (error) {
      if (!(error instanceof BotApiError)) throw error;
      draftMode = draftMode === 'rich' ? 'plain' : 'off';
      lastDraftAt = 0;
      if (draftMode !== 'off') await pushDraft(true);
    }
  };

  if (isPrivate) await pushDraft(true);
  else await api.sendChatAction({ chat_id: chatId, action: 'typing' }).catch(() => {});

  let result;
  try {
    result = await streamReply(
      fetch,
      config,
      history,
      async (event) => {
        const first = event.type === 'content' && !content;
        if (event.type === 'reasoning') reasoning += event.text;
        if (event.type === 'content') content += event.text;
        await pushDraft(first);
      },
      () => stopped(draftId),
    );
  } catch (error) {
    await logError(chatId, userId, error.message || 'The model request failed.');
    await record(message, text, { error: error.message || 'The model request failed.' });
    if (saved?.id != null) await db.delete(turns).where(eq(turns.id, saved.id)).run();
    await db.delete(stops).where(eq(stops.draftId, draftId)).run().catch(() => {});
    const userMessage = error instanceof ModelError ? error.userMessage : 'Something went wrong. Send /logs to see what.';
    await api.sendMessage({ chat_id: chatId, text: userMessage, ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}) });
    return;
  }
  await db.delete(stops).where(eq(stops.draftId, draftId)).run().catch(() => {});

  const answer = unwrapFence(content).trim();
  if (!answer) {
    if (result.stopped) {
      await record(message, text, { error: 'Stopped by the user before any answer.' });
      return;
    }
    await record(message, text, { error: 'Empty reply.' });
    await logError(chatId, userId, `Empty reply (route ${result.route}${reasoning ? ', it only thought; raise Max tokens in /settings' : ''}).`);
    if (saved?.id != null) await db.delete(turns).where(eq(turns.id, saved.id)).run();
    await api.sendMessage({ chat_id: chatId, text: 'I came up empty that time. Try again?' });
    return;
  }

  await db.insert(turns).values({ chatId, role: 'assistant', content: answer.slice(0, STORED_TURN_LIMIT) }).run();
  await record(message, text, { reply: answer });
  await send(chatId, answer.length > RICH_TEXT_LIMIT ? `${answer.slice(0, RICH_TEXT_LIMIT - 1)}…` : answer, replyTo);
}

// In groups, answer only when mentioned, replied to, or given a command.
async function addressedText(message) {
  const text = (message.text || message.caption || '').trim();
  if (message.chat.type === 'private') return text;
  const bot = await botUser();
  const mention = `@${bot.username}`;
  const repliedToBot = message.reply_to_message?.from?.id === bot.id;
  if (text.toLowerCase().includes(mention.toLowerCase())) {
    return text.replace(new RegExp(mention.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), '').trim();
  }
  return repliedToBot ? text : '';
}

export async function onMessage(message) {
  const chatId = message.chat.id;
  const raw = (message.text || '').trim();
  const userId = message.from?.id || chatId;
  const isPrivate = message.chat.type === 'private';
  const command = parseCommand(raw);
  if (command) {
    if (command.target && !isPrivate) {
      const bot = await botUser();
      if (command.target.toLowerCase() !== String(bot.username).toLowerCase()) return;
    }
    if (isPrivate) await cancelPending(chatId, userId); // a command abandons a half-finished setting
    const args = raw.replace(/^\/\S+\s*/, '');
    if (command.name === 'start' || command.name === 'help' || command.name === 'menu') return openMenu(chatId, userId, isPrivate);
    if (command.name === 'new' || command.name === 'reset') return resetChat(chatId);
    if (command.name === 'logs') return showLogs(chatId);
    if (command.name === 'admin') return onAdminCommand(message, raw);
    if (command.name === 'cancel') return api.sendMessage({ chat_id: chatId, text: 'Cancelled.' });
    if (command.name === 'settings' || command.name === 'set') {
      if (!isPrivate) return api.sendMessage({ chat_id: chatId, text: 'Open settings in a private chat with me.' });
      return command.name === 'set' && args ? quickSet(message, args) : openSettings(chatId, userId, 'u');
    }
    if (isPrivate) return openMenu(chatId, userId, true);
    return;
  }

  // A settings prompt is waiting for this message.
  if (raw && (await takePendingInput(message, raw))) return;

  const text = await addressedText(message);
  if (!text) {
    if (message.chat.type === 'private') {
      await api.sendMessage({ chat_id: chatId, text: 'I can only read text for now. Send me a message.' });
    }
    return;
  }
  await reply(message, text);
}

// Every button press: the menu, settings, then the admin panel.
export async function onCallback(query) {
  if (await onMenuCallback(query, { resetChat, showLogs })) return;
  if (await onSettingsCallback(query)) return;
  if (await onAdminCallback(query)) return;
  await api.answerCallbackQuery({ callback_query_id: query.id }).catch(() => {});
}
