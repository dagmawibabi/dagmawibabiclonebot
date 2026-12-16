import { onCallback } from '../lib/chat.js';

export default function callbackQuery(query) {
  return onCallback(query);
}
