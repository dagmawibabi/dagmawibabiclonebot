import { table, integer, text, index } from 'sdk/db';

// One row per message in a chat's running conversation with the clone.
export const turns = table('turns', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').notNull(),
  role: text('role').notNull(),
  content: text('content').notNull(),
}, (t) => ({
  chatIdx: index('idx_turns_chat').on(t.chatId),
}));

// Drafts the user pressed Stop on (stopped_message_generation updates).
export const stops = table('stops', {
  draftId: integer('draft_id').primaryKey(),
  chatId: integer('chat_id').notNull(),
});

// Errors per chat, readable with /logs.
export const logs = table('logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  createdAt: integer('created_at').notNull(),
  chatId: integer('chat_id').notNull(),
  userId: integer('user_id').notNull(),
  message: text('message').notNull(),
}, (t) => ({
  chatIdx: index('idx_logs_chat').on(t.chatId),
}));

// Every exchange, kept for /admin. /new does not clear it.
export const transcript = table('transcript', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  createdAt: integer('created_at').notNull(),
  chatId: integer('chat_id').notNull(),
  chatType: text('chat_type').notNull(),
  chatTitle: text('chat_title'),
  userId: integer('user_id').notNull(),
  username: text('username'),
  name: text('name'),
  prompt: text('prompt').notNull(),
  reply: text('reply'),
  error: text('error'),
}, (t) => ({
  userIdx: index('idx_transcript_user').on(t.userId),
  createdIdx: index('idx_transcript_created').on(t.createdAt),
}));

// Telegram users allowed to use /admin (they joined with /admin <ADMIN_CODE>).
export const admins = table('admins', {
  userId: integer('user_id').primaryKey(),
  addedAt: integer('added_at').notNull(),
});
