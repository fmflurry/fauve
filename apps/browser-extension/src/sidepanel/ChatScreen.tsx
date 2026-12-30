import { attachmentMaxLabel, tabPilotId, type Bot, type OwnerFile } from '@fauve/shared';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { activeTab, attachedAddress, captureActiveTab, type ActiveTab } from '../core/active-tab';
import {
  capturedPageKey,
  claimAutoSend,
  readCapturedPage,
  shouldAutoSend,
  type CapturedPage,
} from '../core/captured-page';
import { insertAtCaret } from '../core/caret';
import { extensionDevice } from '../core/device-origin';
import {
  applyChatEvent,
  emptyTranscript,
  endTurn,
  loadHistory,
  resolveApproval,
  runningPreview,
  startTurn,
  syncPendingApproval,
  type Transcript,
} from '../core/chat-turn';
import { GatewayError, type GatewayClient } from '../core/gateway-client';
import { gatewayOriginPattern } from '../core/gateway-url';
import {
  attachAddedKey,
  grantAnyPages,
  readAttachAdded,
  releaseAnyPages,
} from '../core/host-permissions';
import { liveAction, runLiveSync, type LiveSyncState } from '../core/live-sync';
import { base64Size, captureFile, fileSize, readPickedFile } from '../core/owner-file';
import { composePageMessage, ownerTextLimit } from '../core/page-fence';
import { captureVisibleMessage, readCaptureAnswer } from '../core/tab-messages';
import { forgetRetiredKeys, type GatewaySession, type StorageArea } from '../core/session-store';
import { StopConfirm } from './StopConfirm';
import { TabActivityLog } from './TabActivityLog';
import { TabApprovals } from './TabApprovals';
import { TranscriptView } from './Transcript';
import { useTabLink } from './use-tab-link';
import { useVoice } from './use-voice';

type Props = {
  readonly client: GatewayClient;
  readonly session: GatewaySession;
  readonly storage: StorageArea;
  readonly onForget: () => Promise<void>;
};

const attachLabel = `Attach a file (${attachmentMaxLabel} at most)`;
const attachTabKey = 'attachTab';

export const updateGatewayMessage =
  'Update your gateway. This side panel talks only to Tab Pilot, and this gateway does not have it yet. Update Fauve on the host and restart it; Tab Pilot is added at start.';

