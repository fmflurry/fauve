import { randomUUID } from 'node:crypto';
import {
  preferenceReplySchema,
  type PreferenceArea,
  type PreferenceReply,
  type ServerEvent,
} from '@fauve/shared';

type Finish = (reply: PreferenceReply | null) => void;
type Reader = (area: PreferenceArea) => Promise<PreferenceReply | null>;
const key = (bot: string, device: string, request: string) =>
  JSON.stringify([bot, device, request]);

/** Private challenges travel on the original response only, never on a bot's broadcast stream. */
export class CompanionPreferences {
  private readonly readers = new Map<string, { host: boolean; read: Reader }>();
  private readonly pending = new Map<
    string,
    { device: string; bot: string; area: PreferenceArea; finish: Finish }
  >();

  isHost(bot: string, device: string, requestId: string) {
    return this.readers.get(key(bot, device, requestId))?.host === true;
  }

  subscribe(
    bot: string,
    device: string,
    requestId: string,
    host: boolean,
    send?: (event: ServerEvent) => void,
  ) {
    const id = key(bot, device, requestId);
    if (this.readers.has(id)) return () => {};
    const open = new Set<Finish>();
    const reads = new Map<PreferenceArea, Promise<PreferenceReply | null>>();
    this.readers.set(id, {
      host,
      read: (area) => {
        if (!send) return Promise.resolve(null);
        const prior = reads.get(area);
        if (prior) return prior;
        const read = new Promise<PreferenceReply | null>((resolve) => {
          const nonce = randomUUID();
          const finish: Finish = (reply) => {
            clearTimeout(timer);
            open.delete(finish);
            this.pending.delete(nonce);
            resolve(reply);
          };
          const timer = setTimeout(() => finish(null), 4000);
          open.add(finish);
          this.pending.set(nonce, { device, bot, area, finish });
          send({ type: 'chat.preferences', area, nonce, requestId });
        });
        reads.set(area, read);
        return read;
      },
    });
    return () => {
      this.readers.delete(id);
      for (const finish of open) finish(null);
    };
  }

  async read(bot: string, device: string, requestId: string, area: PreferenceArea) {
    return (await this.readers.get(key(bot, device, requestId))?.read(area))?.data ?? null;
  }

  reply(bot: string | undefined, device: string, nonce: string, body: unknown) {
    const waiting = this.pending.get(nonce);
    if (!waiting || waiting.bot !== bot || waiting.device !== device) return false;
    const parsed = preferenceReplySchema.safeParse(body);
    if (!parsed.success || parsed.data.area !== waiting.area) return false;
    waiting.finish(parsed.data);
    return true;
  }
}
