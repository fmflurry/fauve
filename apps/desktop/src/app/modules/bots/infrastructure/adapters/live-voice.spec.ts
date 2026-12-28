import { afterEach, expect, it, vi } from 'vitest';
import type { initSession } from '@mistralai/mistralai/extra/voice-agents/browser';
import type { LiveDelegation, LiveCommand, ChatMessage } from '@fauve/shared';
import type { CallShare, CallTask } from '../../core/ports/voice.port';
import { connectLive } from './live-voice';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function setup(channel = false, firstBrief?: Promise<void>, previousTasks?: CallTask[]) {
  const takeShare = vi.fn<() => CallShare | null>(() => null);
  const tasks = vi.fn();
  const assignments: LiveDelegation[] = [];
  const completed: { requestId: string; replyId: string | null }[] = [];
  const working = vi.fn();
  const trace = vi.fn();
  const decision = vi.fn(async () => 'conversation');
  let serial = 0;
  const selection = { explicit: false };
  const controller = new AbortController();
  const botId = crypto.randomUUID();
  const message: ChatMessage = {
    id: crypto.randomUUID(),
    botId,
    role: 'assistant',
    content: 'Code et détails du rapport',
    sourceDeviceId: null,
    screenshotId: null,
    createdAt: new Date().toISOString(),
  };
  const inputs = new Map<string, (event: unknown) => void>();
  const send = vi.fn(() => {
    call.worker({ type: 'chat.status', requestId: 'direct-' + serial, status: 'private' });
    return true;
  });
  const caption = vi.fn(),
    error = vi.fn(),
    ended = vi.fn(),
    state = vi.fn();
  const mute = vi.fn();
  const remote = { enabled: true };
  let tools: Record<string, (args: Record<string, unknown>) => unknown> = {};
  const init = async (request: Parameters<typeof initSession>[0]) => {
    tools = request.functionHandlers as typeof tools;
    await request.createSession(undefined);
    return {
      on: (event: string, handler: (value: unknown) => void) => inputs.set(event, handler),
      connect: async () => {
        inputs.get('audio_track')!({ source: 'remote', track: remote });
      },
      setInputEnabled: mute,
      close: () => request.deleteSession('session'),
    };
  };
  const post = vi.fn(async (command: LiveCommand) => {
    switch (command.action) {
      case 'open':
        return {
          id: 'session',
          participant_token: 'temporary',
          trackReplies: true,
          server_url: 'wss://rtc.example',
          created_at: message.createdAt,
          expires_at: message.createdAt,
        };
      case 'pulse':
        return {
          assignments,
          completed,
          reserved: 4,
          pending: 0,
          failed: 0,
          ready: ['first', 'second'],
        };
      case 'record':
        return { recorded: true };
      case 'review':
        return { decision: await decision() };
      case 'work':
        return channel
          ? { accepted: true, job: { segmentId: command.segmentId, state: 'running' } }
          : { accepted: true };
      case 'notice':
        if ('unsent' in command)
          return {
            text: 'Aucune recherche lancée. Peux-tu préciser ta demande ?',
            audio: btoa('correction'),
          };
        return { text: 'Je vérifie ça pour toi.', audio: btoa('notice') };
      case 'brief':
        if (command.requestId === 'first') await firstBrief;
        return { text: 'Tout est prêt.', audio: btoa(channel ? command.requestId : 'RIFF') };
      default:
        return {};
    }
  });
  const call = await connectLive(
    {
      context: typeof AudioContext === 'undefined' ? ({} as AudioContext) : new AudioContext(),
      signal: controller.signal,
      callId: crypto.randomUUID(),
      botId,
      channel: channel ? { id: 'channel', working, shareContext: true } : undefined,
      trace,
      previousTasks,
      takeShare,
      tasks,
      captureDestination: () => {
        const requestId = 'direct-' + ++serial;
        const picked = selection.explicit;
        return () => ({
          requestId,
          workerId: 'worker',
          send,
          explicit: picked && selection.explicit,
        });
      },
      caption,
      error,
      ended,
      state,
      cost: vi.fn(),
    },
    post,
    init as unknown as typeof initSession,
  );
  const phrase = (id: string, content: string, role = 'user', final = true) =>
    inputs.get('transcript')!({ id, content, role, final });
  const agent = (state: string) => inputs.get('agent_state_changed')!({ state });
  const done = () =>
    call.worker({ type: 'chat.done', requestId: 'report', assistantMessage: message });
  return {
    call,
    takeShare,
    message,
    inputs,
    assignments,
    completed,
    tasks,
    selection,
    trace,
    decision,
    controller,
    post,
    send,
    caption,
    error,
    tools,
    phrase,
    agent,
    done,
    mute,
    remote,
    working,
    botId,
  };
}

it('restores a prepared result and watches unfinished work without resubmitting it', async () => {
  vi.useFakeTimers();
  const s = await setup(false, undefined, [
    { id: 'busy', label: 'Research', workerId: 'scout', state: 'running' },
    { id: 'done', label: 'Report', workerId: 'writer', state: 'done', summary: 'Two pages.' },
  ]);
  expect(await s.tools['work_status']({})).toMatchObject({
    pending: 1,
    latestResult: 'Two pages.',
  });
  await vi.advanceTimersByTimeAsync(1500);
  expect(s.post).toHaveBeenCalledWith({
    action: 'pulse',
    watch: [{ workerId: 'scout', requestId: 'busy' }],
  });
  expect(s.send).not.toHaveBeenCalled();
  expect(s.post.mock.calls.map(([command]) => command.action)).toEqual(['open', 'pulse']);
  s.controller.abort();
});

it('only delegates confirmed words once and keeps conversation available during work', async () => {
  const { call, controller, post, send, caption, tools, phrase, agent, mute, remote } =
    await setup();
  phrase('1', 'Lis', 'user', false);
  expect(await tools['submit_work']({})).toMatchObject({ accepted: false });
  phrase('1', 'Lis mes mails');
  await tools['submit_work']({ text: 'different', workerId: 'other' });
  phrase('1', 'Lis mes mails');
  await tools['submit_work']({});
  expect(send).toHaveBeenCalledExactlyOnceWith('Lis mes mails');
  expect(post).toHaveBeenCalledWith({
    action: 'work',
    text: 'Lis mes mails',
    segmentId: '1',
    workerId: 'worker',
  });
  phrase('2', 'Et Rome ?');
  phrase('3', 'En Italie.', 'assistant');
  expect(caption.mock.calls).toEqual([
    ['user', 'Lis mes mails'],
    ['user', 'Et Rome ?'],
    ['assistant', 'En Italie.'],
  ]);
  await vi.waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'record', segmentId: '3' }),
    ),
  );
  agent('speaking');
  call.interrupt();
  expect(remote.enabled).toBe(false);
  agent('listening');
  expect(remote.enabled).toBe(true);
  await call.mute(true);
  expect(mute).toHaveBeenCalledWith(false);
  phrase('4', 'Muted');
  await tools['submit_work']({});
  controller.abort();
  phrase('5', 'Late');
  await tools['submit_work']({});
  expect(send).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenLastCalledWith({ action: 'end' });
});

