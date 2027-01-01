import { createCalendarBridge } from './plugin-calendar.js';
import { agendaMail } from './agenda-mail.js';
import { createPluginsMcp } from './plugins-mcp.js';
import { CodeSessions } from './coder.js';
import { createBoardMcp } from './board-mcp.js';
import { createCompanionMcp } from './companion-mcp.js';
import { createStage } from './stage.js';
import { createBotsMcp } from './bots-mcp.js';
import { createBrowserMcp } from './browser-mcp.js';
import { createComputerMcp } from './computer-mcp.js';
import { createComputerControls } from './computer-control.js';
import { LiveDesktop } from './live-desktop.js';
import { createComputerHub } from './computers.js';
import { createTabHub } from './browser-tabs.js';
import { createExtensionBrowser, createGolemBrowser } from './golem-browser.js';
import { createTabMcp } from './tab-mcp.js';
import { createUiMcp } from './ui-guide.js';
import { createMacHostDriver, macComputerName, startHostComputer } from './host-computer.js';
import { nativeComputerDriver } from './native-computer.js';
import { mkdirSync } from 'node:fs';
import { homedir, totalmem } from 'node:os';
import { scheduledRoutineLimit } from './golem-queue.js';
import path from 'node:path';
import { agentCatalog, knownAgents, privateConfigEnv } from './agent-catalog.js';
import { agentModelCatalogs } from './model-catalog.js';
import { agentSignIns } from './agent-sign-in.js';
import { agentLogins } from './agent-login.js';
import { acpLogins, combinedLogins } from './acp-login.js';
import { antigravityLogins } from './antigravity-login.js';
import { GatewayActivity } from './idle-update.js';
import { readBuildSha } from './build-info.js';
import { createHostUpdater } from './host-update.js';
import { clearProviderUsageCache, defaultUsageDeps, readProviderUsage } from './provider-usage.js';
import { appleAppsServer, oneAtATime, requestMacAutomation } from './mac-automation.js';
import { agentSearchPath, resolveOnPath } from './path-lookup.js';
import { prepareFauveHome, preparePrivateDir } from './claude-provider.js';
import {
  createBrowserDriver,
  createMemoryBrowserLauncher,
  simulatedBrowserMessage,
} from './browser-driver.js';
import { readListenConfig } from './config.js';
import { watchParent } from './parent-watch.js';
import { medicHealth } from './medic-health.js';
import { seedTeam } from './doctor-golem.js';
import { ensureTabPilot, tabPilotId } from './tab-pilot.js';
import { exposureNotes } from './exposure.js';
import { createHostMcpBridge } from './host-mcp.js';
import { launchPlainChrome } from './plain-chrome.js';
import { launchChromiumPage } from './playwright-page.js';
import {
  acpRoot,
  insideHome,
  legacyAcpRoot,
  selectModelProvider,
  sharedAgentBase,
} from './select-provider.js';
import { migrateAgentRoot } from './agent-root-migration.js';
import { migrateGolemCapabilities } from './capability-migration.js';
import { LiveSessions } from './live-sessions.js';
import { OpenCodeRestartWatch } from './opencode-restart.js';
import { interruptStaleSessions } from './opencode-sessions.js';
import { readOpenCodeService } from './opencode-service.js';
import { guardPeers, isPrivatePeer, readPeerPolicy } from './peer-guard.js';
import { protectDataFiles } from './private-files.js';
import { backupPlaces, createBackups } from './backups.js';
import { guardedLookBack } from './look-back.js';
import { createMessageSearch, startChatIndex } from './message-search.js';
import { applyPendingRestore } from './restore-backup.js';
import { readPrivateNetworks } from './private-networks.js';
import { createGatewayServer, gatewayPrWatcher, gatewayTurnDeps } from './server.js';
import { createGracefulShutdown, type CloseableServer } from './shutdown.js';
import { runReady } from './board-run.js';
import { boardPollMs, prWatchConfig } from './pr-watch.js';
import {
  createLocalApi,
  ensureLocalApiToken,
  listenLocalApi,
  localApiPort,
  localApiPortClash,
  localApiTokenFile,
} from './local-api.js';
import { startSkillSweep } from './skill-sweep.js';
import { tailscaleStatus } from './tailscale.js';
import { createTlsFront, listenTlsFront, loadTlsPem, readTlsConfig } from './tls-front.js';
import { createKokoro } from './kokoro.js';
import { createVoice } from './voice.js';
import { parakeetLoader } from './voice-model.js';
import { createPushNotifier } from './push.js';
import { localShoppingClassifier } from './shopping-ollama.js';
import { openBotStore } from './store.js';
import { agentTurnLimits } from './turn-limits.js';

