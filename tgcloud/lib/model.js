import { FINETUNE_BASE, MCP_URL } from './constants.js';

// A failure the user should see in plain words, with the raw detail kept for /logs.
export class ModelError extends Error {
  constructor(userMessage, detail) {
    super(detail || userMessage);
    this.userMessage = userMessage;
  }
}

function friendly(status, message) {
  const text = String(message || '');
  if (/no fine-tune called/i.test(text)) {
    return 'That fine-tune is not in the ScholarXIV account of the key in use. Check the model and key in Settings.';
  }
  if (/weights not found|not found for model_path/i.test(text)) {
    return 'My fine-tuned weights are offline right now (they expired on Tinker). Ask the owner to retrain or point me at a live run.';
  }
  if (status === 401 || status === 403) return 'My ScholarXIV API key was refused. Ask the owner to check it.';
  if (status === 402 || /credit|billing|spend/i.test(text)) return 'The Tinker account behind me is out of credits or over its spending limit.';
  if (status === 429) return 'Too many messages at once. Give me a few seconds and try again.';
  if (status >= 500) return 'The model server hit an error. Try again in a moment.';
  return 'I could not get a reply from the model.';
}

function decode(chunk, decoder) {
  return typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
}

// Parses complete SSE events out of `buffer`, returns what is left over.
async function consume(buffer, onEvent) {
  let rest = buffer;
  let at = rest.indexOf('\n\n');
  while (at !== -1) {
    const block = rest.slice(0, at);
    rest = rest.slice(at + 2);
    const data = block.split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (data === '[DONE]') return { rest, done: true };
    if (data) {
      let json = null;
      try {
        json = JSON.parse(data);
      } catch {
        // Not JSON: ignore the event.
      }
      if (json?.error) throw new ModelError(friendly(500, json.error.message), json.error.message);
      const delta = json?.choices?.[0]?.delta;
      if (delta?.reasoning_content || delta?.reasoning) {
        await onEvent({ type: 'reasoning', text: String(delta.reasoning_content || delta.reasoning) });
      }
      if (delta?.content) await onEvent({ type: 'content', text: String(delta.content) });
    }
    at = rest.indexOf('\n\n');
  }
  return { rest, done: false };
}

function checkConfig(config) {
  if (!config.key) {
    throw new ModelError('No ScholarXIV API key is set yet. Open /settings to add one.', 'No ScholarXIV key configured');
  }
  if (!config.model) {
    throw new ModelError('No model is set yet. Open /settings and pick one.', 'No model configured');
  }
}

function requestBody(config, history, stream) {
  const messages = config.system ? [{ role: 'system', content: config.system }, ...history] : history;
  const body = { model: config.model, messages, stream, temperature: config.temperature, max_tokens: config.maxTokens };
  if (config.reasoning) body.reasoning_effort = config.reasoning;
  return body;
}

async function post(fetch, config, body) {
  const response = await fetch(`${FINETUNE_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = `ScholarXIV returned ${response.status}`;
    try {
      const payload = await response.json();
      if (payload?.error?.message) detail = `${response.status}: ${payload.error.message}`;
    } catch {
      // The error body was not JSON.
    }
    throw new ModelError(friendly(response.status, detail), detail);
  }
  return response;
}

// Streams a reply. `config` comes from resolveConfig; `history` is [{ role, content }] oldest first.
export async function streamReply(fetch, config, history, onEvent, shouldStop) {
  checkConfig(config);
  const response = await post(fetch, config, requestBody(config, history, true));
  const route = response.headers.get('x-tinker-route') || 'sampling';
  const decoder = new TextDecoder();
  let buffer = '';
  let stopped = false;
  for await (const chunk of response.body) {
    if (shouldStop && await shouldStop()) {
      stopped = true;
      break;
    }
    buffer += decode(chunk, decoder).replace(/\r\n?/g, '\n');
    const result = await consume(buffer, onEvent);
    buffer = result.rest;
    if (result.done) break;
  }
  if (!stopped && buffer.trim()) await consume(`${buffer}\n\n`, onEvent);
  return { stopped, route };
}

// One short non-streaming call, for the Settings "Test" button.
export async function testModel(fetch, config) {
  checkConfig(config);
  const started = Date.now();
  const response = await post(fetch, config, requestBody(config, [{ role: 'user', content: 'Hi! Reply in one short sentence.' }], false));
  const payload = await response.json();
  const message = payload?.choices?.[0]?.message || {};
  return {
    route: response.headers.get('x-tinker-route') || 'sampling',
    reply: String(message.content || '').trim(),
    thought: Boolean(message.reasoning_content),
    finish: payload?.choices?.[0]?.finish_reason || '',
    ms: Date.now() - started,
  };
}

// The key's fine-tunes, from ScholarXIV's MCP server (list_finetuned_models).
export async function listFinetunes(fetch, key) {
  if (!key) throw new ModelError('Add a ScholarXIV API key first.', 'No key for listing fine-tunes');
  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_finetuned_models', arguments: {} } }),
  });
  const text = await response.text();
  if (!response.ok) throw new ModelError(friendly(response.status, text), `list_finetuned_models ${response.status}: ${text.slice(0, 300)}`);
  const line = text.split('\n').find((l) => l.startsWith('data:'));
  const rpc = JSON.parse(line ? line.slice(5).trim() : text);
  const result = rpc?.result;
  if (!result || result.isError) {
    const detail = result?.content?.[0]?.text || rpc?.error?.message || 'list_finetuned_models failed';
    throw new ModelError('Could not list your fine-tunes. Check the key in Settings.', detail);
  }
  const models = JSON.parse(result.content?.[0]?.text || '[]');
  return (Array.isArray(models) ? models : []).map((m) => ({ id: m.id, name: m.name || m.id, servable: Boolean(m.servable) }));
}