it.each([
  'Dans ma liste de courses, rajoute du sirop d’érable et rajoute aussi du beurre de cacahuète.',
  'Je rajoute sirop d’érable et beurre de cacahuète dans ma liste de courses.',
])('immediately submits and reuses a final shopping request for %s', async (text) => {
  const { controller, phrase, send, post, tools, decision } = await setup();
  phrase('1', text, 'user', false);
  expect(send).not.toHaveBeenCalled();
  phrase('1', text);
  await vi.waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith(text));
  expect(await tools['submit_work']({})).toMatchObject({ accepted: true });
  expect(post.mock.calls.filter(([command]) => command.action === 'work')).toHaveLength(1);
  expect(decision).not.toHaveBeenCalled();
  controller.abort();
});

it('sends an implicit correction to the channel bearer even when the voice only promises work', async () => {
  const { controller, phrase, working, botId, post, tools, send, decision, trace } =
    await setup(true);
  decision.mockResolvedValueOnce('work');
  const text = 'Je parlais des deux fiches qui portent encore le bandeau à réécrire.';
  const answer =
    'Ah oui, tu as raison. Je vais les réécrire toutes les deux. Je m’en occupe tout de suite.';
  phrase('1', text);
  phrase('2', answer, 'assistant', false);
  expect(post).toHaveBeenCalledTimes(1);
  phrase('2', answer, 'assistant');
  phrase('2', answer, 'assistant');
  await vi.waitFor(() => expect(working).toHaveBeenCalledExactlyOnceWith(1));
  expect(await tools['submit_work']({ text: 'replacement' })).toMatchObject({ accepted: true });
  expect(post.mock.calls.map(([command]) => command)).toEqual([
    { action: 'open' },
    { action: 'review', segmentId: '1', text, reply: answer, checkedStatus: false },
    { action: 'work', workerId: botId, segmentId: '1', text },
    { action: 'record', role: 'assistant', segmentId: '2', text: answer },
  ]);
  expect(trace).toHaveBeenCalledWith(1, 'Missed request · sending to Golem');
  expect(trace).toHaveBeenCalledWith(1, 'Reused previous submission');
  expect(send).not.toHaveBeenCalled();
  controller.abort();
});

const announcement = 'D’accord, je lance une recherche sur les traînées liées au Père Noël.';

it.each([false, true])(
  'recovers a clear search once despite a clarification verdict (channel %s)',
  async (channel) => {
    const s = await setup(channel);
    s.decision.mockResolvedValueOnce('clarify');
    s.phrase('a', 'BOL');
    s.phrase('b', 'Peux-tu préciser ?', 'assistant');
    await vi.waitFor(() => expect(s.post).toHaveBeenCalledTimes(4));
    s.decision.mockResolvedValueOnce('clarify');
    const text = 'Fais une recherche sur les traînées du Père Noël.';
    s.phrase('c', text);
    s.phrase('d', announcement, 'assistant');
    await vi.waitFor(() =>
      expect(s.trace).toHaveBeenCalledWith(2, 'Missed request · sending to Golem'),
    );
    expect(await s.tools['submit_work']({})).toMatchObject({ accepted: true });
    expect(s.post.mock.calls.filter(([c]) => c.action === 'work')).toEqual([
      [{ action: 'work', segmentId: 'c', text, workerId: channel ? s.botId : 'worker' }],
    ]);
    expect(s.send).toHaveBeenCalledTimes(channel ? 0 : 1);
    expect(s.post.mock.calls.some(([c]) => c.action === 'notice')).toBe(false);
    s.controller.abort();
  },
);

it.each([
  'BOL',
  'Ne lance pas de recherche.',
  'Cherche les horaires si je confirme.',
  'Search for trains, actually cancel that.',
])('corrects a false announcement without executing ambiguous words: %s', async (text) => {
  const played = fakePlayback();
  const s = await setup();
  s.decision.mockResolvedValueOnce('clarify');
  s.phrase('a', text);
  s.phrase('b', announcement, 'assistant');
  s.agent('listening');
  await vi.advanceTimersByTimeAsync(500);
  expect(s.send).not.toHaveBeenCalled();
  expect(played).toEqual(['correction']);
  expect(s.trace).toHaveBeenCalledWith(1, 'Search not sent · repeat the request');
  expect(JSON.stringify(s.trace.mock.calls)).not.toContain('Noël');
  s.controller.abort();
});

it.each([
  ['Search for flights and then cancel my booking.', "I'm searching for flights."],
  ['Cherche le dernier train.', 'Je lance une recherche si tu confirmes.'],
  ['Fais une recherche sur Paris.', 'Tu veux que je lance une recherche ?'],
  ['Search for Paris.', 'The translation is “I’m starting a search”.'],
  ['Cherche ça.', announcement],
  ['Cherche les horaires puis envoie un mail.', announcement],
])('keeps an uncertain, compound or conditional exchange out of work: %s', async (text, reply) => {
  fakePlayback();
  const s = await setup();
  s.decision.mockResolvedValueOnce('clarify');
  s.phrase('a', text);
  s.phrase('b', reply, 'assistant');
  await vi.advanceTimersByTimeAsync(500);
  expect(s.send).not.toHaveBeenCalled();
  expect(s.post.mock.calls.some(([c]) => c.action === 'work')).toBe(false);
  s.controller.abort();
});

it('recovers an English lookup but respects an explicit refusal', async () => {
  fakePlayback();
  const s = await setup();
  s.decision.mockResolvedValueOnce('declined').mockResolvedValueOnce('clarify');
  s.phrase('a', 'Look up flights to Paris.');
  s.phrase('b', "I'm looking up flights.", 'assistant');
  await vi.advanceTimersByTimeAsync(500);
  s.phrase('c', 'Could you search for trains to Paris?');
  s.phrase('d', "I'm searching for trains.", 'assistant');
  await vi.advanceTimersByTimeAsync(500);
  expect(s.send).toHaveBeenCalledExactlyOnceWith('Could you search for trains to Paris?');
  s.controller.abort();
});

