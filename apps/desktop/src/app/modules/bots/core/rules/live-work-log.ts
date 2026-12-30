import { translate } from '@/core/i18n';
import type { LiveChannelJob } from '@fauve/shared';
import type { LiveOptions, VoiceEvent } from '../ports/voice.port';

export class LiveWorkLog {
  private readonly turns = new Map<string, number>();
  private readonly states = new Map<string, { text: string; failed: boolean }>();

  constructor(private readonly trace: LiveOptions['trace']) {}

  track(id: string, turn: number) {
    this.turns.set(id, turn);
  }

  private update(id: string, text: string, failed = false) {
    const turn = this.turns.get(id);
    if (!turn || this.states.get(id)?.text === text) return;
    this.states.set(id, { text, failed });
    this.trace(turn, text);
  }

  brief(
    id: string,
    phase: 'preparing' | 'ready' | 'playing' | 'played' | 'interrupted' | 'failed',
  ) {
    this.update(
      id,
      {
        preparing: translate('Preparing spoken summary'),
        ready: translate('Spoken summary ready · waiting for silence'),
        playing: translate('Playing spoken summary'),
        played: translate('Spoken summary played'),
        interrupted: translate('Spoken summary interrupted · see chat'),
        failed: translate('Spoken summary unavailable · see chat'),
      }[phase],
    );
  }

  channel(job: LiveChannelJob) {
    const turn = this.turns.get(job.segmentId);
    if (job.rowId && turn && !this.turns.has(job.rowId)) this.track(job.rowId, turn);
    const label = {
      queued: translate('Queued in channel'),
      running: translate('Channel work started'),
      done: translate('Channel reply received'),
      failed: translate('Channel work failed or stopped'),
    }[job.state];
    this.update(job.segmentId, job.rowId ? label + ' · ' + job.rowId.slice(0, 8) : label);
  }

  worker(event: VoiceEvent) {
    const id = event.requestId;
    switch (event.type) {
      case 'voice.delivery':
        if (event.state === 'unconfirmed' && this.states.get(id)?.failed) return;
        return this.update(
          id,
          {
            queued: translate('Queued on this device'),
            steered: translate('Added to running work'),
            unconfirmed: translate('Delivery unconfirmed · check chat'),
          }[event.state],
        );
      case 'chat.routed': {
        const label = {
          new: translate('Session started'),
          resumed: translate('Session resumed'),
          queued: translate('Queued in session'),
          steered: translate('Added to running session'),
          answered: translate('Answered without a session'),
        }[event.mode];
        return this.update(
          id,
          event.sessionId ? label + ' · ' + event.sessionId.slice(0, 8) : label,
        );
      }
      case 'chat.ack':
        return this.update(id, translate('Chat received the request'));
      case 'chat.route_choice':
        return this.update(id, translate('Choose a session in chat'));
      case 'approval.required':
        return this.update(id, translate('Waiting for approval'));
      case 'approval.settled':
        return this.update(
          id,
          {
            approved: translate('Approval granted'),
            denied: translate('Approval denied'),
            expired: translate('Approval expired'),
          }[event.status],
        );
      case 'chat.status':
        return this.update(
          id,
          event.kind
            ? {
                intent: translate('Agent shared a plan'),
                reasoning: translate('Agent thinking'),
                tool: translate('Agent using a tool'),
              }[event.kind]
            : translate('Agent working'),
        );
      case 'chat.delta':
        return this.update(id, translate('Writing in chat'));
      case 'chat.message':
        return this.update(id, translate('Message posted in chat'));
      case 'chat.error':
        return this.update(id, translate('Work failed'), true);
      case 'chat.done':
        return event.taskStatus?.status === 'failed'
          ? this.update(id, translate('Work failed'), true)
          : this.update(id, translate('Reply received in chat'));
    }
  }
}
