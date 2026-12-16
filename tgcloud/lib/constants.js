// ScholarXIV's OpenAI-compatible endpoint for fine-tunes. Replies come from Tinker Serving
// when it is on for the account and the run can be served, else from Tinker's sampling API.
export const FINETUNE_BASE = 'https://www.scholarxiv.com/api/ml/finetune/v1';

// Messages (user + assistant) sent with each request.
export const HISTORY_LIMIT = 20;

export const STORED_TURN_LIMIT = 8_000;

export const RICH_TEXT_LIMIT = 32_000;