it('corrects a later search announcement without reusing the last unclear utterance', async () => {
  const played = fakePlayback();
  const s = await setup();
  s.decision.mockResolvedValueOnce('clarify');
  s.phrase('a', 'BOL');
  s.phrase('b', 'Peux-tu préciser ?', 'assistant');
  s.agent('listening');
  await vi.advanceTimersByTimeAsync(1000);
  expect(played).toEqual([]);
  s.phrase('c', announcement, 'assistant');
  s.phrase('c', announcement, 'assistant');
  await vi.advanceTimersByTimeAsync(500);
  expect(s.post).toHaveBeenCalledWith({
    action: 'notice',
    segmentId: 'c',
    language: 'fr',
    unsent: true,
  });
  expect(played).toEqual(['correction']);
  expect(s.send).not.toHaveBeenCalled();
  s.controller.abort();
});

it.each(['interrupt', 'mute', 'end'])(
  'drops an unpaired search correction on %s',
  async (action) => {
    const played = fakePlayback();
    const s = await setup();
    s.phrase('a', announcement, 'assistant');
    await vi.advanceTimersByTimeAsync(50);
    if (action === 'interrupt') s.call.interrupt();
    if (action === 'mute') {
      await s.call.mute(true);
      await s.call.mute(false);
    }
    if (action === 'end') s.controller.abort();
    await vi.advanceTimersByTimeAsync(500);
    expect(played).toEqual([]);
    s.controller.abort();
  },
);

it('drops a correction when the caller moves on and never contradicts an accepted search', async () => {
  const played = fakePlayback();
  const s = await setup();
  s.phrase('a', "I'm starting a search for flights.", 'assistant');
  await vi.advanceTimersByTimeAsync(50);
  expect(s.post).toHaveBeenCalledWith({
    action: 'notice',
    segmentId: 'a',
    language: 'en',
    unsent: true,
  });
  s.phrase('b', 'Look up flights to Paris.');
  await s.tools['submit_work']({});
  s.phrase('c', 'Okay.', 'assistant');
  s.phrase('d', "I'm starting a search for flights.", 'assistant');
  await vi.advanceTimersByTimeAsync(600);
  expect(played).toEqual([]);
  expect(s.post.mock.calls.filter(([c]) => c.action === 'notice')).toHaveLength(1);
  s.controller.abort();
});

it('keeps the confirmed request through a spoken preamble and shares one delivery with the tool', async () => {
  const { controller, agent, phrase, post, tools, send } = await setup();
  phrase('1', 'Corrige aussi la deuxième fiche.');
  agent('speaking');
  phrase('2', 'D’accord.', 'assistant');
  phrase('3', 'Je vais la corriger.', 'assistant');
  expect(post).toHaveBeenCalledTimes(1);
  expect(await tools['submit_work']({})).toMatchObject({ accepted: true });
  agent('listening');
  expect(send).toHaveBeenCalledExactlyOnceWith('Corrige aussi la deuxième fiche.');
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(4));
  expect(post.mock.calls.map(([c]) => c.action)).toEqual(['open', 'work', 'record', 'record']);
  controller.abort();
});

it('accepts the tool during a spoken preamble but never reuses a finished conversation', async () => {
  const { controller, phrase, tools, send, agent, error, caption, post } = await setup();
  phrase('1', 'Vérifie les dates.');
  agent('speaking');
  phrase('2', 'Bien sûr.', 'assistant');
  expect(await tools['submit_work']({})).toMatchObject({ accepted: true });
  phrase('3', 'Je m’en occupe.', 'assistant');
  agent('listening');
  phrase('4', 'Merci.');
  phrase('5', 'Avec plaisir.', 'assistant');
  expect(caption).toHaveBeenCalledTimes(5);
  await vi.waitFor(() =>
    expect(post.mock.calls.filter(([c]) => c.action === 'record')).toHaveLength(4),
  );
  expect(error).not.toHaveBeenCalled();
  expect(await tools['submit_work']({})).toMatchObject({ accepted: false });
  expect(send).toHaveBeenCalledExactlyOnceWith('Vérifie les dates.');
  controller.abort();
});

it('does not save an unconfirmed promise as a successful reply or retry a refusal', async () => {
  const { controller, phrase, post, tools, send, error } = await setup();
  post.mockRejectedValueOnce(new Error('unavailable'));
  phrase('1', 'Vérifie mes horaires.');
  expect(await tools['submit_work']({})).toMatchObject({ accepted: false });
  phrase('2', "Je m'en occupe.", 'assistant');
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  expect(await tools['submit_work']({})).toMatchObject({ accepted: false });
  expect(await tools['work_status']({})).toMatchObject({ phase: 'failed' });
  expect(send).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledTimes(2);
  controller.abort();
});

it('keeps a status reply conversational and never submits a muted or incomplete utterance', async () => {
  const { controller, phrase, call, post, tools, working, agent } = await setup(true);
  phrase('1', 'Vérifie mes horaires.');
  await tools['submit_work']({});
  phrase('2', 'Je m’en occupe.', 'assistant');
  phrase('3', 'Tu es dessus ?');
  expect(await tools['work_status']({})).toMatchObject({ pending: 1 });
  agent('speaking');
  phrase('4', 'Oui, je m’en occupe.', 'assistant');
  agent('listening');
  await vi.waitFor(() =>
    expect(post.mock.calls.flatMap(([c]) => (c.action === 'record' ? [c.segmentId] : []))).toEqual([
      '2',
      '3',
      '4',
    ]),
  );
  phrase('5', 'Encore', 'user', false);
  phrase('6', 'Je m’en occupe.', 'assistant');
  phrase('5', 'Encore une fiche.');
  await call.mute(true);
  phrase('7', 'Je m’en occupe.', 'assistant');
  await call.mute(false);
  expect(await tools['submit_work']({})).toMatchObject({ accepted: false });
  expect(working).toHaveBeenCalledExactlyOnceWith(1);
  expect(post.mock.calls.filter(([c]) => c.action === 'work')).toHaveLength(1);
  controller.abort();
});

