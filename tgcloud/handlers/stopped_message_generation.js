import { db } from 'sdk';
import { stops } from '../schema.js';

// The user pressed Stop on a streaming draft: record it so the reply loop ends.
export default async function stoppedMessageGeneration(stopped) {
  const draftId = stopped?.draft_id;
  const chatId = stopped?.chat?.id;
  if (draftId == null || chatId == null) return;
  try {
    await db.insert(stops).values({ draftId, chatId }).run();
  } catch {
    // Already recorded.
  }
}
