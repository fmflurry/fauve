import { translate } from '@/core/i18n';
import { playAloud } from './voice-meter';
import { initSession } from '@mistralai/mistralai/extra/voice-agents/browser';
import {
  liveBriefSchema,
  liveCompletionsSchema,
  liveDelegationsSchema,
  type LiveDelegation,
  liveChannelPulseSchema,
  liveChannelJobSchema,
  liveReviewSchema,
  liveMinuteCents,
  liveSessionSchema,
  shoppingIntent,
  type LiveCommand,
  type OwnerFile,
  messageMaxLength,
  type LiveChannelJob,
} from '@fauve/shared';
import { GatewayRequestError } from '../../core/models/gateway-request-error';
import type {
  VoiceEvent,
  CallTask,
  LiveCall,
  LiveDestination,
  LiveOptions,
} from '../../core/ports/voice.port';
import {
  LiveWorkStatus,
  missingAcknowledgement,
  progressQuestion,
} from '../../core/rules/live-work-status';
import { callRequest } from '../../core/rules/voice-call';
import { explicitSearch, searchAnnouncement } from '../../core/rules/live-search';
import { LiveWorkLog } from '../../core/rules/live-work-log';

type Post = (command: LiveCommand, attachments?: readonly OwnerFile[]) => Promise<unknown>;
type Segment = { id: string; role: 'user' | 'assistant'; content: string; final: boolean };
type Turn = {
  segmentId: string;
  text: string;
  target?: LiveDestination;
  attachments?: readonly OwnerFile[];
  number: number;
  epoch: number;
  before: Promise<void>;
  checkedStatus: boolean;
  progressOnly: boolean;
  toolAnnounced?: boolean;
  cancelled?: boolean;
  replies: Segment[];
  work?: LiveWorkStatus;
  notice?: 'fr' | 'en';
  interrupted?: boolean;
  delivery?: Promise<{ accepted: boolean }>;
  finished?: boolean;
};
const ended = 'Voice connection lost.';

function taskState(event: VoiceEvent, phase: LiveWorkStatus['phase']): CallTask['state'] {
  if (
    (event.type === 'voice.delivery' && event.state === 'steered') ||
    (event.type === 'chat.routed' && event.mode === 'steered')
  )
    return 'steered';
  if (phase === 'received') return 'sending';
  if (phase === 'available' || phase === 'silent') return 'done';
  return phase;
}