it('keeps the shopping task through a misrouted progress question and its clarification', async () => {
  const s = await setup();
  const task = 'Classe les articles déjà présents dans les bonnes catégories.';
  s.send.mockImplementationOnce(() => {
    s.call.worker({ type: 'voice.delivery', state: 'queued', requestId: 'direct-1' });
    return true;
  });
  s.phrase('a', task);
  expect(await s.tools['submit_work']({})).toMatchObject({ phase: 'queued' });
  s.selection.explicit = true;
  s.decision.mockResolvedValue('work');
  s.phrase('b', 'Elle est en attente de quoi ?');
  expect(await s.tools['submit_work']({})).toMatchObject({
    accepted: false,
    phase: 'queued',
    pending: 1,
    status: expect.stringContaining('earlier work'),
  });
  s.phrase('c', 'Il reste une demande avant celle-ci.', 'assistant');
  s.call.worker({ type: 'chat.status', requestId: 'direct-1', status: 'private' });
  s.phrase('d', 'Non, j’ai dit elle est en attente de quoi ?');
  expect(await s.tools['work_status']({})).toMatchObject({ phase: 'running' });
  s.phrase('e', 'Le classement a commencé.', 'assistant');
  await vi.waitFor(() =>
    expect(s.post).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'record', segmentId: 'e' }),
    ),
  );
  expect(s.send).toHaveBeenCalledExactlyOnceWith(task);
  expect(s.decision).not.toHaveBeenCalled();
  s.selection.explicit = false;
  const correction = "En fait, c'était pas chouette. C'était, euh, chaussettes.";
  const extra = "T'en es où ? Et ajoute aussi du lait.";
  for (const text of [correction, extra]) {
    s.phrase(text, text);
    await s.tools['submit_work']({});
  }
  expect(s.send.mock.calls).toEqual([[task], [correction], [extra]]);
  s.controller.abort();
});

it('does not turn a channel progress check into another job on review', async () => {
  const s = await setup(true);
  s.phrase('a', 'Cherche mon train');
  await s.tools['submit_work']({});
  s.phrase('b', 'Any updates?');
  s.decision.mockResolvedValue('work');
  s.phrase('c', 'Still looking.', 'assistant');
  await vi.waitFor(() =>
    expect(s.post).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'record', segmentId: 'c' }),
    ),
  );
  expect(s.decision).not.toHaveBeenCalled();
  expect(s.working).toHaveBeenCalledExactlyOnceWith(1);
  s.controller.abort();
});

it('follows queued and steered requests to one spoken reply after the chat stream closed', async () => {
  const played = fakePlayback();
  const s = await setup();
  for (const [i, mode] of (['queued', 'steered'] as const).entries()) {
    s.phrase(String(i), i ? 'Et les chaussettes aussi.' : 'Classe les articles.');
    await s.tools['submit_work']({});
    const requestId = 'direct-' + (i + 1);
    s.call.worker({
      type: 'chat.routed',
      requestId,
      mode,
      title: 'private',
      by: 'owner',
      sessionId: crypto.randomUUID(),
    });
    s.completed.push({ requestId, replyId: 'same' });
  }
  s.agent('listening');
  await vi.advanceTimersByTimeAsync(3500);
  expect(s.post).toHaveBeenCalledWith({
    action: 'pulse',
    watch: [
      { requestId: 'direct-1', workerId: 'worker' },
      { requestId: 'direct-2', workerId: 'worker' },
    ],
  });
  expect(s.tools['work_status']({})).toMatchObject({
    phase: 'available',
    latestResult: 'Tout est prêt.',
    pending: 0,
  });
  expect(s.post.mock.calls.filter(([c]) => c.action === 'brief')).toHaveLength(1);
  expect(played).toEqual(['RIFF']);
  expect(s.error).not.toHaveBeenCalled();
  s.controller.abort();
});

it('explains an offline queue and stops watching a failed request without inventing a result', async () => {
  vi.useFakeTimers();
  const s = await setup();
  const requestId = 'direct-1';
  s.send.mockImplementationOnce(() => {
    s.call.worker({ type: 'voice.delivery', state: 'queued', requestId, offline: true });
    return true;
  });
  s.phrase('a', 'Classe les articles.');
  expect(await s.tools['submit_work']({})).toMatchObject({
    phase: 'queued',
    status: expect.stringContaining('reconnect'),
  });
  s.call.worker({
    type: 'chat.routed',
    mode: 'queued',
    requestId,
    title: 'private',
    by: 'owner',
    sessionId: crypto.randomUUID(),
  });
  expect(s.tools['work_status']({})).toMatchObject({
    phase: 'queued',
    status: expect.stringContaining('earlier work'),
  });
  s.completed.push({ requestId, replyId: null });
  await vi.advanceTimersByTimeAsync(4500);
  expect(s.tools['work_status']({})).toMatchObject({
    phase: 'failed',
    latestResult: null,
    failed: 1,
    pending: 0,
  });
  expect(s.post.mock.calls.filter(([c]) => c.action === 'pulse' && c.watch)).toHaveLength(1);
  expect(s.post.mock.calls.some(([c]) => c.action === 'brief')).toBe(false);
  s.controller.abort();
});

it('recovers a new lookup after checking status without repeating the previous task', async () => {
  const { controller, phrase, tools, post, send, decision, trace } = await setup();
  phrase('1', 'Cherche un atelier.');
  await tools['submit_work']({});
  phrase('2', 'Je regarde.', 'assistant');
  const text = 'Et quelles quantités faut-il commander ?';
  phrase('3', text);
  expect(await tools['work_status']({})).toMatchObject({
    currentRequest: 'No work submitted for this utterance',
  });
  decision.mockResolvedValueOnce('work');
  phrase('4', 'Je vérifie.', 'assistant');
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send).toHaveBeenLastCalledWith(text);
  expect(post).toHaveBeenCalledWith({
    action: 'review',
    text,
    segmentId: '3',
    reply: 'Je vérifie.',
    checkedStatus: true,
  });
  expect(trace).toHaveBeenCalledWith(2, 'Missed request · sending to Golem');
  expect(await tools['submit_work']({})).toMatchObject({ accepted: true });
  expect(send).toHaveBeenCalledTimes(2);
  controller.abort();
});