// Capture the host transport before spawning any model or plugin process.
const invitationMail = agendaMail(process.env);
delete process.env.FAUVE_AGENDA_SMTP_PASSWORD;
const listen = readListenConfig(process.env);
const note = (line: string): void => {
  process.stderr.write(`fauve: ${line}\n`);
};
let triggerShutdown: ((reason: string) => void) | null = null;
const stopParentWatch = watchParent(process.env, {
  log: note,
  exit: () => {
    if (triggerShutdown !== null) {
      triggerShutdown('parent exited');
    } else {
      process.exit(0);
    }
  },
});
const peers = readPeerPolicy(process.env);
const privateNetworks = readPrivateNetworks(process.env);
const tls = readTlsConfig(process.env, listen.port);
const tlsPem = tls === null ? null : loadTlsPem(tls);
if (tlsPem?.keyReadableByOthers === true) {
  note('FAUVE_TLS_KEY can be read by other users of this host; chmod 600 it');
}
const turnLimits = agentTurnLimits(process.env);
protectDataFiles({ dataDir: path.dirname(listen.dbPath), dbPath: listen.dbPath, note });
const places = backupPlaces(listen.dbPath, process.env);
const restored = applyPendingRestore(places, () => new Date(), note);
mkdirSync(listen.sandboxRoot, { recursive: true });
mkdirSync(listen.workspaceRoot, { recursive: true });
try {
  prepareFauveHome(path.join(homedir(), '.fauve'));
} catch (error) {
  process.stderr.write(
    `fauve: ${(error as Error).message}; the default Claude and ACP folders under it may be refused\n`,
  );
}
const claudeProjects = path.join(
  process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(homedir(), '.claude'),
  'projects',
);
let agentRootMoved = false;
if ((process.env.FAUVE_ACP_ROOT?.trim() ?? '') === '') {
  try {
    agentRootMoved =
      migrateAgentRoot({
        from: legacyAcpRoot(),
        to: preparePrivateDir(acpRoot(process.env)),
        claudeProjects,
        log: note,
      }).moved.length > 0;
  } catch (error) {
    note(`agent root: ${(error as Error).message}; golems keep no folder until it is fixed`);
  }
} else if (insideHome(acpRoot(process.env))) {
  note(
    'FAUVE_ACP_ROOT is inside the home folder; Claude Code bots are told to skip ~/.claude/CLAUDE.md, but other agents may read files above their folder',
  );
}
const liveSessions = new LiveSessions();
const openCodeDirectories = new Map<string, string>();
const provider = selectModelProvider(
  process.env,
  fetch,
  () => preparePrivateDir(path.join(sharedAgentBase(), 'claude-cwd')),
  liveSessions,
);
mkdirSync(listen.sharedRoot, { recursive: true });
mkdirSync(listen.attachmentsRoot, { recursive: true });
mkdirSync(listen.profilesRoot, { recursive: true });
const computers = createComputerHub();
const tabs = createTabHub();
let hostComputerId: string | undefined;
const liveDesktop =
  listen.hostComputer && process.platform === 'darwin'
    ? new LiveDesktop(() => hostComputerId)
    : undefined;
if (liveDesktop) {
  void macComputerName().then((name) => {
    hostComputerId = startHostComputer({
      hub: computers,
      driver: nativeComputerDriver(createMacHostDriver()),
      name,
      log: (line) => {
        process.stderr.write(`fauve: ${line}\n`);
      },
    }).id;
  });
}
const screenshotsRoot = path.join(path.dirname(listen.dbPath), 'screenshots');
mkdirSync(screenshotsRoot, { recursive: true });
const store = openBotStore(listen.dbPath);
const shoppingModel = process.env.FAUVE_SHOPPING_MODEL?.trim() || 'auto';
store.shopping.setClassifier(
  shoppingModel === 'off' ? undefined : localShoppingClassifier(shoppingModel),
  (reason) => process.stderr.write('fauve: shopping classification skipped: ' + reason + '\n'),
);
const computerControls = createComputerControls({
  hub: computers,
  store,
  log: (line) => {
    process.stderr.write(`${line}\n`);
  },
});
if (agentRootMoved || restored) {
  note(`agent root: ${store.forgetAgentSessions()} agent session(s) restart fresh`);
}
// Recognize legacy coordinator names before the bundled team is updated.
migrateGolemCapabilities({
  store,
  agentRoots: [acpRoot(process.env), legacyAcpRoot()],
  claudeProjects,
  profilesRoot: listen.profilesRoot,
  log: note,
});
seedTeam(store, () => new Date());
if (store.getBot(tabPilotId) && !store.getBot(tabPilotId)?.templateId)
  ensureTabPilot(store, () => new Date());
