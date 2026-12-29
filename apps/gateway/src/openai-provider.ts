import { botIntro, type ModelProvider, type ModelTurn } from './echo-provider.js';

export type OpenAiCompatibleOptions = {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly fetchImpl: typeof fetch;
};

type ParsedOpenAiSse = {
  readonly deltas: readonly string[];
  readonly rest: string;
  readonly done: boolean;
};

function contentDelta(value: unknown): string {
  if (typeof value !== 'object' || value === null || !('choices' in value)) {
    return '';
  }
  const choices = value.choices;
  if (!Array.isArray(choices)) {
    return '';
  }
  const first: unknown = choices[0];
  if (typeof first !== 'object' || first === null || !('delta' in first)) {
    return '';
  }
  const delta = first.delta;
  if (typeof delta !== 'object' || delta === null || !('content' in delta)) {
    return '';
  }
  return typeof delta.content === 'string' ? delta.content : '';
}

export function parseOpenAiSse(buffer: string): ParsedOpenAiSse {
  const separator = '\n\n';
  const completeEnd = buffer.lastIndexOf(separator);
  if (completeEnd === -1) {
    return { deltas: [], rest: buffer, done: false };
  }
  const complete = buffer.slice(0, completeEnd);
  const rest = buffer.slice(completeEnd + separator.length);
  const deltas: string[] = [];
  let done = false;
  for (const frame of complete.split(separator)) {
    const dataLine = frame.split('\n').find((line) => line.startsWith('data:'));
    const data = dataLine?.slice('data:'.length).trim() ?? '';
    if (data === '[DONE]') {
      done = true;
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      throw new Error('Invalid model stream');
    }
    const content = contentDelta(parsed);
    if (content.length > 0) {
      deltas.push(content);
    }
  }
  return { deltas, rest, done };
}

export class OpenAiCompatibleModelProvider implements ModelProvider {
  readonly id = 'openai-compatible' as const;

  constructor(private readonly options: OpenAiCompatibleOptions) {}

  get label(): string {
    return this.options.model;
  }

  async *complete(turn: ModelTurn): AsyncIterable<string> {
    const baseUrl = this.options.baseUrl.replace(/\/+$/, '');
    let response: Response;
    try {
      response = await this.options.fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: turn.signal,
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
        },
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
      throw new Error(`Model request failed (${response.status})`);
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
      const parsed = parseOpenAiSse(pending);
      pending = parsed.rest;
      finished = parsed.done;
      for (const delta of parsed.deltas) {
        yield delta;
      }
    }
  }
}