it('distinguishes worker milestones without logging request content or duplicated deltas', async () => {
  const { controller, phrase, tools, call, trace, message } = await setup();
  phrase('1', 'Private text');
  await tools['submit_work']({});
  trace.mockClear();
  const requestId = 'direct-1';
  for (const kind of ['intent', 'reasoning', 'tool'] as const) {
    call.worker({ type: 'chat.status', requestId, kind, status: 'private status' });
  }
  for (const delta of ['private', ' text']) call.worker({ type: 'chat.delta', requestId, delta });
  call.worker({ type: 'chat.message', requestId, message });
  expect(trace.mock.calls).toEqual([
    [1, 'Golem shared a plan'],
    [1, 'Golem thinking'],
    [1, 'Golem using a tool'],
    [1, 'Writing in chat'],
    [1, 'Message posted in chat'],
  ]);
  controller.abort();
});

it('queues one distinct spoken brief, waits for silence and stops it when interrupted', async () => {
  vi.useFakeTimers();
  const play = vi.fn(),
    stop = vi.fn();
  vi.stubGlobal(
    'AudioContext',
    class {
      resume = async () => {};
      close = async () => {};
      decodeAudioData = async () => ({});
      createBufferSource = () => ({ start: play, stop, connect: vi.fn(), disconnect: vi.fn() });
    },
  );
  const { controller, agent, phrase, call, post, tools, trace, message } = await setup();
  phrase('1', 'Cherche un atelier.');
  await tools['submit_work']({});
  agent('speaking');
  const event = { type: 'chat.done', requestId: 'direct-1', assistantMessage: message } as const;
  call.worker(event);
  call.worker(event);
  await vi.advanceTimersByTimeAsync(1500);
  expect(play).not.toHaveBeenCalled();
  expect(post.mock.calls.filter(([command]) => command.action === 'brief')).toHaveLength(1);
  expect(await tools['work_status']({})).toMatchObject({ results: ['Tout est prêt.'] });
  agent('listening');
  await vi.advanceTimersByTimeAsync(500);
  expect(play).toHaveBeenCalledTimes(1);
  phrase('4', 'Attends', 'user', false);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(trace.mock.calls.slice(-6)).toEqual([
    [1, 'Reply received in chat'],
    [1, 'Preparing spoken summary'],
    [1, 'Spoken summary ready · waiting for silence'],
    [1, 'Received work_status'],
    [1, 'Playing spoken summary'],
    [1, 'Spoken summary interrupted · see chat'],
  ]);
  controller.abort();
  await vi.advanceTimersByTimeAsync(10000);
  expect(play).toHaveBeenCalledTimes(1);
});

it('leaves a failed summary in chat without reading any worker fragments', async () => {
  const { post, error, trace, phrase, controller, tools, call, message } = await setup();
  phrase('1', 'Cherche un atelier.');
  await tools['submit_work']({});
  const speak = vi.fn();
  vi.stubGlobal('speechSynthesis', { speak });
  post.mockRejectedValueOnce(new Error('unavailable'));
  call.worker({ type: 'chat.delta', requestId: 'direct-1', delta: 'STATUS: browser task' });
  call.worker({ type: 'chat.done', requestId: 'direct-1', assistantMessage: message });
  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith('The result is in chat. Spoken update unavailable.'),
  );
  expect(trace).toHaveBeenLastCalledWith(1, 'Spoken summary unavailable · see chat');
  expect(speak).not.toHaveBeenCalled();
  expect(await tools['work_status']({})).toMatchObject({ results: [] });
  controller.abort();
});

it('does not send an in-flight handoff after a mute cycle or a hang-up', async () => {
  const { post, controller, phrase, tools, call, send } = await setup();
  for (const id of ['one', 'two']) {
    let ack!: () => void;
    post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          ack = () => resolve({ accepted: true });
        }),
    );
    phrase(id, 'Vérifie mes horaires.');
    const delivery = tools['submit_work']({});
    await vi.waitFor(() => expect(ack).toBeDefined());
    if (id === 'one') {
      await call.mute(true);
      await call.mute(false);
    } else controller.abort();
    ack();
    await delivery;
    expect(send).not.toHaveBeenCalled();
  }
});

it('keeps the channel bearer, continues talking and plays each channel report in order', async () => {
  vi.useFakeTimers();
  const played: string[] = [];
  let finish: () => void = () => {};
  vi.stubGlobal(
    'AudioContext',
    class {
      resume = async () => {};
      decodeAudioData = async (bytes: ArrayBuffer) => new TextDecoder().decode(bytes);
      createBufferSource() {
        return {
          buffer: '',
          connect: vi.fn(),
          disconnect: vi.fn(),
          stop: vi.fn(),
          onended: () => {},
          start() {
            played.push(this.buffer);
            finish = this.onended;
          },
        };
      }
    },
  );
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { controller, working, botId, phrase, agent, tools, post, caption, send, done } =
    await setup(true, first);
  for (const id of ['one', 'two']) {
    phrase(id, 'Vérifie le billet ' + id);
    expect(await tools['submit_work']({})).toMatchObject({ accepted: true });
    expect(post).toHaveBeenCalledWith({
      action: 'work',
      workerId: botId,
      segmentId: id,
      text: 'Vérifie le billet ' + id,
    });
  }
  expect(working).toHaveBeenLastCalledWith(2);
  phrase('three', 'Salut');
  phrase('four', 'Bonjour', 'assistant');
  agent('speaking');
  done();
  await vi.advanceTimersByTimeAsync(1500);
  expect(post.mock.calls.flatMap(([c]) => (c.action === 'brief' ? [c.requestId] : []))).toEqual([
    'first',
  ]);
  release();
  await vi.advanceTimersByTimeAsync(11000);
  expect(working).toHaveBeenLastCalledWith(0);
  expect(send).not.toHaveBeenCalled();
  expect(caption.mock.calls).toEqual([
    ['user', 'Vérifie le billet one'],
    ['user', 'Vérifie le billet two'],
    ['user', 'Salut'],
    ['assistant', 'Bonjour'],
  ]);
  expect(post.mock.calls.flatMap(([c]) => (c.action === 'record' ? [c.text] : []))).toEqual([
    'Salut',
    'Bonjour',
  ]);
  expect(post.mock.calls.flatMap(([c]) => (c.action === 'brief' ? [c.requestId] : []))).toEqual([
    'first',
    'second',
  ]);
  expect(played).toEqual([]);
  agent('listening');
  await vi.advanceTimersByTimeAsync(1000);
  expect(played).toEqual(['first']);
  finish();
  await vi.advanceTimersByTimeAsync(500);
  expect(played).toEqual(['first', 'second']);
  controller.abort();
});