export function tabPilotOf(bots: readonly Bot[]): Bot | null {
  return bots.find((entry) => entry.id === tabPilotId) ?? null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function QueuedPage({
  page,
  onRemove,
}: {
  readonly page: CapturedPage;
  readonly onRemove: () => void;
}) {
  const size = page.selection.length + page.text.length;
  return (
    <div className="page-card queued">
      <div className="page-title">{page.title.length > 0 ? page.title : page.url}</div>
      <div className="page-url">{page.url}</div>
      <div className="meta">
        {page.textReadable
          ? `${size.toLocaleString()} characters${page.selection.length > 0 ? ', with a selection' : ''}`
          : 'Page text could not be read. The address and title are sent.'}
      </div>
      <button type="button" className="link" onClick={onRemove}>
        Remove
      </button>
    </div>
  );
}

export function ChatScreen({ client, session, storage, onForget }: Props) {
  const [bots, setBots] = useState<readonly Bot[] | null>(null);
  const [transcript, setTranscript] = useState<Transcript>(emptyTranscript);
  const [draft, setDraft] = useState('');
  const [page, setPage] = useState<CapturedPage | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [installOffer, setInstallOffer] = useState(false);
  const [attachTab, setAttachTab] = useState(false);
  const [currentTab, setCurrentTab] = useState<ActiveTab | null>(null);
  const autoSent = useRef<string | null>(null);
  const preparing = useRef(false);
  const [file, setFile] = useState<OwnerFile | null>(null);
  const [capturing, setCapturing] = useState(false);
  const picker = useRef<HTMLInputElement | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const running = useRef<AbortController | null>(null);
  const settledApprovals = useRef<Set<string>>(new Set());
  const decidingApprovalId = useRef<string | null>(null);
  const pendingApprovalTicket = useRef(0);
  const liveApprovalTicket = useRef(0);
  const markSettled = useCallback((approvalId: string): void => {
    const set = settledApprovals.current;
    set.add(approvalId);
    for (const oldest of set) {
      if (set.size <= 256) break;
      set.delete(oldest);
    }
  }, []);
  const bot = bots === null ? null : tabPilotOf(bots);
  const botId = bot?.id ?? null;
  const shown = useRef<string | null>(null);
  shown.current = botId;

  useEffect(() => {
    let live = true;
    void forgetRetiredKeys(storage).catch(() => undefined);
    client.listBots().then(
      (list) => live && setBots(list),
      (error: unknown) => live && setNotice(messageOf(error)),
    );
    return () => {
      live = false;
    };
  }, [client, storage]);

  useEffect(() => {
    void chrome.storage.session
      .get(capturedPageKey)
      .then((items) => setPage(readCapturedPage(items[capturedPageKey])));
    const changed = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: chrome.storage.AreaName,
    ): void => {
      const change = changes[capturedPageKey];
      if (area === 'session' && change !== undefined) {
        setPage(readCapturedPage(change.newValue));
      }
    };
    chrome.storage.onChanged.addListener(changed);
    return () => chrome.storage.onChanged.removeListener(changed);
  }, []);

  useEffect(() => {
    void storage.get(attachTabKey).then((items) => setAttachTab(items[attachTabKey] === true));
  }, [storage]);

  useEffect(() => {
    if (!attachTab) {
      setCurrentTab(null);
      return;
    }
    const read = (): void => {
      void activeTab().then(setCurrentTab, () => setCurrentTab(null));
    };
    read();
    chrome.tabs.onActivated.addListener(read);
    chrome.tabs.onUpdated.addListener(read);
    chrome.windows.onFocusChanged.addListener(read);
    return () => {
      chrome.tabs.onActivated.removeListener(read);
      chrome.tabs.onUpdated.removeListener(read);
      chrome.windows.onFocusChanged.removeListener(read);
    };
  }, [attachTab]);

  const toggleAttach = (on: boolean): void => {
    const refused = 'Chrome did not allow reading the pages, so the tab is not attached.';
    if (!on) {
      setAttachTab(false);
      void storage.set({ [attachTabKey]: false });
      if (tabLink.golems) {
        return;
      }
      void storage
        .get(attachAddedKey)
        .then((items) =>
          releaseAnyPages(
            chrome.permissions,
            readAttachAdded(items[attachAddedKey]),
            gatewayOriginPattern(session.baseUrl),
          ),
        )
        .then(
          (kept) => {
            void storage.set({ [attachAddedKey]: [] });
            if (!kept) {
              setNotice('Chrome took back access to the gateway. Pair again to keep chatting.');
            }
          },
          () => undefined,
        );
      return;
    }
    void grantAnyPages(chrome.permissions).then(
      ({ granted, added }) => {
        if (granted) {
          setAttachTab(true);
          void storage.set({ [attachTabKey]: true, [attachAddedKey]: [...added] });
        } else {
          setNotice(refused);
        }
      },
      () => setNotice(refused),
    );
  };

  const loadPendingApproval = useCallback(
    (id: string) => {
      if (typeof client.listApprovals !== 'function') {
        return;
      }
      const ticket = ++pendingApprovalTicket.current;
      client.listApprovals(id).then(
        (approvals) => {
          if (shown.current !== id || ticket !== pendingApprovalTicket.current) {
            return;
          }
          const next =
            approvals.find(
              (item) =>
                item.status === 'pending' &&
                !settledApprovals.current.has(item.id) &&
                decidingApprovalId.current !== item.id,
            ) ?? null;
          setTranscript((state) => {
            if (
              next === null &&
              state.approval !== null &&
              liveApprovalTicket.current >= ticket &&
              !settledApprovals.current.has(state.approval.id)
            ) {
              return state;
            }
            return syncPendingApproval(state, next);
          });
        },
        () => undefined,
      );
    },
    [client],
  );

  const loadTranscript = useCallback(
    (id: string) => {
      client.listMessages(id).then(
        (messages) => {
          if (shown.current === id) {
            setTranscript((state) => loadHistory(state, messages));
          }
        },
        (error: unknown) => shown.current === id && setNotice(messageOf(error)),
      );
      loadPendingApproval(id);
    },
    [client, loadPendingApproval],
  );

  useEffect(() => {
    running.current?.abort();
    setTranscript(emptyTranscript);
    if (botId !== null) {
      loadTranscript(botId);
    }
  }, [botId, loadTranscript]);

  useEffect(() => () => running.current?.abort(), []);

  const [live, setLive] = useState<LiveSyncState>('connecting');
  const [elsewhere, setElsewhere] = useState(false);
  const botIds = useRef<readonly string[]>([]);
  botIds.current = bots?.map((entry) => entry.id) ?? [];
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reloadSoon = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (shown.current !== null) {
          loadTranscript(shown.current);
        }
      }, 250);
    };
    const reloadBots = (): void => {
      client.listBots().then(
        (list) => !controller.signal.aborted && setBots(list),
        () => undefined,
      );
    };
    void runLiveSync({
      client,
      signal: controller.signal,
      onState: setLive,
      onOpen: reloadSoon,
      onEvent: (event) => {
        const action = liveAction(event, shown.current, botIds.current);
        if (action.kind === 'reload') {
          reloadSoon();
        } else if (action.kind === 'working') {
          setElsewhere(action.working);
          if (!action.working) {
            reloadSoon();
          }
        } else if (action.kind === 'bots') {
          reloadBots();
        } else if (action.kind === 'approval') {
          if (action.status !== 'pending') {
            markSettled(action.approvalId);
            setTranscript((state) => resolveApproval(state, action.approvalId));
          } else if (shown.current !== null && !settledApprovals.current.has(action.approvalId)) {
            loadPendingApproval(shown.current);
          }
        }
      },
    });
    const onVisible = (): void => {
      if (document.visibilityState === 'visible' && shown.current !== null) {
        loadPendingApproval(shown.current);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, loadPendingApproval, loadTranscript, markSettled]);

  useEffect(() => setElsewhere(false), [botId]);

  const removePage = (): void => {
    void chrome.storage.session.remove(capturedPageKey);
    setPage(null);
  };

  const attachedShape: CapturedPage | null =
    page === null && attachTab && currentTab !== null
      ? {
          url: attachedAddress(currentTab.url),
          title: currentTab.title,
          selection: '',
          text: '',
          textReadable: true,
          capturedAt: '',
          autoSend: false,
        }
      : null;
  const limit = ownerTextLimit(page ?? attachedShape);
  const tooLong = draft.length > limit;
  const empty = draft.trim().length === 0 && page === null && file === null;
  const canSend = bot !== null && !transcript.streaming && !empty && !tooLong;

  const send = (auto: CapturedPage | null = null): void => {
    if (bot === null || transcript.streaming || preparing.current) {
      return;
    }
    if (auto === null && !canSend) {
      return;
    }
    const typed = auto === null ? draft : '';
    const pagePromise: Promise<CapturedPage | null> =
      auto !== null
        ? Promise.resolve(auto)
        : page !== null
          ? Promise.resolve(page)
          : attachTab
            ? captureActiveTab().catch(() => null)
            : Promise.resolve(null);
    preparing.current = true;
    void pagePromise
      .then((sentPage) => startSend(bot, typed, sentPage, auto !== null))
      .finally(() => {
        preparing.current = false;
      });
  };

  const startSend = (
    bot: Bot,
    typed: string,
    sentPage: CapturedPage | null,
    auto: boolean,
  ): void => {
    const queued = sentPage !== null && sentPage === page;
    const sentFile = auto ? null : file;
    const words =
      typed.trim().length > 0 || sentFile === null
        ? typed
        : sentFile.mimeType.startsWith('image/')
          ? 'Image'
          : 'File';
    let content: string;
    try {
      content = sentPage === null ? words.trim() : composePageMessage(words, sentPage);
    } catch (error) {
      setNotice(messageOf(error));
      return;
    }
    if (content.length === 0) {
      return;
    }
    const requestId = crypto.randomUUID();
    const controller = new AbortController();
    running.current = controller;
    let stored = false;
    setNotice(null);
    if (!auto) {
      setDraft('');
    }
    if (sentFile !== null) {
      setFile(null);
    }
    setTranscript((state) => startTurn(state, requestId, content));
    const restoreDraft = (): void =>
      setDraft((current) => (current.length === 0 ? typed : current));
    const restoreFile = (): void => {
      if (sentFile !== null) {
        setFile((current) => current ?? sentFile);
      }
    };
    client
      .sendMessage(
        bot.id,
        content,
        requestId,
        controller.signal,
        (event) => {
          if (event.requestId !== requestId || shown.current !== bot.id) {
            return;
          }
          if (event.type === 'chat.ack') {
            stored = true;
            if (queued || auto) {
              removePage();
            }
          }
          if (event.type === 'chat.error' && !stored) {
            restoreDraft();
            restoreFile();
          }
          if (event.type === 'approval.required') {
            if (settledApprovals.current.has(event.approval.id)) {
              return;
            }
            liveApprovalTicket.current = pendingApprovalTicket.current;
          } else if (event.type === 'approval.settled') {
            markSettled(event.approvalId);
          }
          setTranscript((state) => applyChatEvent(state, event));
        },
        sentFile ?? undefined,
        extensionDevice(navigator.userAgent),
      )
      .then(() => setTranscript((state) => (state.streaming ? endTurn(state, null) : state)))
      .catch((error: unknown) => {
        if (shown.current !== bot.id) {
          return;
        }
        if (isAbort(error) || controller.signal.aborted) {
          setTranscript((state) => endTurn(state, null));
          setTimeout(() => loadTranscript(bot.id), 800);
          return;
        }
        if (!stored) {
          restoreDraft();
          restoreFile();
        }
        if (error instanceof GatewayError && error.status === 401) {
          return;
        }
        setTranscript((state) => endTurn(state, messageOf(error)));
      })
      .finally(() => {
        if (running.current === controller) {
          running.current = null;
        }
      });
  };

  const captureTab = (): void => {
    setCapturing(true);
    setNotice(null);
    void chrome.runtime
      .sendMessage({ kind: captureVisibleMessage })
      .then(readCaptureAnswer, () => readCaptureAnswer(null))
      .then((answer) => {
        const taken = answer.ok ? captureFile(answer.dataUrl, new Date()) : answer.error;
        if (typeof taken === 'string') {
          setNotice(taken);
        } else {
          setFile(taken);
        }
      })
      .finally(() => setCapturing(false));
  };

  const pickFile = (picked: File | undefined): void => {
    if (picked === undefined) {
      return;
    }
    setNotice(null);
    void readPickedFile(picked).then((read) => {
      if (typeof read === 'string') {
        setNotice(read);
      } else {
        setFile(read);
      }
    });
  };

  useEffect(() => {
    const context = {
      now: Date.now(),
      golemPicked: bot !== null,
      streaming: transcript.streaming,
      sent: autoSent.current,
    };
    if (shouldAutoSend(page, context)) {
      autoSent.current = page.capturedAt;
      const claimed = page;
      claimAutoSend(chrome.storage.session, claimed.capturedAt).then(
        (mine) => mine && send(claimed),
        () => undefined,
      );
    }
  });

  const [confirmingStop, setConfirmingStop] = useState(false);
  const askStop = (): void => setConfirmingStop(true);
  const cancelStop = (): void => setConfirmingStop(false);
  const confirmStop = (): void => {
    setConfirmingStop(false);
    running.current?.abort();
  };
  const preview = runningPreview(transcript);
  useEffect(() => {
    if (!transcript.streaming) {
      setConfirmingStop(false);
    }
  }, [transcript.streaming, botId]);

  const decide = (decision: 'approve_once' | 'deny'): void => {
    const approval = transcript.approval;
    if (approval === null || decidingApprovalId.current === approval.id) {
      return;
    }
    decidingApprovalId.current = approval.id;
    setTranscript((state) => resolveApproval(state, approval.id));
    client
      .decideApproval(approval.id, decision)
      .then(() => {
        markSettled(approval.id);
        if (shown.current !== null) {
          loadPendingApproval(shown.current);
        }
      })
      .catch((error: unknown) => {
        setNotice(messageOf(error));
        if (error instanceof GatewayError && (error.status === 409 || error.status === 404)) {
          markSettled(approval.id);
          if (shown.current !== null) {
            loadPendingApproval(shown.current);
          }
          return;
        }
        if (shown.current === approval.botId && !settledApprovals.current.has(approval.id)) {
          setTranscript((state) =>
            state.approval === null ? syncPendingApproval(state, approval) : state,
          );
        }
      })
      .finally(() => {
        if (decidingApprovalId.current === approval.id) {
          decidingApprovalId.current = null;
        }
      });
  };

  const insertWords = useCallback((words: string) => {
    const element = field.current;
    setDraft((current) => {
      const start = element?.selectionStart ?? current.length;
      const end = element?.selectionEnd ?? start;
      const next = insertAtCaret(current, words, start, end);
      requestAnimationFrame(() => {
        element?.focus();
        element?.setSelectionRange(next.caret, next.caret);
      });
      return next.value;
    });
  }, []);

  const voice = useVoice(client, insertWords);
  const tabLink = useTabLink(client, storage, session.device.name);

  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  const voiceState = voice.status?.state ?? null;
  const showMic = voice.canRecord && voiceState !== null && voiceState !== 'unsupported';
  const micLabel =
    voiceState === 'ready'
      ? voice.phase === 'recording'
        ? 'Stop and write the words'
        : voice.phase === 'transcribing'
          ? 'Writing the words…'
          : voice.status?.provider === 'voxtral'
            ? 'Dictate with Voxtral · Audio sent to Mistral'
            : 'Dictate a message (two minutes at most)'
      : voiceState === 'installing'
        ? `Installing the speech model on the gateway${
            voice.status?.progress != null ? ` (${Math.round(voice.status.progress * 100)}%)` : ''
          }`
        : 'Voice dictation needs the speech model on the gateway. Install it here or in Fauve Settings › Server › Voice dictation.';

  const pressMic = (): void => {
    if (voiceState === 'ready') {
      voice.toggle();
    } else if (voiceState === 'missing' || voiceState === 'failed') {
      setInstallOffer(true);
    }
  };

  return (
    <div className="chat">
      <header className="top">
        <span className="picker-title">{bot === null ? 'Fauve' : bot.name}</span>
        <details className="menu">
          <summary aria-label="Gateway">⋯</summary>
          <div className="menu-body">
            <p className="muted">
              Paired as {session.device.name} with {session.baseUrl}
            </p>
            <p className="muted">Device id: {session.device.id}</p>
            <p className="muted">
              {live === 'live'
                ? 'Live: messages from your other devices show here at once.'
                : live === 'connecting'
                  ? 'Connecting the live updates…'
                  : 'Live updates are off; trying again. Reopen an agent to read it.'}
            </p>
            <label className="lend">
              <input
                type="checkbox"
                checked={tabLink.lending}
                onChange={(event) => tabLink.setLending(event.target.checked)}
              />
              Let Tab Pilot use this browser
            </label>
            <label className="lend">
              <input
                type="checkbox"
                checked={tabLink.allowAll}
                disabled={!tabLink.lending}
                onChange={(event) => tabLink.setAllowAll(event.target.checked)}
              />
              Allow all tab actions
            </label>
            <p className="muted lend-note">
              {tabLink.allowAll
                ? 'Tab Pilot acts on web pages with no Allow card; each action shows under Browser activity.'
                : 'You allow or deny each action on a card.'}
            </p>
            <label className="lend">
              <input
                type="checkbox"
                checked={tabLink.golems && tabLink.golemAccess}
                disabled={!tabLink.lending}
                onChange={(event) => {
                  void tabLink.setGolems(event.target.checked).then((granted) => {
                    if (!granted) {
                      setNotice(
                        'Chrome did not allow access to sites, so agents keep their own browser.',
                      );
                    }
                  });
                }}
              />
              Agents browse in this Chrome
            </label>
            <p className="muted lend-note">
              {tabLink.golems && tabLink.golemAccess
                ? 'On the host, each agent opens its own tab in a tab group with its name, signed in as you. It never touches your other tabs.'
                : 'Agents use their own browser on the host.'}
            </p>
            <p className="muted">
              {tabLink.state === 'off'
                ? 'Tab Pilot cannot use this browser.'
                : tabLink.state === 'connected'
                  ? tabLink.allowAll
                    ? 'Tab Pilot can use this browser while this panel is open.'
                    : 'Tab Pilot can ask to use this browser while this panel is open.'
                  : tabLink.state === 'connecting'
                    ? 'Connecting to the gateway…'
                    : 'The gateway cannot be reached; trying again.'}
            </p>
            <button type="button" onClick={() => void onForget()}>
              Forget this gateway
            </button>
          </div>
        </details>
      </header>
      {bot?.description != null && <p className="description muted">{bot.description}</p>}

      {bot === null ? (
        <div className="golem-list">
          {bots === null ? (
            <p className="muted center">Loading Tab Pilot…</p>
          ) : (
            <p className="status error" role="alert">
              {updateGatewayMessage}
            </p>
          )}
        </div>
      ) : (
        <>
          <TranscriptView transcript={transcript} onDecide={decide} baseUrl={session.baseUrl} />
          {elsewhere && !transcript.streaming && (
            <p className="turn-status elsewhere" role="status">
              {bot.name} is working on a message from another device…
            </p>
          )}
        </>
      )}

      {tabLink.allowAll && tabLink.lending && <TabActivityLog activity={tabLink.activity} />}
      <TabApprovals asks={tabLink.asks} onDecide={tabLink.decide} />

      <footer className="composer">
        {page !== null && <QueuedPage page={page} onRemove={removePage} />}
        {file !== null && (
          <div className="file-chip">
            <span className="file-name">
              {file.mimeType.startsWith('image/') ? '🖼' : '📎'} {file.name}
            </span>
            <span className="meta">{fileSize(base64Size(file.dataBase64))}</span>
            <button type="button" className="link" onClick={() => setFile(null)}>
              Remove
            </button>
          </div>
        )}
        {installOffer && (voiceState === 'missing' || voiceState === 'failed') && (
          <div className="install-offer">
            <span>
              Install the speech model on the gateway? It downloads about 487 MB to the host.
            </span>
            <div className="row">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  setInstallOffer(false);
                  voice.install();
                }}
              >
                Install
              </button>
              <button type="button" onClick={() => setInstallOffer(false)}>
                Not now
              </button>
            </div>
          </div>
        )}
        <textarea
          ref={field}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={keyDown}
          placeholder={
            bot === null
              ? bots === null
                ? 'Loading Tab Pilot…'
                : 'Update your gateway to chat'
              : page !== null
                ? 'Add a note, or press Enter to send the page'
                : `Message ${bot.name}`
          }
          rows={3}
          disabled={bot === null}
        />
        {page === null && attachTab && (
          <div
            className="attach-chip"
            title={currentTab === null ? '' : attachedAddress(currentTab.url)}
          >
            {currentTab === null
              ? 'No tab to attach'
              : `Attached: ${currentTab.title.length > 0 ? currentTab.title : attachedAddress(currentTab.url)}`}
          </div>
        )}
        <div className="row actions">
          <label className="attach-toggle" title="Send the tab you are reading with every message">
            <input
              type="checkbox"
              checked={attachTab}
              onChange={(event) => toggleAttach(event.target.checked)}
            />
            Attach current tab
          </label>
          <button
            type="button"
            className="icon"
            onClick={captureTab}
            disabled={bot === null || capturing}
            title="Attach a screenshot of the visible tab"
            aria-label="Attach a screenshot of the visible tab"
          >
            📷
          </button>
          <button
            type="button"
            className="icon"
            onClick={() => picker.current?.click()}
            disabled={bot === null}
            title={attachLabel}
            aria-label={attachLabel}
          >
            📎
          </button>
          <input
            ref={picker}
            type="file"
            hidden
            onChange={(event) => {
              pickFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <span className={tooLong ? 'counter over' : 'counter'}>
            {draft.length.toLocaleString()} / {limit.toLocaleString()}
          </span>
          {showMic && (
            <button
              type="button"
              className={voice.phase === 'recording' ? 'mic recording' : 'mic'}
              onClick={pressMic}
              title={micLabel}
              aria-label={micLabel}
              disabled={
                voiceState === 'installing' ||
                voice.phase === 'starting' ||
                voice.phase === 'transcribing'
              }
            >
              {voice.phase === 'recording' ? '■' : '🎙'}
            </button>
          )}
          {transcript.streaming ? (
            <button type="button" className="stop" aria-haspopup="dialog" onClick={askStop}>
              Stop
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => send()} disabled={!canSend}>
              Send
            </button>
          )}
        </div>
        {(transcript.error ?? notice ?? voice.error) !== null && (
          <p className="status error" role="status">
            {transcript.error ?? notice ?? voice.error}
          </p>
        )}
        {voiceState === 'installing' && <p className="status muted">{micLabel}</p>}
        {tooLong && (
          <p className="status error">
            The message is over {limit.toLocaleString()} characters. Shorten it to send.
          </p>
        )}
      </footer>
      {confirmingStop && transcript.streaming && (
        <StopConfirm preview={preview} onConfirm={confirmStop} onCancel={cancelStop} />
      )}
    </div>
  );
}