export async function connectLive(
  options: LiveOptions,
  post: Post,
  init = initSession,
): Promise<LiveCall> {
  const { signal, context } = options;
  signal.throwIfAborted();
  let active: Turn | undefined;
  let muted = false;
  let hearing = false;
  let thinking = false;
  let speaking = false;
  let remote: MediaStreamTrack | undefined;
  let clip: { source: AudioBufferSourceNode; requestId?: string } | undefined;
  let notice: { valid: () => boolean; buffer: AudioBuffer; text: string; turn?: Turn } | undefined;
  const pending: { buffer: AudioBuffer; requestId: string; text: string }[] = [];
  let delay: ReturnType<typeof setTimeout> | undefined;
  let results: { work?: LiveWorkStatus; text: string }[] = [];
  let lastWork: LiveWorkStatus | undefined;
  const work = new Map<string, LiveWorkStatus>();
  const requests = new Map<string, CallTask>();
  let assignments: LiveDelegation[] = [];
  let checkTasks = false;
  let visibleTasks: CallTask[] = [];
  function showTasks() {
    if (!alive() || options.channel) return;
    const groups = new Map<string, LiveDelegation[]>();
    for (const task of assignments) {
      const group = groups.get(task.requestId) ?? [];
      group.push(task);
      groups.set(task.requestId, group);
    }
    visibleTasks = [
      ...assignments.filter((task) => !requests.has(task.requestId)),
      ...[...requests.values()].flatMap<CallTask>((task) => groups.get(task.id) ?? [task]),
    ];
    options.requests?.([...requests.values()]);
    options.tasks?.(visibleTasks);
  }
  let jobs = 0;
  let failures = 0;
  let submitted = 0;
  let writing = Promise.resolve();
  let briefing = Promise.resolve();
  let closed = false;
  const log = new LiveWorkLog(options.trace);
  let latest: Turn | undefined;
  let count = 0;
  let muteEpoch = 0;
  let correctionEpoch = 0;
  const seen = new Set<string>();
  const reported = new Map<string, LiveWorkStatus | undefined>();
  let trackReplies = false;
  const watching = new Map<string, string>();
  const alive = () => !closed && !signal.aborted;
  function state() {
    if (!alive()) return;
    options.state(hearing, thinking, speaking || !!clip);
    clearTimeout(delay);
    if (!hearing && !thinking && !speaking && !clip && (pending.length || notice))
      delay = setTimeout(play, 450);
  }
  function stop() {
    if (clip) {
      if (alive() && clip.requestId) log.brief(clip.requestId, 'interrupted');
      clip.source.onended = null;
      clip.source.stop();
      clip.source.disconnect();
      clip = undefined;
    }
    state();
  }
  function play() {
    if (!alive() || hearing || thinking || speaking || clip) return;
    const result = pending.shift();
    const update = notice;
    notice = undefined;
    if (!result && !update?.valid()) return;
    const requestId = result?.requestId;
    const buffer = result?.buffer ?? update!.buffer;
    try {
      const source = context.createBufferSource();
      source.buffer = buffer;
      playAloud(source, context);
      source.onended = () => {
        source.disconnect();
        if (clip?.source !== source) return;
        clip = undefined;
        if (alive() && requestId) log.brief(requestId, 'played');
        state();
      };
      clip = { source, requestId };
      source.start();
      options.caption('assistant', result?.text ?? update!.text);
      if (requestId) log.brief(requestId, 'playing');
      else if (update?.turn) options.trace(update.turn.number, 'Announced work in progress');
    } catch {
      clip?.source.disconnect();
      clip = undefined;
      if (requestId) briefFailed(requestId);
    }
    state();
  }
  function briefFailed(requestId: string) {
    if (!alive()) return;
    work.get(requestId)?.update('silent');
    log.brief(requestId, 'failed');
    options.error('The result is in chat. Spoken update unavailable.');
  }
  async function remember(role: Segment['role'], segmentId: string, text: string) {
    if (!alive()) return;
    try {
      await post({ action: 'record', role, segmentId, text });
    } catch {
      if (alive()) options.error('Could not update the call context.');
    }
  }
  const eligible = (turn: Turn) => alive() && !muted && !turn.cancelled && turn.epoch === muteEpoch;
  function canAnnounce(turn: Turn) {
    return eligible(turn) && latest === turn && !turn.interrupted && turn.work?.phase === 'running';
  }
  async function queueNotice(
    command: Extract<LiveCommand, { action: 'notice' }>,
    valid: () => boolean,
    turn?: Turn,
  ) {
    try {
      const { audio, text } = liveBriefSchema.parse(await post(command));
      if (!valid()) return;
      const buffer = await decode(audio);
      if (!valid()) return;
      notice = { turn, buffer, text, valid };
      state();
    } catch {
      if (!valid()) return;
      if (turn) options.trace(turn.number, 'Spoken acknowledgement unavailable');
      else options.error('No search was sent. Please repeat your request.');
    }
  }
  function announce(turn: Turn) {
    if (!turn.notice || !canAnnounce(turn)) return;
    const language = turn.notice;
    turn.notice = undefined;
    return queueNotice(
      { action: 'notice', segmentId: turn.segmentId, language },
      () => canAnnounce(turn),
      turn,
    );
  }
  function correctSearch(part: Segment, turn: Turn | undefined, epoch: number) {
    const language = searchAnnouncement(part.content);
    const valid = () =>
      alive() &&
      !muted &&
      !hearing &&
      epoch === correctionEpoch &&
      latest === turn &&
      !turn?.delivery &&
      !turn?.interrupted &&
      !turn?.cancelled &&
      !turn?.progressOnly;
    if (!language || !valid()) return;
    options.trace(turn?.number ?? 0, 'Search not sent · repeat the request');
    void queueNotice({ action: 'notice', segmentId: part.id, language, unsent: true }, valid);
  }
  function submit(turn: Turn) {
    return (turn.delivery ??= turn.before.then(() => deliver(turn)));
  }
  async function review(turn: Turn) {
    const trace = (message: string) => options.trace(turn.number, message);
    trace(
      turn.checkedStatus || turn.toolAnnounced
        ? 'No submission · checking reply'
        : 'No tool called · checking reply',
    );
    const reply = turn.replies.map((part) => part.content.trim()).join(' ');
    try {
      const { decision: verdict } = liveReviewSchema.parse(
        await post({
          action: 'review',
          segmentId: turn.segmentId,
          text: turn.text,
          reply,
          checkedStatus: turn.checkedStatus,
        }),
      );
      if (turn.delivery) return;
      if (!eligible(turn)) {
        if (alive()) trace('Review cancelled');
        return;
      }
      const decision =
        verdict === 'clarify' && explicitSearch(turn.text) && searchAnnouncement(reply)
          ? 'work'
          : verdict;
      trace(
        {
          work: 'Missed request · sending to Golem',
          status: 'Progress update · no new work',
          conversation: 'Conversation · no work needed',
          answered: 'Already answered · no work needed',
          clarify: turn.checkedStatus
            ? 'No new work sent · say what to look up'
            : 'Needs clarification · no work sent',
          declined: 'Declined or cancelled · no work sent',
        }[decision],
      );
      if (decision === 'work') submit(turn);
      return decision;
    } catch (error) {
      if (turn.delivery || !eligible(turn)) return;
      const budget = error instanceof GatewayRequestError && error.code === 'review_budget';
      trace(budget ? 'Review budget reached · no work sent' : 'Review unavailable · no work sent');
      options.error(
        budget
          ? 'Call budget reached. Reply check skipped.'
          : 'Could not check the reply. No automatic request sent.',
      );
      return;
    }
  }
  function finishUser() {
    const turn = active;
    if (!turn) return;
    active = undefined;
    const epoch = correctionEpoch;
    writing = turn.before.then(async () => {
      const decision =
        !turn.delivery && !turn.progressOnly && turn.replies.length && eligible(turn)
          ? await review(turn)
          : undefined;
      turn.finished = true;
      if (turn.delivery) {
        if (!(await turn.delivery).accepted) return;
        turn.notice = missingAcknowledgement(turn.replies.map((part) => part.content).join(' '));
        void announce(turn);
      } else {
        await remember('user', turn.segmentId, turn.text);
      }
      for (const part of turn.replies) await remember('assistant', part.id, part.content.trim());
      const promise =
        decision === 'clarify' && turn.replies.find((part) => searchAnnouncement(part.content));
      if (promise) correctSearch(promise, turn, epoch);
    });
  }
  function status() {
    if (latest) latest.checkedStatus = true;
    return alive()
      ? {
          ...(lastWork?.snapshot() ?? { status: 'No work submitted' }),
          results: results.map((item) => item.text),
          latestResult: lastWork
            ? ([...results].reverse().find((item) => item.work === lastWork)?.text ?? null)
            : null,
          pending: options.channel
            ? jobs
            : visibleTasks.filter((task) =>
                ['running', 'sending', 'approval', 'queued'].includes(task.state),
              ).length,
          failed: options.channel
            ? failures
            : visibleTasks.filter((task) => task.state === 'failed').length,
          currentRequest: latest?.progressOnly
            ? 'Explain the existing task. No new work requested.'
            : latest && !latest.delivery
              ? 'No work submitted for this utterance'
              : undefined,
        }
      : { status: 'Ended' };
  }
  async function tool() {
    const turn = latest;
    if (alive()) options.trace(turn?.number ?? 0, 'Received submit_work');
    if (
      !turn ||
      !eligible(turn) ||
      hearing ||
      (turn.finished && !turn.delivery && !turn.progressOnly)
    ) {
      if (alive()) options.trace(turn?.number ?? 0, 'No current request · tool refused');
      return { accepted: false, reason: 'Ask the caller to repeat.' };
    }
    if (turn.progressOnly) {
      options.trace(turn.number, 'Progress question · kept current request');
      return {
        accepted: false,
        reason: 'Status only. Answer from this update. Do not retry or announce a submission.',
        ...status(),
      };
    }
    if (turn.delivery) options.trace(turn.number, 'Reused previous submission');
    const delivery = await submit(turn);
    if (!delivery.accepted || !turn.work) return delivery;
    await turn.work.waitForStart();
    return { accepted: true, ...turn.work.snapshot() };
  }
  async function deliver(turn: Turn) {
    if (!eligible(turn)) return { accepted: false };
    try {
      const id = turn.target?.requestId ?? turn.segmentId;
      log.track(id, turn.number);
      lastWork = turn.work = new LiveWorkStatus();
      work.set(id, turn.work);
      const command = {
        action: 'work' as const,
        segmentId: turn.segmentId,
        text: turn.text,
        workerId: turn.target?.workerId ?? options.botId,
      };
      const files = options.channel && turn.attachments;
      const answer = files && files.length ? await post(command, files) : await post(command);
      if (
        !alive() ||
        !answer ||
        typeof answer !== 'object' ||
        !('accepted' in answer) ||
        answer.accepted !== true
      )
        throw new Error();
      if (options.channel) {
        submitted++;
        options.channel.working(++jobs);
        const job = liveChannelJobSchema.safeParse('job' in answer ? answer.job : undefined);
        if (job.success) channelJob(job.data);
        else options.trace(turn.number, 'Channel accepted the request');
      } else {
        if (!eligible(turn) || !turn.target) throw new Error();
        requests.set(id, {
          id,
          label: turn.text,
          workerId: turn.target.workerId,
          state: 'sending',
        });
        if (requests.size > 50) {
          const oldest = requests.keys().next();
          if (!oldest.done) {
            requests.delete(oldest.value);
            watching.delete(oldest.value);
          }
        }
        checkTasks = true;
        showTasks();
        options.trace(turn.number, 'Sending to chat');
        const sent = turn.attachments?.length
          ? turn.target.send(turn.text, turn.attachments)
          : turn.target.send(turn.text);
        if (!sent) throw new Error();
      }
      return { accepted: true };
    } catch {
      turn.work?.update('failed');
      if (turn.target && requests.delete(turn.target.requestId)) showTasks();
      if (alive()) {
        options.trace(turn.number, 'Submission failed');
        options.error('Could not submit the request. Check the work chat.');
      }
      return { accepted: false };
    } finally {
      // The SDK may refer to this turn again. Only the delivery result needs to survive.
      turn.attachments = undefined;
    }
  }
  function channelJob(job: LiveChannelJob) {
    log.channel(job);
    const progress = work.get(job.segmentId);
    if (!progress) return;
    progress.update(job.state);
    if (job.rowId) work.set(job.rowId, progress);
    if (latest?.work === progress && latest.notice) void announce(latest);
  }
  function transcript(part: Segment) {
    if (!alive()) return;
    const key = part.role + ':' + part.id;
    if (seen.has(key)) return;
    if (part.role === 'user') {
      finishUser();
      correctionEpoch++;
      latest = undefined;
      if (muted) {
        seen.add(key);
        return;
      }
      hearing = !part.final;
      thinking = part.final && !!part.content.trim();
      stop();
    }
    const text = part.content.trim();
    if (!part.final || !text) return;
    seen.add(key);
    if (part.role === 'assistant') {
      options.caption(part.role, text);
      if (active) {
        active.replies.push(part);
        if (!speaking) finishUser();
      } else {
        const turn = latest;
        const epoch = correctionEpoch;
        writing = writing.then(async () => {
          await remember('assistant', part.id, text);
          correctSearch(part, turn, epoch);
        });
      }
    } else {
      const share = options.takeShare?.();
      const request = callRequest(text, share);
      if (request.length > messageMaxLength && share) {
        options.error('Too long to send together. Add the item again with a shorter instruction.');
        return;
      }
      if (share) options.caption('user', text, share.label);
      else options.caption('user', text);
      const turn: Turn = {
        segmentId: part.id,
        text: request,
        attachments: share?.attachments,
        number: ++count,
        epoch: muteEpoch,
        before: writing,
        replies: [],
        checkedStatus: false,
        progressOnly: !share && progressQuestion(text),
      };
      latest = active = turn;
      if (options.channel && share) submit(turn);
      if (!options.channel && !turn.progressOnly) {
        const destination = options.captureDestination(share?.workerId);
        turn.before = writing.then(() => {
          if (!eligible(turn)) return;
          turn.target = destination();
          if (!turn.delivery && share) {
            options.trace(turn.number, 'Included shared material');
            submit(turn);
          } else if (!turn.delivery && turn.target.explicit) {
            options.trace(turn.number, 'Explicit session selected');
            submit(turn);
          } else if (!turn.delivery && shoppingIntent(text)?.type === 'add') {
            options.trace(turn.number, 'Shopping list addition');
            submit(turn);
          }
        });
      }
    }
  }
  async function decode(audio: string) {
    await context.resume();
    const bytes = Uint8Array.from(atob(audio), (ch) => ch.charCodeAt(0));
    return context.decodeAudioData(bytes.buffer);
  }
  async function brief(botId: string, requestId: string) {
    if (!alive()) return;
    log.brief(requestId, 'preparing');
    try {
      const response = liveBriefSchema.parse(
        await post({ action: 'brief', workerId: botId, requestId }),
      );
      if (!alive()) return;
      work.get(requestId)?.update('available');
      const parent = assignments.find((task) => task.id === requestId)?.requestId;
      results = [
        ...results.slice(-2),
        { work: work.get(parent ?? requestId), text: response.text },
      ];
      const task = requests.get(requestId);
      if (task) {
        requests.set(requestId, { ...task, summary: response.text });
        options.requests?.([...requests.values()]);
      }
      const buffer = await decode(response.audio);
      if (!alive()) return;
      pending.push({ buffer, requestId, text: response.text });
      log.brief(requestId, 'ready');
      state();
    } catch {
      briefFailed(requestId);
    }
  }
  function enqueueBrief(id: string, botId: string, requestId: string) {
    watching.delete(requestId);
    const progress = work.get(requestId);
    // Steering and batched work can share a single final reply. Follow its
    // summary even if the original stream delivered it before the pulse.
    if (reported.has(id)) {
      const original = reported.get(id);
      if (original && progress) {
        if (lastWork === progress) lastWork = original;
        work.set(requestId, original);
      }
      return;
    }
    reported.set(id, progress);
    progress?.update('done');
    briefing = briefing.then(() => brief(botId, requestId));
  }
  const session = await init({
    createSession: async () => {
      signal.throwIfAborted();
      const data = liveSessionSchema.parse(
        await post({
          action: 'open',
          ...(options.interrupted ? { interrupted: options.interrupted } : {}),
        }),
      );
      trackReplies = !!data.trackReplies;
      if (trackReplies && !options.channel && options.previousTasks?.length) {
        for (const task of options.previousTasks) {
          requests.set(task.id, task);
          const progress = new LiveWorkStatus();
          work.set(task.id, progress);
          lastWork = progress;
          if (task.summary) {
            results = [...results.slice(-2), { work: progress, text: task.summary }];
            progress.update('available');
          } else if (task.state === 'done') progress.update('silent');
          else if (task.state === 'failed') progress.update('failed');
          else {
            progress.update(task.state === 'steered' ? 'running' : task.state);
            watching.set(task.id, task.workerId);
          }
        }
        showTasks();
      }
      return {
        id: data.id,
        participantToken: data.participant_token,
        serverUrl: data.server_url,
        createdAt: new Date(data.created_at),
        expiresAt: new Date(data.expires_at),
        functionTools: ['submit_work', 'work_status'].map((name) => ({
          type: 'function' as const,
          function: { name, parameters: { type: 'object', properties: {} } },
        })),
      };
    },
    deleteSession: async () => {
      await post({ action: 'end' });
    },
    functionHandlers: {
      submit_work: tool,
      work_status: () => {
        if (alive()) options.trace(latest?.number ?? 0, 'Received work_status');
        return status();
      },
    },
  });
  let lastPulse = Date.now();
  let outstanding = false;
  const pulse = setInterval(
    async () => {
      if (!alive()) return;
      if (Date.now() - lastPulse >= 30000) {
        options.ended(ended);
        return;
      }
      const tracking =
        !options.channel &&
        (checkTasks ||
          watching.size > 0 ||
          assignments.some((task) => task.state !== 'done' && task.state !== 'failed') ||
          [...requests.values()].some(
            (task) => task.state === 'running' || task.state === 'sending',
          ));
      if (outstanding || (!jobs && !tracking && Date.now() - lastPulse < 9500)) return;
      checkTasks = false;
      const before = submitted;
      outstanding = true;
      try {
        const watch = [...watching].map(([requestId, workerId]) => ({ requestId, workerId }));
        const answer = await post({ action: 'pulse', ...(watch.length ? { watch } : {}) });
        if (!alive()) return;
        if (watch.length && answer && typeof answer === 'object' && 'completed' in answer) {
          for (const { requestId, replyId } of liveCompletionsSchema.parse(answer.completed)) {
            const task = requests.get(requestId);
            if (!task || !watching.has(requestId)) continue;
            const state = replyId ? 'done' : 'failed';
            requests.set(requestId, { ...task, state });
            if (replyId) enqueueBrief(replyId, task.workerId, requestId);
            else {
              watching.delete(requestId);
              work.get(requestId)?.update('failed');
            }
          }
          showTasks();
        }
        lastPulse = Date.now();
        if (
          answer &&
          typeof answer === 'object' &&
          'reserved' in answer &&
          typeof answer.reserved === 'number'
        )
          options.cost(answer.reserved);
        if (!options.channel && answer && typeof answer === 'object' && 'assignments' in answer) {
          assignments = liveDelegationsSchema.parse(answer.assignments);
          showTasks();
          for (const task of assignments) {
            if (task.ready) enqueueBrief(task.id, options.botId, task.id);
          }
        }
        if (alive() && options.channel && before === submitted) {
          const update = liveChannelPulseSchema.parse(answer);
          for (const job of update.jobs ?? []) channelJob(job);
          jobs = update.pending;
          options.channel.working(jobs);
          if (update.failed > failures) {
            failures = update.failed;
            if (!update.jobs) lastWork?.update('failed');
            options.error('Work interrupted. Check the channel.');
          }
          for (const id of update.ready) enqueueBrief(id, options.botId, id);
        }
      } catch (error) {
        if (alive()) options.ended(error instanceof GatewayRequestError ? error.message : ended);
      } finally {
        outstanding = false;
      }
    },
    options.channel ? 1000 : 1500,
  );
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(delay);
    clearInterval(pulse);
    pending.length = 0;
    stop();
    void session.close().catch(() => {});
  }
  if (signal.aborted) {
    close();
    signal.throwIfAborted();
  }
  signal.addEventListener('abort', close, { once: true });
  session.on('disconnected', () => {
    if (alive()) options.ended(ended);
  });
  session.on('error', (event) => {
    if (alive() && event.fatal) options.ended(ended);
  });
  session.on('transcript', transcript);
  const toolTurns = new Map<string, Turn>();
  session.on('tool_call_started', ({ id, name }) => {
    if (!alive() || (name !== 'submit_work' && name !== 'work_status')) return;
    if (latest) {
      latest.toolAnnounced = true;
      toolTurns.set(id, latest);
    }
    options.trace(latest?.number ?? 0, 'Voxtral requested ' + name);
  });
  session.on('tool_call_ended', ({ id, name, status }) => {
    if (!alive() || (name !== 'submit_work' && name !== 'work_status')) return;
    const turn = toolTurns.get(id);
    toolTurns.delete(id);
    if (status !== 'done') options.trace(turn?.number ?? 0, name + ' · ' + status);
    if (turn && name === 'submit_work' && status === 'cancelled') turn.cancelled = true;
  });
  session.on('audio_track', (event) => {
    if (event.source === 'remote') remote = event.track;
    else
      event.track.addEventListener(
        'ended',
        () => {
          if (alive()) options.ended(translate('Microphone disconnected.'));
        },
        { signal },
      );
  });
  session.on('agent_state_changed', (event) => {
    if (!alive()) return;
    thinking = event.state === 'thinking';
    speaking = event.state === 'speaking';
    if (active?.replies.length && (event.state === 'listening' || event.state === 'idle'))
      finishUser();
    if (speaking) stop();
    else if (remote) remote.enabled = true;
    state();
  });
  options.cost(liveMinuteCents);
  try {
    await session.connect();
  } catch (error) {
    close();
    throw error;
  }
  return {
    async mute(value) {
      muted = value;
      muteEpoch++;
      correctionEpoch++;
      if (value) {
        finishUser();
        latest = undefined;
      }
      hearing = false;
      state();
      await session.setInputEnabled(!value);
    },
    interrupt() {
      correctionEpoch++;
      if (latest) latest.interrupted = true;
      if (remote && speaking) remote.enabled = false;
      speaking = false;
      stop();
    },
    worker(event) {
      if (!alive() || options.channel) return;
      log.worker(event);
      const progress = work.get(event.requestId);
      progress?.worker(event);
      const task = requests.get(event.requestId);
      if (task && progress) {
        const routedQueue = event.type === 'chat.routed' && event.mode === 'queued';
        const state =
          routedQueue && !trackReplies ? 'unconfirmed' : taskState(event, progress.phase);
        if (trackReplies && (state === 'steered' || routedQueue))
          watching.set(task.id, task.workerId);
        if (state === 'failed' || state === 'done') watching.delete(task.id);
        if (task.state !== state) {
          requests.set(task.id, { ...task, state });
          checkTasks = true;
          showTasks();
        }
      }
      if (progress && latest?.work === progress && latest.notice) void announce(latest);
      if (event.type === 'chat.done')
        enqueueBrief(event.assistantMessage.id, event.assistantMessage.botId, event.requestId);
      if (event.type === 'chat.error') {
        options.error(event.message);
      }
      if (
        !trackReplies &&
        event.type === 'chat.routed' &&
        (event.mode === 'queued' || event.mode === 'steered')
      ) {
        options.error(translate('The reply will appear in chat.'));
      }
    },
  };
}