it('reviews the whole reply without a trigger phrase and correlates the actual session', async () => {
  const { agent, phrase, trace, post, decision, send, controller, call } = await setup();
  decision.mockResolvedValueOnce('work');
  const text = 'Ajoute aussi la deuxième fiche au rapport.';
  phrase('a', text);
  agent('speaking');
  phrase('b', 'Entendu.', 'assistant');
  phrase('c', 'Les deux figureront dans le rapport.', 'assistant');
  expect(decision).not.toHaveBeenCalled();
  agent('listening');
  await vi.waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith(text));
  expect(post).toHaveBeenCalledWith({
    action: 'review',
    segmentId: 'a',
    text,
    reply: 'Entendu. Les deux figureront dans le rapport.',
    checkedStatus: false,
  });
  expect(trace).toHaveBeenCalledWith(1, 'No tool called · checking reply');
  expect(trace).not.toHaveBeenCalledWith(1, expect.stringContaining('Session'));
  phrase('d', 'Merci');
  const routed = {
    type: 'chat.routed',
    requestId: 'direct-1',
    mode: 'new',
    title: 'private',
    by: 'owner',
    sessionId: 'd2a03226-1720-45b3-a638-f7088d362c52',
  } as const;
  call.worker(routed);
  expect(trace).toHaveBeenLastCalledWith(1, 'Session started · d2a03226');
  expect(JSON.stringify(trace.mock.calls)).not.toMatch(/private|rapport/);
  controller.abort();
});

it('shares a pending check with a late real tool and never retries a refused handoff', async () => {
  const { phrase, tools, decision, send, controller, post, trace } = await setup();
  let resolve!: (decision: string) => void;
  decision.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
  phrase('a', 'Prépare le rapport.');
  phrase('b', 'Entendu.', 'assistant');
  await vi.waitFor(() => expect(resolve).toBeDefined());
  send.mockReturnValueOnce(false);
  expect(await tools['submit_work']({})).toMatchObject({ accepted: false });
  resolve('work');
  phrase('c', 'Bonjour.');
  phrase('d', 'Bonjour.', 'assistant');
  await vi.waitFor(() => expect(decision).toHaveBeenCalledTimes(2));
  expect(post.mock.calls.filter(([c]) => c.action === 'work')).toHaveLength(1);
  expect(trace).toHaveBeenCalledWith(1, 'Received submit_work');
  expect(trace).toHaveBeenCalledWith(1, 'Submission failed');
  expect(trace).not.toHaveBeenCalledWith(1, 'Missed request · sending to Golem');
  controller.abort();
});

it('preserves the first transcript and destination across a second utterance during review', async () => {
  const { phrase, decision, send, controller, caption, trace, call } = await setup();
  let resolve!: (decision: string) => void;
  decision.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
  phrase('a', 'Vérifie le devis.');
  phrase('b', 'Entendu.', 'assistant');
  await vi.waitFor(() => expect(resolve).toBeDefined());
  phrase('c', 'Et toi ça va ?');
  phrase('d', 'Oui.', 'assistant');
  resolve('work');
  expect(caption).toHaveBeenCalledTimes(4);
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledExactlyOnceWith('Vérifie le devis.');
  call.worker({ type: 'voice.delivery', state: 'queued', requestId: 'direct-1' });
  expect(trace).toHaveBeenLastCalledWith(1, 'Queued on this device');
  controller.abort();
});

it.each(['clarify', 'conversation', 'answered', 'status', 'declined', 'malformed'])(
  'does not execute a quoted promise when review returns %s',
  async (decision) => {
    const s = await setup();
    s.decision.mockResolvedValueOnce(decision);
    s.phrase('a', 'Comment traduire cette expression ?');
    s.phrase('b', 'Je m’en occupe.', 'assistant');
    await vi.waitFor(() =>
      expect(s.post.mock.calls.filter(([c]) => c.action === 'record')).toHaveLength(2),
    );
    expect(s.send).not.toHaveBeenCalled();
    expect(s.post.mock.calls.map(([c]) => c.action)).toEqual([
      'open',
      'review',
      'record',
      'record',
    ]);
    expect(s.error).toHaveBeenCalledTimes(decision === 'malformed' ? 1 : 0);
    s.controller.abort();
  },
);

it.each(['mute', 'end'])('ignores a positive review after %s', async (action) => {
  const s = await setup(true);
  let resolve!: (decision: string) => void;
  s.decision.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
  s.phrase('a', 'Modifie la fiche.');
  s.phrase('b', 'Entendu.', 'assistant');
  await vi.waitFor(() => expect(resolve).toBeDefined());
  if (action === 'mute') {
    await s.call.mute(true);
    await s.call.mute(false);
  } else s.controller.abort();
  resolve('work');
  await new Promise((done) => setTimeout(done, 0));
  expect(s.post.mock.calls.some(([c]) => c.action === 'work')).toBe(false);
  s.controller.abort();
});

it('logs provider errors separately from delivery, without retaining tool data', async () => {
  const s = await setup();
  const event = { id: 'rpc', name: 'submit_work', arguments: 'private text', result: 'secret' };
  s.phrase('a', 'Cherche mon train.');
  s.inputs.get('tool_call_started')!(event);
  s.inputs.get('tool_call_ended')!({ ...event, status: 'error' });
  s.decision.mockResolvedValueOnce('work');
  s.phrase('b', 'Entendu.', 'assistant');
  await vi.waitFor(() => expect(s.send).toHaveBeenCalledOnce());
  expect(s.trace).toHaveBeenCalledWith(1, 'Voxtral requested submit_work');
  expect(s.trace).toHaveBeenCalledWith(1, 'submit_work · error');
  expect(s.trace).toHaveBeenCalledWith(1, 'No submission · checking reply');
  expect(JSON.stringify(s.trace.mock.calls)).not.toMatch(/secret|private text/);
  s.controller.abort();
});

it('does not recover a cancelled tool', async () => {
  const s = await setup();
  s.phrase('a', 'Corrige le rapport.');
  s.inputs.get('tool_call_started')!({ id: 'rpc', name: 'submit_work' });
  s.inputs.get('tool_call_ended')!({ id: 'rpc', name: 'submit_work', status: 'cancelled' });
  s.phrase('b', 'Entendu.', 'assistant');
  await vi.waitFor(() =>
    expect(s.post.mock.calls.filter(([c]) => c.action === 'record')).toHaveLength(2),
  );
  expect(s.decision).not.toHaveBeenCalled();
  expect(s.send).not.toHaveBeenCalled();
  s.controller.abort();
});

