import { api } from 'sdk';
import { canClaimAdmin, isAdmin, openAdmin } from './admin.js';
import { resolveConfig } from './config.js';
import { openSettings } from './settings.js';
import { escapeHtml, show } from './ui.js';

const SOURCE = { you: 'your setting', bot: 'bot default', env: 'bot default', builtin: 'built-in' };

export async function menuView(userId, isPrivate = true) {
  const admin = await isAdmin(userId);
  const config = await resolveConfig(userId, { admin });
  const ready = Boolean(config.key && config.model);
  const lines = [
    '<b>👋 Dagmawi Babi clone</b>',
    'A fine-tuned model trained to talk like Dagmawi. Send any message to chat with it.',
    '',
    ready
      ? `<b>Model:</b> <code>${escapeHtml(config.model)}</code> <i>(${SOURCE[config.sources.model] || 'set'})</i>`
      : '⚠️ <b>Not set up yet.</b> Open Settings to add a ScholarXIV key and pick a model.',
  ];
  if (!isPrivate) return { text: lines.join('\n'), keyboard: [] };

  const keyboard = [
    [{ text: '💬 Talk to the model', callback_data: 'm:talk' }, { text: '⚙️ Settings', callback_data: 's:m:u' }],
    [{ text: '🆕 New chat', callback_data: 'm:new' }, { text: '📜 Logs', callback_data: 'm:logs' }],
  ];
  if (admin || (await canClaimAdmin())) keyboard.push([{ text: admin ? '🛡 Admin' : '🛡 Claim admin', callback_data: 'm:admin' }]);
  return { text: lines.join('\n'), keyboard };
}

export async function openMenu(chatId, userId, isPrivate, messageId) {
  await show(chatId, await menuView(userId, isPrivate), messageId);
}

/** Menu buttons. `actions` carries the chat.js functions the menu can't import (to avoid a cycle). */
export async function onMenuCallback(query, actions) {
  const data = query.data || '';
  if (!data.startsWith('m:')) return false;
  const userId = query.from.id;
  const chat = query.message?.chat;
  const chatId = chat?.id ?? userId;
  const messageId = query.message?.message_id;
  await api.answerCallbackQuery({ callback_query_id: query.id }).catch(() => {});

  if (data === 'm:home') await openMenu(chatId, userId, chat?.type !== 'group' && chat?.type !== 'supergroup', messageId);
  else if (data === 'm:talk') {
    const config = await resolveConfig(userId, { admin: await isAdmin(userId) });
    if (!config.key || !config.model) await openSettings(chatId, userId, 'u');
    else await api.sendMessage({ chat_id: chatId, text: `Go ahead, say something. You're talking to ${config.model}.` });
  } else if (data === 'm:new') await actions.resetChat(chatId);
  else if (data === 'm:logs') await actions.showLogs(chatId);
  else if (data === 'm:admin') {
    if (chat?.type && chat.type !== 'private') return true;
    await openAdmin(chatId, userId, messageId);
  }
  return true;
}
