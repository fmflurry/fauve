import { botIntro, type ModelProvider, type ModelTurn, type TurnUsage } from './echo-provider.js';

export type OllamaOptions = {
  readonly baseUrl: string;
  readonly model: string;
  readonly fetchImpl: typeof fetch;
};

type ParsedOllama = {
  readonly deltas: readonly string[];
  readonly rest: string;
  readonly done: boolean;
  readonly usage: TurnUsage | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function messageContent(value: unknown): string {
  if (!isRecord(value) || !isRecord(value['message'])) {
    return '';
  }
  const content = value['message']['content'];
  return typeof content === 'string' ? content : '';
}

export function parseOllamaNdjson(buffer: string): ParsedOllama {
  const end = buffer.lastIndexOf('\n');
  if (end === -1) {
    return { deltas: [], rest: buffer, done: false, usage: null };
  }
  const complete = buffer.slice(0, end);
  const rest = buffer.slice(end + 1);
  const deltas: string[] = [];
  let done = false;
  let usage: TurnUsage | null = null;
  for (const line of complete.split('\n')) {
    if (line.trim().length === 0) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error('Invalid model stream');
    }
    if (isRecord(parsed) && parsed['done'] === true) {
      done = true;
      usage = finalUsage(parsed);
    }
    const content = messageContent(parsed);
    if (content.length > 0) {
      deltas.push(content);
    }
  }
  return { deltas, rest, done, usage };
}

function evalCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function finalUsage(line: Record<string, unknown>): TurnUsage | null {
  const inputTokens = evalCount(line['prompt_eval_count']);
  const outputTokens = evalCount(line['eval_count']);
  if (inputTokens === null && outputTokens === null) {
    return null;
  }
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    totalTokens: inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null,
    cost: null,
    costCurrency: null,
  };
}

export class OllamaModelProvider implements ModelProvider {
  readonly id = 'ollama' as const;

  constructor(private readonly options: OllamaOptions) {}

  get label(): string {
    return `Ollama · ${this.options.model}`;
  }

  async *complete(turn: ModelTurn): AsyncIterable<string> {
    const baseUrl = this.options.baseUrl.replace(/\/+$/, '');
    let response: Response;
    try {
      response = await this.options.fetchImpl(`${baseUrl}/api/chat`, {
        method: 'POST',
        signal: turn.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.options.model,
          stream: true,
          messages: [
            {
              role: 'system',
              content:
                turn.context && turn.context.length > 0
                  ? `${botIntro(turn)}\n\n${turn.context}`
                  : botIntro(turn),
            },
            ...turn.messages.map((message) => ({ role: message.role, content: message.content })),
          ],
        }),
      });
    } catch {
      throw new Error('Model request failed');
    }
    if (!response.ok || response.body === null) {
      throw new Error('Model request failed');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let finished = false;
    while (!finished) {
      const step = await reader.read();
      if (step.done) {
        break;
      }
      pending += decoder.decode(step.value, { stream: true });
      const parsed = parseOllamaNdjson(pending);
      pending = parsed.rest;
      finished = parsed.done;
      for (const delta of parsed.deltas) {
        yield delta;
      }
      if (parsed.usage !== null) {
        turn.usage?.(parsed.usage);
      }
    }
  }
}