const stopSkillSweep = startSkillSweep(
  store,
  () => new Date(),
  (line) => {
    process.stderr.write(`${line}\n`);
  },
);
const browser = createBrowserDriver(
  listen.profilesRoot,
  listen.browserDriver === 'fake'
    ? createMemoryBrowserLauncher()
    : (profile) => launchChromiumPage(profile, { window: listen.browserWindow }),
  undefined,
  listen.browserDriver === 'fake' ? undefined : (profile, url) => launchPlainChrome(profile, url),
);
if (listen.browserDriver === 'fake') {
  process.stderr.write(`fauve: ${simulatedBrowserMessage}\n`);
}
const extensionBrowser = createExtensionBrowser(tabs, (botId) => store.getBot(botId)?.name ?? '');
const golemBrowser = createGolemBrowser({
  playwright: browser,
  extension: extensionBrowser,
  backend: () => store.readSettings().browserBackend ?? 'auto',
});
const mcp = createHostMcpBridge({
  readEnv: () => process.env,
  readStored: () => store.readHostMcpServers(),
  writeStored: (servers) => store.writeHostMcpServers(servers),
});
const agentHost =
  listen.host === '0.0.0.0' || listen.host === '::'
    ? '127.0.0.1'
    : listen.host.includes(':')
      ? `[${listen.host}]`
      : listen.host;
const loginOptions = {
  entries: knownAgents,
  resolve: (command: string) => resolveOnPath(command, agentSearchPath(process.env)),
  root: acpRoot(process.env),
  onSignedIn: () => clearProviderUsageCache(),
};
const acpAccounts = acpLogins(loginOptions);
const logins = combinedLogins([
  agentLogins(loginOptions),
  acpAccounts,
  antigravityLogins(loginOptions),
]);
const prWatchSettings = prWatchConfig(process.env);
const agents = agentCatalog(process.env, acpRoot(process.env), undefined, liveSessions);
const medic = medicHealth(
  path.dirname(listen.dbPath),
  store,
  () => store.readSettings().scheduler ?? process.env.FAUVE_SCHEDULER !== 'off',
  agents,
);
const codeSessions = CodeSessions.open(process.env, acpRoot(process.env), store, note);
const backups = createBackups({
  places,
  automatic: process.env.FAUVE_BACKUPS !== 'off',
  now: () => new Date(),
  log: note,
});
const search = createMessageSearch(listen.dbPath);
const hostUpdater = createHostUpdater({ log: note });
const updateActivity =
  process.env.FAUVE_GATEWAY_AUTO_UPDATE === 'launchd' &&
  process.platform === 'darwin' &&
  process.ppid === 1
    ? new GatewayActivity()
    : undefined;
