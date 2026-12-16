import { api } from 'sdk';
import { onAdminCallback } from '../lib/admin.js';

export default async function callbackQuery(query) {
  if (await onAdminCallback(query)) return;
  await api.answerCallbackQuery({ callback_query_id: query.id }).catch(() => {});
}
