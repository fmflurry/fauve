import type { CallShare } from '../../core/ports/voice.port';
import { Injectable, signal, type TemplateRef } from '@angular/core';

/** The controls of a call, lent to the page where the golem that is called stands. */
@Injectable({ providedIn: 'root' })
export class CallLine {
  readonly destination = signal<{
    botId: string;
    channelId?: string;
    workerId: string;
    name: string;
  } | null>(null);
  readonly pending = signal<CallShare | null>(null);

  readonly panel = signal<TemplateRef<unknown> | null>(null);
  /** The controls show all that was said, so the golem does not repeat it. */
  readonly unrolled = signal(false);
}
