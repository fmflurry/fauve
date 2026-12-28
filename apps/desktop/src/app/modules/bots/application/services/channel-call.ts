import { translate } from '@/core/i18n';
import { signal } from '@angular/core';
import { channelActions, type Channel, type DeviceDescriptor, type OwnerFile } from '@fauve/shared';
import { filter, firstValueFrom, startWith, switchMap } from 'rxjs';
import { newDeviceId } from '@/connection/device-identity';
import type { ChannelsUseCase } from '../use-cases/channels.use-case';
import type { ChannelChanges } from './channel-changes';

export class ChannelCall {
  readonly title;
  readonly waiting = signal(false);
  private pending?: { owner: string; previous: Set<string>; active?: string };
  private signal?: AbortSignal;
  private revision = 0;

  constructor(
    readonly id: string,
    readonly bearerId: string,
    title: string,
    private readonly channels: ChannelsUseCase,
    private readonly changes: ChannelChanges,
    readonly device?: DeviceDescriptor,
  ) {
    this.title = signal(title);
  }

  listen(signal: AbortSignal, reply: (text: string) => void, unavailable: () => void): void {
    this.signal = signal;
    const sub = this.changes.changes
      .pipe(
        filter((id) => id === null || id === this.id),
        startWith(this.id),
        switchMap(() => this.channels.get(this.id)),
      )
      .subscribe({
        next: (channel) => {
          if (
            channel.id !== this.id ||
            !channelActions(channel).post ||
            channel.bearerId !== this.bearerId
          )
            return unavailable();
          this.title.set(channel.title);
          this.read(channel, reply);
        },
        error: unavailable,
      });
    const close = () => {
      sub.unsubscribe();
      this.interrupt();
    };
    if (signal.aborted) close();
    else signal.addEventListener('abort', close, { once: true });
  }

  async send(text: string, readReply = true, attachments?: readonly OwnerFile[]): Promise<void> {
    const signal = this.signal;
    if (!signal || signal.aborted) return;
    this.interrupt();
    const revision = this.revision;
    const owner = newDeviceId();
    const channel = await firstValueFrom(
      this.channels.post(
        this.id,
        text,
        attachments?.length ? attachments : undefined,
        undefined,
        owner,
        this.device,
        true,
      ),
    );
    if (!readReply || signal.aborted || revision !== this.revision) return;
    // A previous answer can move below queued speech when a delegation finishes.
    const previous = new Set<string>();
    let active: string | undefined;
    for (const row of channel.messages) {
      if (row.id === owner) break;
      if (row.role !== 'bearer') continue;
      previous.add(row.id);
      if (row.status === 'running') active = row.id;
    }
    this.pending = { owner, previous, active };
    this.waiting.set(true);
    this.changes.tell(this.id);
  }

  async followUp(text: string, id: string, current: () => boolean): Promise<void> {
    const channel = await firstValueFrom(this.channels.get(this.id));
    if (
      !current() ||
      channel.id !== this.id ||
      channel.bearerId !== this.bearerId ||
      !channelActions(channel).post
    )
      throw new Error(translate('Channel unavailable'));
    await firstValueFrom(this.channels.post(this.id, text, undefined, undefined, id, this.device));
    this.changes.tell(this.id);
  }

  interrupt(): void {
    this.revision++;
    this.pending = undefined;
    this.waiting.set(false);
  }

  private read(channel: Channel, reply: (text: string) => void): void {
    const pending = this.pending;
    if (!pending) return;
    const index = channel.messages.findIndex((row) => row.id === pending.owner);
    const owner = channel.messages[index];
    if (channel.state === 'stopped') return this.interrupt();
    if (!owner || owner.delivery === 'queued') return;
    const answer =
      owner.delivery === 'steered' && pending.active
        ? channel.messages.find((row) => row.id === pending.active)
        : channel.messages
            .slice(index + 1)
            .find((row) => row.role === 'bearer' && !pending.previous.has(row.id));
    if (!answer && !channel.running) return this.interrupt();
    if (!answer || answer.status === 'running') return;
    this.interrupt();
    if (answer.status === 'done') reply(answer.text);
  }
}