const calendarBridge = process.platform === 'darwin' ? createCalendarBridge() : undefined;
const stage = createStage();
const server = createGatewayServer({
  backups,
  search,
  medicReport: medic.report,
  store,
  provider,
  codeSessions,
  agents,
  models: agentModelCatalogs(
    knownAgents,
    (command) => resolveOnPath(command, agentSearchPath(process.env)),
    acpRoot(process.env),
    privateConfigEnv,
  ),
  ...(process.platform === 'darwin'
    ? {
        calendarBridge,
        macAutomation: oneAtATime(() => requestMacAutomation()),
        appleAppsServer,
      }
    : {}),
  signIns: agentSignIns({
    entries: knownAgents,
    resolve: (command) => resolveOnPath(command, agentSearchPath(process.env)),
    root: acpRoot(process.env),
    privateEnv: privateConfigEnv,
  }),
  logins,
  hostUpdater,
  updateActivity,
  providerUsage: (fresh) =>
    readProviderUsage(fresh, {
      ...defaultUsageDeps(),
      renewClaude: () => logins.renew('claude'),
      vibeAccount: acpAccounts.vibeAccount,
    }),
  corsOrigin: listen.corsOrigin,
  ids: () => crypto.randomUUID(),
  clock: () => new Date(),
  rateLimitMax: listen.rateLimitMax,
  rateLimitWindowMs: listen.rateLimitWindowMs,
  bodyLimitBytes: listen.bodyLimitBytes,
  sandboxRoot: listen.sandboxRoot,
  workspaceRoot: listen.workspaceRoot,
  sharedRoot: listen.sharedRoot,
  attachmentsRoot: listen.attachmentsRoot,
  profilesRoot: listen.profilesRoot,
  kokoro: createKokoro(listen.voiceRoot),
  voice: createVoice({
    root: listen.voiceRoot,
    load: parakeetLoader(),
    log: (line) => {
      process.stderr.write(`${line}\n`);
    },
  }),
  templateCatalog:
    process.env.FAUVE_TEMPLATE_CATALOG?.trim() ||
    path.join(path.dirname(listen.dbPath), 'templates'),
  acpRoot: acpRoot(process.env),
  screenshotsRoot,
  browser,
  mcp,
  extensionBrowser,
  browserMcp: createBrowserMcp(golemBrowser, `http://${agentHost}:${listen.port}`, undefined, {
    values: (botId) => store.secretValuesFor(botId),
    typable: (botId) => store.formSecretsFor(botId),
  }),
  botsMcp: createBotsMcp(
    `http://${agentHost}:${listen.port}`,
    undefined,
    (botId, query, limit) => store.searchSessionArchive(botId, query, limit),
    guardedLookBack(search.lookBack, {
      shared: (botId) => store.golemShared(botId),
      ownerDevice: (deviceId) => store.memberAccess(deviceId)?.owner === true,
      secretsKeptFrom: (botId) => store.secretsKeptFrom(botId),
    }),
  ),
  pluginsMcp: createPluginsMcp(
    store,
    `http://${agentHost}:${listen.port}`,
    calendarBridge,
    invitationMail,
  ),
  boardPoll: { everyMs: boardPollMs(process.env) },
  boardMcp: createBoardMcp(
    store,
    `http://${agentHost}:${listen.port}`,
    () => crypto.randomUUID(),
    () => new Date(),
    undefined,
    {
      repo: prWatchSettings?.repo,
      onMerged: async (card) => {
        await codeSessions.cleanMergedCard(card.id, note);
        const deps = gatewayTurnDeps(server)?.();
        if (deps && store.getBoard(card.boardId)?.autoRun)
          runReady(deps, card.boardId, null, card.id);
      },
    },
  ),
  stage,
  companionMcp: createCompanionMcp({
    store,
    stage,
    baseUrl: `http://${agentHost}:${listen.port}`,
    ids: () => crypto.randomUUID(),
    now: () => new Date(),
    work: () => gatewayTurnDeps(server)?.() ?? null,
  }),
  computers,
  liveDesktop,
  computerMcp: createComputerMcp(
    computers,
    `http://${agentHost}:${listen.port}`,
    undefined,
    {
      values: (botId) => store.secretValuesFor(botId),
      typable: (botId) => store.formSecretsFor(botId),
    },
    computerControls,
  ),
  computerControls,
  tabs,
  tabMcp: createTabMcp(tabs, `http://${agentHost}:${listen.port}`),
  uiMcp: createUiMcp(`http://${agentHost}:${listen.port}`),
  notify: createPushNotifier(store, {
    subject: process.env.FAUVE_PUSH_SUBJECT?.trim() || 'mailto:fauve@example.com',
    log: (line) => {
      process.stderr.write(`${line}\n`);
    },
  }),
  approvalTimeoutMs: listen.approvalTimeoutMs,
  maxTurnMs: turnLimits.maxMs,
  backgroundJobs: { watchMaxMs: turnLimits.jobWatchMs },
  ...(prWatchSettings === null
    ? {}
    : {
        prWatch: {
          config: prWatchSettings,
          stateFile: path.join(path.dirname(listen.dbPath), 'pr-watch.json'),
        },
      }),
  tmux: { taskPanes: true },
  cloudSessions: { stateFile: path.join(path.dirname(listen.dbPath), 'cloud-sessions.json') },
  token: listen.token,
  trustLoopback: listen.trustLoopback,
  extensionIds: (process.env.FAUVE_EXTENSION_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0),
  webRoot: listen.webRoot,
  tailscale: tailscaleStatus(process.env),
  hostnames: listen.hostnames,
  schedulerMs: 15_000,
  routineLimit: scheduledRoutineLimit(process.env, totalmem()),
  schedulerOn: process.env.FAUVE_SCHEDULER !== 'off',
  autonomousOn: process.env.FAUVE_AUTONOMOUS !== 'off',
  providerFallbackOn: process.env.FAUVE_PROVIDER_FALLBACK !== 'off',
});

