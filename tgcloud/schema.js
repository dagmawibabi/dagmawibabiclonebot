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

// Settings entered in chat. scope 'global' = bot defaults (admins), 'u:<telegram id>' = one user's own.
// A user's value wins over the bot default, which wins over .env, which wins over the built-in default.
export const settings = table('settings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  scope: text('scope').notNull(),
  field: text('field').notNull(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
  updatedBy: integer('updated_by').notNull(),
}, (t) => ({
  scopeFieldIdx: index('idx_settings_scope_field').on(t.scope, t.field),
}));

// A settings prompt waiting for the user's next message ("Send the model id…").
export const pending = table('pending', {
  key: text('key').primaryKey(), // '<chat id>:<user id>'
  scope: text('scope').notNull(),
  field: text('field').notNull(),
  createdAt: integer('created_at').notNull(),
});