it('applies late tool cancellation to the original turn while a new turn is active', async () => {
  const s = await setup();
  let resolve!: (decision: string) => void;
  s.decision.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
  s.phrase('a', 'Modifie la fiche.');
  s.inputs.get('tool_call_started')!({ id: 'rpc', name: 'submit_work' });
  s.phrase('b', 'Entendu.', 'assistant');
  await vi.waitFor(() => expect(resolve).toBeDefined());
  s.phrase('c', 'Vérifie le devis.');
  s.inputs.get('tool_call_ended')!({ id: 'rpc', name: 'submit_work', status: 'cancelled' });
  resolve('work');
  expect(await s.tools['submit_work']({})).toMatchObject({ accepted: true });
  expect(s.send).toHaveBeenCalledExactlyOnceWith('Vérifie le devis.');
  expect(s.trace).toHaveBeenCalledWith(1, 'Review cancelled');
  s.controller.abort();
});

it('uses a one-shot destination once across turns waiting for an earlier review', async () => {
  const s = await setup();
  let resolve!: (decision: string) => void;
  s.decision.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
  s.phrase('a', 'Bonjour.');
  s.phrase('b', 'Salut.', 'assistant');
  await vi.waitFor(() => expect(resolve).toBeDefined());
  s.selection.explicit = true;
  s.send.mockImplementationOnce(() => {
    s.selection.explicit = false;
    return true;
  });
  s.phrase('c', 'Vérifie le devis.');
  s.phrase('d', 'Entendu.', 'assistant');
  s.phrase('e', 'Merci.');
  s.phrase('f', 'Avec plaisir.', 'assistant');
  resolve('conversation');
  await vi.waitFor(() =>
    expect(s.post.mock.calls.some(([c]) => c.action === 'record' && c.segmentId === 'f')).toBe(
      true,
    ),
  );
  expect(s.send).toHaveBeenCalledExactlyOnceWith('Vérifie le devis.');
  expect(s.decision).toHaveBeenCalledTimes(2);
  s.controller.abort();
});

it('waits briefly for the matching worker before telling Mistral a lookup started', async () => {
  vi.useFakeTimers();
  const s = await setup();
  s.send.mockReturnValueOnce(true);
  s.phrase('a', 'Qui est Camille Exemple ?');
  const reply = s.tools['submit_work']({});
  await vi.advanceTimersByTimeAsync(50);
  s.call.worker({ type: 'chat.status', requestId: 'unrelated', status: 'private' });
  expect(s.tools['work_status']({})).toMatchObject({ phase: 'sending' });
  s.call.worker({ type: 'chat.status', requestId: 'direct-1', status: 'private' });
  expect(await reply).toMatchObject({ accepted: true, phase: 'running' });
  s.agent('speaking');
  expect(s.remote.enabled).toBe(true);
  s.phrase('b', 'Je ne sais pas qui c’est, je lance une recherche.', 'assistant');
  s.agent('listening');
  await vi.advanceTimersByTimeAsync(600);
  expect(s.post.mock.calls.map(([c]) => c.action)).toEqual(['open', 'work', 'record']);
  expect(s.send).toHaveBeenCalledOnce();
  s.controller.abort();
});

it('keeps sending, queue, start and failure distinct across overlapping requests', async () => {
  vi.useFakeTimers();
  const s = await setup();
  s.send.mockReturnValueOnce(true);
  s.phrase('a', 'Vérifie mes horaires.');
  const reply = s.tools['submit_work']({});
  await vi.advanceTimersByTimeAsync(510);
  expect(await reply).toMatchObject({ accepted: true, phase: 'sending' });
  s.call.worker({ type: 'voice.delivery', requestId: 'direct-1', state: 'queued' });
  expect(await s.tools['submit_work']({})).toMatchObject({ phase: 'queued' });
  s.phrase('b', 'Vérifie le prix aussi.');
  expect(await s.tools['submit_work']({})).toMatchObject({ phase: 'running' });
  s.call.worker({ type: 'chat.error', requestId: 'direct-1', message: 'private' });
  expect(s.tools['work_status']({})).toMatchObject({ phase: 'running' });
  s.call.worker({ type: 'chat.error', requestId: 'direct-2', message: 'private' });
  expect(s.tools['work_status']({})).toMatchObject({ phase: 'failed' });
  expect(JSON.stringify(s.tools['work_status']({}))).not.toContain('private');
  expect(s.send).toHaveBeenCalledTimes(2);
  s.controller.abort();
});

it('replaces the live request with its assignments and reads a completed report once', async () => {
  const played = fakePlayback();
  const s = await setup();
  s.phrase('a', 'Check the trains and the menu.');
  await s.tools['submit_work']({});
  s.agent('listening');
  s.assignments.push(
    {
      id: 'rail',
      requestId: 'direct-1',
      workerId: 'one',
      label: 'Private train task',
      state: 'running',
    },
    {
      id: 'food',
      requestId: 'direct-1',
      workerId: 'two',
      label: 'Private menu task',
      state: 'queued',
    },
  );
  await vi.advanceTimersByTimeAsync(1600);
  expect(s.tasks.mock.lastCall?.[0]).toHaveLength(2);
  expect(s.tools['work_status']({})).toMatchObject({ pending: 2 });
  expect(JSON.stringify(s.tools['work_status']({}))).not.toContain('Private');
  s.assignments[0]!.state = 'done';
  s.assignments[0]!.ready = true;
  await vi.advanceTimersByTimeAsync(3200);
  expect(s.post.mock.calls.filter(([cmd]) => cmd.action === 'brief')).toHaveLength(1);
  expect(played).toEqual(['RIFF']);
  expect(s.tools['work_status']({})).toMatchObject({ pending: 1, latestResult: 'Tout est prêt.' });
  s.phrase('b', 'Check the forecast.');
  await s.tools['submit_work']({});
  expect(s.tasks.mock.lastCall?.[0].at(-1)).toMatchObject({ id: 'direct-2' });
  s.controller.abort();
});

function fakePlayback() {
  vi.useFakeTimers();
  const played: string[] = [];
  vi.stubGlobal(
    'AudioContext',
    class {
      resume = async () => {};
      decodeAudioData = async (bytes: ArrayBuffer) => new TextDecoder().decode(bytes);
      createBufferSource() {
        return {
          buffer: '',
          connect: vi.fn(),
          disconnect: vi.fn(),
          stop: vi.fn(),
          start() {
            played.push(this.buffer);
          },
        };
      }
    },
  );
  return played;
}

