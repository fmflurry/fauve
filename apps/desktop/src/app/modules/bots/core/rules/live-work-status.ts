import type { VoiceEvent } from '../ports/voice.port';

// Only these facts go back to the voice model. Never forward a worker's raw
// status, tool arguments, session details or an unverified answer.
const descriptions = {
  sending: 'Sending request. Start not confirmed yet.',
  received: 'Request received. Start not confirmed yet.',
  queued: 'Waiting for earlier work to finish. No confirmation requested for this task.',
  running: 'Work started. No result yet.',
  approval: 'Waiting for approval in chat.',
  choice: 'Waiting for a session choice in chat.',
  unconfirmed: 'Delivery unconfirmed. Check chat.',
  failed: 'Work failed. Check chat.',
  done: 'Reply in chat, preparing spoken summary.',
  available: 'Result available.',
  silent: 'Result in chat. Spoken summary unavailable.',
};

type Phase = keyof typeof descriptions;

// Only match a whole progress question. A correction or an extra action in
// the same breath must still reach the ordinary tool and review paths.
export function progressQuestion(words: string): boolean {
  const text = words
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’'.,!?…:«»"–-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^(?:non )?(?:j ai (?:dit|demande) |je (?:te )?demande |i said )?/, '')
    .replace(/^(?:et |alors |mais |donc |du coup )/, '')
    .replace(/ (?:alors|du coup|s il te plait|please)$/, '');
  return (
    /^(?:(?:elle est|il est|c est|ma demande est|la demande est|la tache est) )?en attente de quoi$/.test(
      text,
    ) ||
    /^(?:pourquoi (?:elle est|il est|c est|ma demande est|la demande est) en attente|(?:tu attends|t attends|on attend) quoi|qu est ce (?:que tu attends|que t attends|qu on attend))$/.test(
      text,
    ) ||
    /^(?:tu en es ou|t en es ou|on en est ou|ou en es tu|ou en est on|tu as fini|t as fini|c est fini|tu es dessus|tu as trouve|t as trouve|ca avance|ou en est ma demande)$/.test(
      text,
    ) ||
    /^(?:what (?:are (?:you|we)|is it) waiting for|what s it waiting for|why is it (?:queued|pending|waiting)|are you (?:done|still working on it)|any updates?|how s it going|what s the status)$/.test(
      text,
    )
  );
}

export class LiveWorkStatus {
  phase: Phase = 'sending';
  private offline = false;
  private notify?: () => void;
  private waiting?: Promise<void>;

  snapshot() {
    const status =
      this.phase === 'queued' && this.offline
        ? 'Waiting for this device to reconnect. No confirmation requested.'
        : descriptions[this.phase];
    return { phase: this.phase, status };
  }

  update(phase: Phase) {
    if (this.phase === 'failed' || this.phase === phase) return;
    // A channel pulse repeats completed jobs even after their summary played.
    if (this.phase === 'silent' || (this.phase === 'available' && phase !== 'silent')) return;
    if (this.phase === 'done' && phase !== 'available' && phase !== 'silent' && phase !== 'failed')
      return;
    this.phase = phase;
    if (phase !== 'received') this.notify?.();
  }

  // Keep the conversation responsive even if the gateway takes time to route.
  async waitForStart() {
    if (this.phase !== 'sending' && this.phase !== 'received') return;
    this.waiting ??= new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.notify = undefined;
        resolve();
      };
      const timer = setTimeout(finish, 500);
      this.notify = finish;
    });
    await this.waiting;
  }

  worker(event: VoiceEvent) {
    switch (event.type) {
      case 'voice.delivery':
        this.offline = !!event.offline;
        return this.update(event.state === 'steered' ? 'running' : event.state);
      case 'chat.ack':
        return this.update('received');
      case 'chat.routed':
        this.offline = false;
        return this.update(
          event.mode === 'queued' ? 'queued' : event.mode === 'answered' ? 'done' : 'running',
        );
      case 'chat.route_choice':
        return this.update('choice');
      case 'approval.required':
        return this.update('approval');
      case 'approval.settled':
      case 'chat.status':
      case 'chat.delta':
      case 'chat.message':
        return this.update('running');
      case 'chat.error':
        return this.update('failed');
      case 'chat.done':
        return this.update(event.taskStatus?.status === 'failed' ? 'failed' : 'done');
    }
  }
}

// Repair only a bare admission of uncertainty. These words never authorize
// work. A separate, confirmed start is required before playing anything.
export function missingAcknowledgement(reply: string) {
  const text = reply
    .toLowerCase()
    .replaceAll('’', "'")
    .replace(/[.,!…]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const french = text
    .replace(/^(?:je suis )?désolée? /u, '')
    .replace(/ (?:je suis )?désolée?$/u, '');
  if (
    /^(?:je (?:ne )?(?:(?:la |le )?(?:connais|reconnais) pas(?: (?:cette personne|ce nom))?|sais pas(?: (?:qui c'est|qui est cette personne))?)|aucune idée|ça ne me dit rien)$/u.test(
      french,
    )
  )
    return 'fr';
  const english = text.replace(/^(?:i'm )?sorry /, '').replace(/ (?:i'm )?sorry$/, '');
  if (
    /^i (?:don't|do not) (?:know|recognize)(?: (?:this person|that person|that name|who that is|them|him|her))?$/.test(
      english,
    )
  )
    return 'en';
  return undefined;
}