const watchOpenCode = (): (() => void) =>
  new OpenCodeRestartWatch({
    read: () => readOpenCodeService(process.env),
    clean: (service) =>
      interruptStaleSessions({
        service,
        root: acpRoot(process.env),
        keep: (sessionId) => liveSessions.has(sessionId),
        directories: openCodeDirectories,
        fetch,
      }),
    log: (line) => process.stderr.write(`fauve: ${line}\n`),
  }).start();

const tlsFront = tlsPem === null ? null : createTlsFront(server, tlsPem);
if (peers === 'private') {
  for (const listener of tlsFront === null ? [server] : [server, tlsFront]) {
    guardPeers(listener, (address) => isPrivatePeer(address, privateNetworks), note);
  }
}
for (const line of exposureNotes({
  host: listen.host,
  port: listen.port,
  tls,
  peers,
  networks: privateNetworks,
})) {
  note(line);
}

const localPort = localApiPort(process.env);
let localApiServer: CloseableServer | null = null;
let stopIndex: (() => Promise<void>) | null = null;
let stopOpenCode: (() => void) | null = null;
const shutdown = createGracefulShutdown({
  servers: () => [server, tlsFront, localApiServer],
  onClose: async () => {
    stopParentWatch?.();
    stopSkillSweep();
    stopOpenCode?.();
    agents.forget?.();
    await Promise.allSettled([
      stopIndex?.() ?? Promise.resolve(),
      search.close(),
      browser.close(),
      backups.settled(),
    ]);
    try {
      store.close();
    } catch {
      // Already closed.
    }
  },
  log: note,
});
triggerShutdown = (reason) => void shutdown(reason);
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

const startLocalApi = (): void => {
  const turnDeps = gatewayTurnDeps(server);
  if (turnDeps === null) {
    return;
  }
  const clash = localApiPortClash(localPort, { plain: listen.port, tls: tls?.port ?? null });
  if (clash !== null) {
    note(clash);
    return;
  }
  let token: string;
  const tokenFile = localApiTokenFile(process.env);
  try {
    token = ensureLocalApiToken(tokenFile);
  } catch (error) {
    note(`local api: no token file at ${tokenFile}: ${(error as Error).message}`);
    return;
  }
  const localApi = createLocalApi({
    updateActivity,
    deps: turnDeps,
    token,
    port: localPort,
    log: note,
    prWatcher: () => gatewayPrWatcher(server),
  });
  localApiServer = localApi.server;
  listenLocalApi(localApi, localPort, note, () => {
    process.stdout.write(`Fauve local API listening on http://127.0.0.1:${localPort}\n`);
  });
  server.on('close', () => {
    localApi.server.close();
  });
};

server.listen(listen.port, listen.host, () => {
  stopIndex = startChatIndex(listen.dbPath, store, note);
  server.once('close', codeSessions.harness.start());
  const checkStorage = () =>
    void medic.check(new Date()).catch(() => note('Medic could not check storage.'));
  checkStorage();
  const storageTimer = setInterval(checkStorage, 86_400_000);
  storageTimer.unref();
  server.once('close', () => clearInterval(storageTimer));
  const firstBackup = setTimeout(() => backups.daily(), 60_000);
  const backupTimer = setInterval(() => backups.daily(), 3_600_000);
  firstBackup.unref();
  backupTimer.unref();
  server.once('close', () => {
    clearTimeout(firstBackup);
    clearInterval(backupTimer);
  });
  stopOpenCode = watchOpenCode();
  const runningSha = readBuildSha();
  if (updateActivity && runningSha) {
    const controller = new AbortController();
    server.once('close', () => controller.abort());
    void hostUpdater.watch({
      runningSha,
      activity: updateActivity,
      signal: controller.signal,
      restart: () => void shutdown('update'),
    });
  }
  startLocalApi();
  process.stdout.write(
    `Fauve gateway listening on http://${listen.host}:${listen.port} (${provider.label ?? provider.id})\n`,
  );
  if (tls !== null && tlsFront !== null) {
    listenTlsFront(tlsFront, tls, note, () => {
      process.stdout.write(`Fauve gateway listening on https://${tls.host}:${tls.port}\n`);
    });
  }
});