it.each(['tool', 'review', 'explicit', 'channel'])(
  'repairs a bare unknown answer once after a confirmed start via %s',
  async (path) => {
    const played = fakePlayback();
    const s = await setup(path === 'channel');
    s.selection.explicit = path === 'explicit';
    s.decision.mockResolvedValueOnce('work');
    s.phrase('a', 'Qui est Camille Exemple ?');
    if (path === 'tool' || path === 'channel') await s.tools['submit_work']({});
    s.agent('speaking');
    s.phrase('b', 'Je ne connais pas cette personne, désolé.', 'assistant');
    await vi.advanceTimersByTimeAsync(500);
    expect(played).toEqual([]);
    s.agent('listening');
    await vi.advanceTimersByTimeAsync(490);
    expect(played).toEqual(['notice']);
    expect(s.post).toHaveBeenCalledWith({ action: 'notice', segmentId: 'a', language: 'fr' });
    expect(s.post.mock.calls.filter(([c]) => c.action === 'work')).toHaveLength(1);
    expect(s.send).toHaveBeenCalledTimes(path === 'channel' ? 0 : 1);
    s.controller.abort();
  },
);

it.each(['queued', 'failed', 'done', 'next turn', 'mute', 'hang up'])(
  'skips a stale lookup acknowledgement on %s',
  async (change) => {
    const played = fakePlayback();
    const s = await setup();
    s.phrase('a', 'Qui est Camille Exemple ?');
    if (change === 'queued')
      s.send.mockImplementationOnce(() => {
        s.call.worker({ type: 'voice.delivery', requestId: 'direct-1', state: 'queued' });
        return true;
      });
    await s.tools['submit_work']({});
    s.phrase('b', 'Je ne sais pas qui c’est.', 'assistant');
    s.agent('listening');
    await vi.advanceTimersByTimeAsync(50);
    if (change === 'queued')
      expect(s.post.mock.calls.some(([c]) => c.action === 'notice')).toBe(false);
    if (change === 'failed')
      s.call.worker({ type: 'chat.error', requestId: 'direct-1', message: 'failed' });
    if (change === 'done')
      s.call.worker({ type: 'chat.done', requestId: 'direct-1', assistantMessage: s.message });
    if (change === 'next turn') s.phrase('c', 'Merci.');
    if (change === 'mute') await s.call.mute(true);
    if (change === 'hang up') s.controller.abort();
    await vi.advanceTimersByTimeAsync(600);
    expect(played).toEqual(change === 'done' ? ['RIFF'] : []);
    s.controller.abort();
  },
);

it('keeps an earlier answer separate while the next lookup is running', async () => {
  fakePlayback();
  const s = await setup();
  s.phrase('a', 'Qui est Camille Exemple ?');
  await s.tools['submit_work']({});
  s.phrase('b', 'Et André Exemple ?');
  await s.tools['submit_work']({});
  s.call.worker({ type: 'chat.done', requestId: 'direct-1', assistantMessage: s.message });
  await vi.advanceTimersByTimeAsync(10);
  expect(s.tools['work_status']({})).toMatchObject({
    phase: 'running',
    latestResult: null,
    results: ['Tout est prêt.'],
  });
  s.call.worker({
    type: 'chat.done',
    requestId: 'direct-2',
    assistantMessage: { ...s.message, id: crypto.randomUUID() },
  });
  await vi.advanceTimersByTimeAsync(10);
  expect(s.tools['work_status']({})).toMatchObject({
    phase: 'available',
    latestResult: 'Tout est prêt.',
  });
  s.controller.abort();
});

it('waits for queued work to actually start and honours an interruption before playing a notice', async () => {
  const played = fakePlayback();
  const s = await setup();
  s.send.mockImplementationOnce(() => {
    s.call.worker({ type: 'voice.delivery', requestId: 'direct-1', state: 'queued' });
    return true;
  });
  s.phrase('a', 'Qui est Camille Exemple ?');
  expect(await s.tools['submit_work']({})).toMatchObject({ phase: 'queued' });
  s.phrase('b', 'Désolée, je ne connais pas cette personne.', 'assistant');
  s.agent('listening');
  await vi.advanceTimersByTimeAsync(500);
  expect(played).toEqual([]);
  s.call.worker({ type: 'chat.status', requestId: 'direct-1', status: 'private' });
  await vi.advanceTimersByTimeAsync(500);
  expect(played).toEqual(['notice']);
  s.phrase('c', 'Who is André Example?');
  await s.tools['submit_work']({});
  s.agent('speaking');
  s.call.interrupt();
  s.phrase('d', "I don't know.", 'assistant');
  s.agent('listening');
  await vi.advanceTimersByTimeAsync(500);
  expect(played).toEqual(['notice']);
  expect(s.post.mock.calls.filter(([c]) => c.action === 'notice')).toHaveLength(1);
  s.controller.abort();
});

it.each([false, true])(
  'pairs a share with just one final request even if the voice tool also submits (channel %s)',
  async (channel) => {
    const s = await setup(channel);
    const attachments = [{ name: 'plan.txt', mimeType: 'text/plain', dataBase64: 'YQ==' }];
    const text = 'https://example.test/plan';
    s.takeShare.mockReturnValueOnce({ text, attachments, workerId: 'worker', label: text });
    s.phrase('a', 'Compare', 'user', false);
    expect(s.takeShare).not.toHaveBeenCalled();
    s.phrase('a', 'Compare les deux.');
    await vi.waitFor(() =>
      expect(s.post.mock.calls.filter(([cmd]) => cmd.action === 'work')).toHaveLength(1),
    );
    await s.tools['submit_work']({});
    s.phrase('a', 'Compare les deux.');
    expect(s.takeShare).toHaveBeenCalledTimes(1);
    const work = s.post.mock.calls.filter(([cmd]) => cmd.action === 'work');
    const content = 'Compare les deux.\n\n[Shared with this request]\n' + text;
    expect(work).toEqual([
      [expect.objectContaining({ text: content }), ...(channel ? [attachments] : [])],
    ]);
    if (channel) expect(s.send).not.toHaveBeenCalled();
    else expect(s.send).toHaveBeenCalledExactlyOnceWith(content, attachments);
    s.phrase('b', 'Une autre question.');
    await s.tools['submit_work']({});
    expect(s.post).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'work', text: 'Une autre question.' }),
    );
    s.controller.abort();
  },
);
