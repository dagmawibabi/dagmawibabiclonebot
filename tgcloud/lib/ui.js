import { api, BotApiError } from 'sdk';

export function escapeHtml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function clip(value, max) {
  const text = String(value ?? '').trim();
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

// Shows an HTML panel with buttons: edits `messageId` in place when given, else sends a new one.
export async function show(chatId, view, messageId) {
  const params = {
    chat_id: chatId,
    text: clip(view.text, 4096),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: view.keyboard || [] },
  };
  if (messageId) {
    try {
      return await api.editMessageText({ ...params, message_id: messageId });
    } catch (error) {
      if (!(error instanceof BotApiError)) throw error;
      if (/not modified/i.test(error.description || '')) return null;
      // Too old to edit or gone: send a new one.
    }
  }
  return api.sendMessage(params);
}

export async function notice(chatId, text) {
  return api.sendMessage({ chat_id: chatId, text, link_preview_options: { is_disabled: true } });
}
