import { db } from 'sdk';
import { desc, eq } from 'sdk/db';
import { logs } from '../schema.js';

export async function logError(chatId, userId, message) {
  const text = String(message || '').replace(/\s+/g, ' ').trim().slice(0, 2_000);
  if (!text) return;
  console.error(text);
  try {
    await db.insert(logs).values({ createdAt: Date.now(), chatId, userId, message: text }).run();
  } catch (error) {
    console.error('Could not store an error log', error?.message || error);
  }
}

export async function recentLogs(chatId, limit = 10) {
  return db.select().from(logs).where(eq(logs.chatId, chatId)).orderBy(desc(logs.id)).limit(limit).all();
}
