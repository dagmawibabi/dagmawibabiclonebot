import { onMessage } from '../lib/chat.js';

export default function message(message) {
  return onMessage(message);
}
