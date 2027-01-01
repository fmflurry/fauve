import { describe, expect, it } from 'vitest';
import {
  parseLocalCommand,
  serverIconMaxLength,
  consumeSseBuffer,
  encodeServerEvent,
  parseAgentList,
  parseAgentVersionList,
  parseAgentSignInList,
  parseAgentLogin,
  parseAgentLoginCodeRequest,
  parseAgentSignInRequest,
  mcpServerView,
  parseMcpServer,
  parseMcpServerFlag,
  parseMcpServerList,
  parseMcpSignInComplete,
  parseMcpSignInRequest,
  parseMcpSignInStart,
  parseModelList,
  parseServerSettings,
  parseUpdateServerSettingsRequest,
  parseAllowRule,
  parseApproval,
  parseApprovalAudit,
  parseApprovalDecisionRequest,
  parseBot,
  parseBotLayoutRequest,
  parseSectionList,
  parseBotDraft,
  parseBotUpdate,
  readBotUpdate,
  parseBrowserStatus,
  parseBrowserInput,
  parseBrowserCopyRequest,
  parseBrowserCopyResult,
  browserCopyMaxLength,
  browserPasteMaxLength,
  parseBrowserFrame,
  parseBrowserTabs,
  parseCreatePairingRequest,
  parseCreateRoutineRequest,
  parseUpdateRoutineRequest,
  parseDevice,
  parseTailscaleStatus,
  parseMcpTool,
  parseHostMcpSave,
  parseHostMcpServerList,
  parseHostMcpStatusList,
  parseRoutine,
  parseRoutineView,
  parseMemoryDocument,
  parseMessageAttachments,
  parseSkill,
  skillBodyMaxLength,
  parseWorkspaceFile,
  parseCreateBotRequest,
  parseUpdateBotRequest,
  parseSendMessageRequest,
  parseMessageAnswer,
  parseOwnerFile,
  parseOwnerFiles,
  ownerAttachmentMaxPerMessage,
  base64Bytes,
  ownerFileBase64MaxLength,
  parseServerEvent,
  protocolVersion,
  attachmentMaxBytes,
  attachmentMaxLabel,
  attachmentMaxPerMessage,
  attachmentAudioMime,
  attachmentVideoMime,
  attachmentFileMime,
  attachmentFileMimes,
  attachmentFileInline,
  attachmentFileExtension,
  ownerFileBodyMaxBytes,
  fileTextMaxLength,
  memoryMaxLength,
  parseFileText,
  parseSaveSkillRequest,
  parseUpdateMemoryRequest,
  messageReactions,
  parseMessageList,
  parseUpdateMessageRequest,
  parseWriteFileRequest,
} from './protocol.js';
import { defaultGolemCapabilities, golemCapabilities } from './golem-capabilities.js';

const nimbus = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
};

const hello = {
  id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  botId: nimbus.id,
  role: 'user' as const,
  content: 'hello fauve',
  createdAt: nimbus.createdAt,
  sourceDeviceId: null,
  screenshotId: null,
};

describe('protocol', () => {
  it('accepts a bot and rejects a blank name', () => {
    expect(protocolVersion).toBe(1);
    expect(parseBot(nimbus)).toEqual({
      success: true,
      data: {
        ...nimbus,
        pinned: false,
        group: null,
        description: null,
        appearance: null,
        agent: null,
        model: null,
        effort: null,
        notificationLevel: 'full',
        notificationGuidance: null,
        providerFallback: null,
        providerFallbacks: null,
        orchestration: null,
        contextCompactAt: null,
        contextAutoCompact: true,
        capabilities: ['bots', 'browser', 'computer', 'board'],
        lastMessage: null,
        unread: false,
        lastMessageAt: null,
        position: 0,
      },
    });
    expect(
      parseBot({
        ...nimbus,
        pinned: true,
        group: '  Family  ',
        description: '  Daily planning  ',
        lastMessage: 'Echo: hello',
        unread: true,
        lastMessageAt: '2026-11-05T17:00:00.000Z',
      }),
    ).toEqual({
      success: true,
      data: {
        ...nimbus,
        pinned: true,
        group: 'Family',
        description: 'Daily planning',
        appearance: null,
        agent: null,
        model: null,
        effort: null,
        notificationLevel: 'full',
        notificationGuidance: null,
        providerFallback: null,
        providerFallbacks: null,
        orchestration: null,
        contextCompactAt: null,
        contextAutoCompact: true,
        capabilities: ['bots', 'browser', 'computer', 'board'],
        lastMessage: 'Echo: hello',
        unread: true,
        lastMessageAt: '2026-11-05T17:00:00.000Z',
        position: 0,
      },
    });
    expect(parseBot({ ...nimbus, name: '   ' }).success).toBe(false);
    expect(parseUpdateBotRequest({ pinned: true, group: 'Tech' })).toEqual({
      success: true,
      data: { pinned: true, group: 'Tech' },
    });
    expect(parseUpdateBotRequest({ description: '  Daily  ' })).toEqual({
      success: true,
      data: { description: 'Daily' },
    });
    expect(parseUpdateBotRequest({ description: null })).toEqual({
      success: true,
      data: { description: null },
    });
    expect(parseUpdateBotRequest({}).success).toBe(false);
    expect(parseUpdateBotRequest({ group: '   ' }).success).toBe(false);
  });

  it("parses a golem's provider fallback: its own choice, or null to follow the server", () => {
    expect(parseBot(nimbus)).toMatchObject({ success: true, data: { providerFallback: null } });
    expect(parseBot({ ...nimbus, providerFallback: false })).toMatchObject({
      success: true,
      data: { providerFallback: false },
    });
    for (const providerFallback of [true, false, null]) {
      expect(parseUpdateBotRequest({ providerFallback })).toEqual({
        success: true,
        data: { providerFallback },
      });
    }
    expect(parseUpdateBotRequest({ providerFallback: 'yes' }).success).toBe(false);
  });

  it("parses a golem's own fallback list: agents, models, and efforts, or null for the server's", () => {
    const list = [
      { agent: 'opencode', model: 'opencode-go/kimi-k2', effort: 'high' },
      { agent: 'codex', model: null, effort: null },
      { agent: 'antigravity', model: 'gemini-4-neon', effort: null },
    ];
    expect(parseUpdateBotRequest({ providerFallbacks: list })).toEqual({
      success: true,
      data: { providerFallbacks: list },
    });
    expect(parseUpdateBotRequest({ providerFallbacks: [] }).success).toBe(true);
    expect(parseUpdateBotRequest({ providerFallbacks: null }).success).toBe(true);
    for (const bad of [
      [{ agent: 'custom', model: null, effort: null }],
      [{ agent: 'claude', model: '--help', effort: null }],
      [{ agent: 'claude', model: null, effort: '-x' }],
      [{ agent: 'claude', model: null }],
      [{ agent: 'claude', model: null, effort: null, command: 'sh' }],
      Array.from({ length: 7 }, () => ({ agent: 'claude', model: null, effort: null })),
    ]) {
      expect(parseUpdateBotRequest({ providerFallbacks: bad }).success).toBe(false);
    }
    expect(
      parseBot({ ...nimbus, providerFallbacks: [{ agent: 'mistral', model: null, effort: null }] }),
    ).toMatchObject({
      success: true,
      data: { providerFallbacks: [{ agent: 'mistral', model: null, effort: null }] },
    });
  });

  it('parses a provider sign-in: its page and the code pasted back', () => {
    expect(
      parseAgentLogin({ url: 'https://claude.com/cai/oauth/authorize?code=true' }).success,
    ).toBe(true);
    expect(parseAgentLogin({ url: 'http://claude.com/login' }).success).toBe(false);
    expect(parseAgentLoginCodeRequest({ code: 'abcdefgh#state123' }).success).toBe(true);
    for (const code of ['short', 'has a space', 'line\nbreak12', 'x'.repeat(2049)]) {
      expect(parseAgentLoginCodeRequest({ code }).success).toBe(false);
    }
    expect(parseAgentLoginCodeRequest({ code: 'abcdefgh', extra: 1 }).success).toBe(false);
  });

  it("parses a golem's built-in capabilities, old and new gateways alike", () => {
    expect(
      parseBot({ ...nimbus, capabilities: ['board', 'bots', 'future', 'bots'] }),
    ).toMatchObject({
      success: true,
      data: { capabilities: ['bots', 'board'] },
    });
    expect(parseBot({ ...nimbus, capabilities: [] })).toMatchObject({
      success: true,
      data: { capabilities: [] },
    });
    expect(parseBot({ ...nimbus, capabilities: 'all' })).toMatchObject({
      success: true,
      data: { capabilities: [...golemCapabilities] },
    });
    expect(parseUpdateBotRequest({ capabilities: ['board', 'tab', 'bots'] })).toEqual({
      success: true,
      data: { capabilities: ['bots', 'board'] },
    });
    expect(parseBot({ ...nimbus, capabilities: ['tab', 'bots'] })).toMatchObject({
      success: true,
      data: { capabilities: ['bots'] },
    });
    expect(parseUpdateBotRequest({ capabilities: [] })).toEqual({
      success: true,
      data: { capabilities: [] },
    });
    expect(parseUpdateBotRequest({ capabilities: ['shell'] }).success).toBe(false);
    expect(defaultGolemCapabilities).toEqual(['bots']);
  });

  it("parses a golem's notification level and the owner's guidance for it", () => {
    expect(
      parseBot({ ...nimbus, notificationLevel: 'sparse', notificationGuidance: 'Only failures' }),
    ).toMatchObject({
      success: true,
      data: { notificationLevel: 'sparse', notificationGuidance: 'Only failures' },
    });
    expect(
      parseUpdateBotRequest({ notificationLevel: 'none', notificationGuidance: '  Urgent only  ' }),
    ).toEqual({
      success: true,
      data: { notificationLevel: 'none', notificationGuidance: 'Urgent only' },
    });
    expect(parseUpdateBotRequest({ notificationGuidance: null })).toEqual({
      success: true,
      data: { notificationGuidance: null },
    });
    expect(parseUpdateBotRequest({ notificationLevel: 'loud' }).success).toBe(false);
    expect(parseBot({ ...nimbus, notificationLevel: 'loud' })).toMatchObject({
      success: true,
      data: { notificationLevel: 'full' },
    });
    expect(parseUpdateBotRequest({ notificationGuidance: '   ' }).success).toBe(false);
    expect(parseUpdateBotRequest({ notificationGuidance: 'x'.repeat(501) }).success).toBe(false);
    const rightToLeftOverride = String.fromCharCode(0x202e);
    const zeroWidthSpace = String.fromCharCode(0x200b);
    expect(
      parseUpdateBotRequest({ notificationGuidance: `Only ${rightToLeftOverride}failures` })
        .success,
    ).toBe(false);
    expect(parseUpdateBotRequest({ notificationGuidance: `a${zeroWidthSpace}b` }).success).toBe(
      false,
    );
    expect(
      parseUpdateBotRequest({ notificationGuidance: `a${String.fromCodePoint(0xe0100)}b` }).success,
    ).toBe(false);
    expect(
      parseUpdateBotRequest({ notificationGuidance: 'Payments ❤️\n\tand deploys' }).success,
    ).toBe(true);
  });

  it('drops an unknown field on a server response so an older client still parses it', () => {
    const look = {
      shape: 'peak',
      color: '#a77b5c',
      moss: '#6f9e3a',
      eyes: '#ff9a3c',
      sprout: 'leaf',
    };
    const parsed = parseBot({ ...nimbus, mood: 'sunny', appearance: { ...look, hat: 'top' } });
    expect(parsed.success).toBe(true);
    expect(parsed.success && 'mood' in parsed.data).toBe(false);
    expect(parsed.success && parsed.data.appearance).toEqual(look);
    const agents = parseAgentList({
      agents: [{ id: 'claude', label: 'Claude', installed: true, installHint: null, version: '2' }],
      source: 'host',
    });
    expect(agents).toEqual({
      success: true,
      data: { agents: [{ id: 'claude', label: 'Claude', installed: true, installHint: null }] },
    });
    const event = parseServerEvent({
      type: 'chat.ack',
      requestId: 'r1',
      userMessage: { ...hello, edited: false },
      at: 1,
    });
    expect(event).toEqual({
      success: true,
      data: { type: 'chat.ack', requestId: 'r1', userMessage: hello },
    });
  });

  it('still rejects an unknown field on a request the server parses', () => {
    expect(parseUpdateBotRequest({ pinned: true, extra: true }).success).toBe(false);
    expect(
      parseUpdateBotRequest({
        appearance: {
          shape: 'peak',
          color: '#a77b5c',
          moss: '#6f9e3a',
          eyes: '#ff9a3c',
          sprout: 'leaf',
          hat: 'top',
        },
      }).success,
    ).toBe(false);
    expect(parseCreateBotRequest({ name: 'Atlas', extra: true }).success).toBe(false);
    expect(parseSendMessageRequest({ content: 'hi', extra: true }).success).toBe(false);
    expect(
      parseCreateRoutineRequest({ name: 'r', kind: 'webhook', prompt: 'p', extra: 1 }).success,
    ).toBe(false);
    expect(parseCreatePairingRequest({ name: 'Phone', platform: 'ios', extra: 1 }).success).toBe(
      false,
    );
  });

  it('accepts a bot name and a mascot look in an update and rejects a bad look', () => {
    const look = {
      shape: 'peak',
      color: '#A77B5C',
      moss: '#6f9e3a',
      eyes: '#ff9a3c',
      sprout: 'crystal',
    };
    expect(parseUpdateBotRequest({ name: '  Atlas  ', appearance: look })).toEqual({
      success: true,
      data: { name: 'Atlas', appearance: { ...look, color: '#a77b5c' } },
    });
    expect(parseUpdateBotRequest({ appearance: null })).toEqual({
      success: true,
      data: { appearance: null },
    });
    expect(parseBot({ ...nimbus, appearance: look }).success).toBe(true);
    expect(parseUpdateBotRequest({ name: '   ' }).success).toBe(false);
    expect(parseUpdateBotRequest({ appearance: { ...look, shape: 'cube' } }).success).toBe(false);
    expect(parseUpdateBotRequest({ appearance: { ...look, color: 'red' } }).success).toBe(false);
    expect(parseUpdateBotRequest({ appearance: { ...look, sprout: undefined } }).success).toBe(
      false,
    );
  });

  it('accepts an agent id or null on a bot and in an update and rejects a bad id', () => {
    expect(parseBot({ ...nimbus, agent: 'claude' }).success).toBe(true);
    expect(parseUpdateBotRequest({ agent: 'claude' })).toEqual({
      success: true,
      data: { agent: 'claude' },
    });
    expect(parseUpdateBotRequest({ agent: null })).toEqual({
      success: true,
      data: { agent: null },
    });
    expect(parseUpdateBotRequest({ agent: '/bin/sh' }).success).toBe(false);
    expect(parseUpdateBotRequest({ agent: '' }).success).toBe(false);
    expect(
      parseAgentList({
        agents: [
          { id: 'claude', label: 'Claude Code', installed: false, installHint: 'npm i -g x' },
        ],
      }),
    ).toEqual({
      success: true,
      data: {
        agents: [
          { id: 'claude', label: 'Claude Code', installed: false, installHint: 'npm i -g x' },
        ],
      },
    });
    expect(
      parseAgentList({ agents: [{ id: 'x', label: 'X', installed: true, command: 'x' }] }).success,
    ).toBe(false);
  });

  it('accepts agent versions, null when unknown, and rejects text that is not a version', () => {
    const versions = [
      { id: 'claude', version: '0.31.2', latest: '0.32.0-beta.1' },
      { id: 'codex', version: null, latest: null },
    ];
    expect(parseAgentVersionList({ versions })).toEqual({ success: true, data: { versions } });
    expect(
      parseAgentVersionList({ versions: [{ id: 'claude', version: 'latest', latest: null }] })
        .success,
    ).toBe(false);
    expect(
      parseAgentVersionList({ versions: [{ id: 'claude', version: '1.0.0 <b>', latest: null }] })
        .success,
    ).toBe(false);
  });

  it('trims a create-bot name and a chat message and rejects empty text', () => {
    expect(parseCreateBotRequest({ name: '  Nimbus  ' })).toEqual({
      success: true,
      data: { name: 'Nimbus' },
    });
    expect(parseCreateBotRequest({ name: 'Nimbus', description: '  Daily  ' })).toEqual({
      success: true,
      data: { name: 'Nimbus', description: 'Daily' },
    });
    expect(parseCreateBotRequest({ name: 'Nimbus', description: 'x'.repeat(81) }).success).toBe(
      false,
    );
    expect(parseCreateBotRequest({ name: '' }).success).toBe(false);
    expect(parseCreateBotRequest({ name: 'x'.repeat(81) }).success).toBe(false);
    expect(parseSendMessageRequest({ content: '  hello fauve  ' })).toEqual({
      success: true,
      data: { content: 'hello fauve' },
    });
    expect(parseSendMessageRequest({ content: '   ' }).success).toBe(false);
    expect(parseSendMessageRequest({ content: 'x'.repeat(8001) }).success).toBe(false);
  });

  it('takes one owner file with a clean name, a MIME type, and at most 50 MB of base64', () => {
    const file = { name: ' notes.pdf ', mimeType: 'application/pdf', dataBase64: 'JVBERi0=' };
    expect(parseSendMessageRequest({ content: 'File', attachment: file })).toEqual({
      success: true,
      data: { content: 'File', attachment: { ...file, name: 'notes.pdf' } },
    });
    expect(parseOwnerFile(file).success).toBe(true);
    expect(parseSendMessageRequest({ content: 'Image', screenshotPng: 'iVBORw0=' }).success).toBe(
      true,
    );
    expect(
      parseSendMessageRequest({ content: 'x', screenshotPng: 'iVBORw0=', attachment: file })
        .success,
    ).toBe(false);
    for (const name of ['', '   ', 'x'.repeat(81), '../etc/passwd', 'a/b', 'a\\b', '..', 'a\nb']) {
      expect(parseOwnerFile({ ...file, name }).success, name).toBe(false);
    }
    expect(parseOwnerFile({ ...file, name: 'x'.repeat(80) }).success).toBe(true);
    expect(parseOwnerFile({ ...file, mimeType: '' }).success).toBe(false);
    expect(parseOwnerFile({ ...file, mimeType: 'text/html; charset=utf-8' }).success).toBe(false);
    expect(parseOwnerFile({ ...file, dataBase64: '' }).success).toBe(false);
    expect(parseOwnerFile({ ...file, dataBase64: 'not base64!' }).success).toBe(false);
    expect(parseOwnerFile({ ...file, dataBase64: 'abc' }).success).toBe(false);
    expect(parseOwnerFile({ ...file, extra: 1 }).success).toBe(false);
    const max = 'A'.repeat(ownerFileBase64MaxLength - 4) + 'AAA=';
    expect(base64Bytes(max)).toBe(50 * 1024 * 1024);
    expect(parseOwnerFile({ ...file, dataBase64: max }).success).toBe(true);
    const over = 'A'.repeat(ownerFileBase64MaxLength);
    expect(base64Bytes(over)).toBe(50 * 1024 * 1024 + 1);
    expect(parseOwnerFile({ ...file, dataBase64: over }).success).toBe(false);
    expect(ownerFileBodyMaxBytes).toBeGreaterThan(ownerFileBase64MaxLength + 64 * 1024);
  });

  it('takes several owner files in one message, at most 10 and 50 MB in all (ADR 0225)', () => {
    const one = { name: 'image.png', mimeType: 'image/png', dataBase64: 'iVBORw0=' };
    const two = { name: 'image-2.png', mimeType: 'image/png', dataBase64: 'iVBORw0=' };
    const pdf = { name: 'notes.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0=' };
    expect(parseSendMessageRequest({ content: 'Look', attachments: [one, two, pdf] })).toEqual({
      success: true,
      data: { content: 'Look', attachments: [one, two, pdf] },
    });
    expect(parseOwnerFiles([one, two]).success).toBe(true);
    expect(parseOwnerFiles([]).success).toBe(false);
    const ten = Array.from({ length: ownerAttachmentMaxPerMessage }, () => one);
    expect(parseOwnerFiles(ten).success).toBe(true);
    expect(parseOwnerFiles([...ten, one]).success).toBe(false);
    const thirty = 'A'.repeat(Math.ceil((30 * 1024 * 1024) / 3) * 4);
    expect(parseOwnerFiles([{ ...pdf, dataBase64: thirty }]).success).toBe(true);
    expect(
      parseOwnerFiles([
        { ...pdf, dataBase64: thirty },
        { ...pdf, name: 'b.pdf', dataBase64: thirty },
      ]).success,
    ).toBe(false);
    expect(
      parseSendMessageRequest({ content: 'x', attachment: pdf, attachments: [one] }).success,
    ).toBe(false);
    expect(
      parseSendMessageRequest({ content: 'x', screenshotPng: 'iVBORw0=', attachments: [one] })
        .success,
    ).toBe(false);
  });

  it('holds one attachment limit of 50 MB: a 49 MB file fits, a 51 MB one does not', () => {
    const megabyte = 1024 * 1024;
    expect(attachmentMaxBytes).toBe(50 * megabyte);
    expect(attachmentMaxLabel).toBe('50 MB');
    const attachment = {
      id: 'cccccccc-dddd-4eee-8fff-000000000000',
      token: '00000000000000000000000000000001',
      name: 'demo.mp4',
      kind: 'file' as const,
    };
    expect(parseMessageAttachments([{ ...attachment, size: 49 * megabyte }]).success).toBe(true);
    expect(parseMessageAttachments([{ ...attachment, size: 51 * megabyte }]).success).toBe(false);
  });

  it('names the video type of an mp4, a webm, or a mov file, and nothing else', () => {
    expect(attachmentVideoMime('demo.mp4')).toBe('video/mp4');
    expect(attachmentVideoMime('DEMO.M4V')).toBe('video/mp4');
    expect(attachmentVideoMime('talk.webm')).toBe('video/webm');
    expect(attachmentVideoMime('Slides recording.mov')).toBe('video/quicktime');
    expect(attachmentVideoMime('notes.pdf')).toBeNull();
    expect(attachmentVideoMime('mp4')).toBeNull();
    expect(attachmentVideoMime('clip.mp4.exe')).toBeNull();
  });

  it('names the sound a chat file plays as, by its name (ADR 0265)', () => {
    expect(attachmentAudioMime('briefing-2026-12-09.mp3')).toBe('audio/mpeg');
    expect(attachmentAudioMime('MEMO.M4A')).toBe('audio/mp4');
    expect(attachmentAudioMime('take one.wav')).toBe('audio/wav');
    expect(attachmentAudioMime('call.ogg')).toBe('audio/ogg');
    expect(attachmentAudioMime('demo.mp4')).toBeNull();
    expect(attachmentAudioMime('mp3')).toBeNull();
    expect(attachmentAudioMime('song.mp3.exe')).toBeNull();
    expect(attachmentFileMime('briefing.mp3')).toBe('audio/mpeg');
  });

  it('types a plain file by its listed extension, and leaves any other as plain bytes', () => {
    expect(attachmentFileMime('report.pdf')).toBe('application/pdf');
    expect(attachmentFileMime(' Notes.MD ')).toBe('text/markdown');
    expect(attachmentFileMime('deck.pptx')).toBe(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
    expect(attachmentFileMime('demo.mov')).toBe('video/quicktime');
    for (const name of [
      'page.html',
      'run.command',
      'setup.exe',
      'tool.sh',
      'x.js',
      'pdf',
      'a.pdf.',
    ]) {
      expect(attachmentFileMime(name)).toBeNull();
    }
    expect(attachmentFileMimes.has('application/pdf')).toBe(true);
    expect(attachmentFileMimes.has('text/html')).toBe(false);
  });

  it('lets a tab show a pdf, text, or media, and downloads an office file', () => {
    expect(attachmentFileInline('application/pdf')).toBe(true);
    expect(attachmentFileInline('text/plain')).toBe(true);
    expect(attachmentFileInline('video/mp4')).toBe(true);
    expect(attachmentFileInline('application/zip')).toBe(false);
    expect(attachmentFileInline('application/octet-stream')).toBe(false);
  });

  it('names the extension a labelled file is saved with', () => {
    expect(attachmentFileExtension('application/pdf')).toBe('pdf');
    expect(attachmentFileExtension('text/plain; charset=utf-8')).toBe('txt');
    expect(attachmentFileExtension('video/mp4')).toBe('mp4');
    expect(attachmentFileExtension('application/octet-stream')).toBeNull();
  });

  it('carries a message attachment list, and refuses an unknown kind or too many files', () => {
    const attachment = {
      id: 'cccccccc-dddd-4eee-8fff-000000000000',
      token: '00000000000000000000000000000001',
      name: 'report.html',
      kind: 'html' as const,
      size: 2048,
    };
    const message = { ...hello, role: 'assistant' as const, attachments: [attachment] };
    expect(parseServerEvent({ type: 'chat.message', requestId: 'req-1', message })).toEqual({
      success: true,
      data: { type: 'chat.message', requestId: 'req-1', message },
    });
    expect(parseMessageAttachments([attachment])).toEqual({
      success: true,
      data: [attachment],
    });
    expect(parseMessageAttachments([]).success).toBe(false);
    expect(parseMessageAttachments([{ ...attachment, kind: 'script' }]).success).toBe(false);
    expect(parseMessageAttachments([{ ...attachment, token: 'ABC' }]).success).toBe(false);
    expect(parseMessageAttachments([{ ...attachment, size: attachmentMaxBytes + 1 }]).success).toBe(
      false,
    );
    const owners = Array.from({ length: ownerAttachmentMaxPerMessage }, () => attachment);
    expect(ownerAttachmentMaxPerMessage).toBeGreaterThan(attachmentMaxPerMessage);
    expect(parseMessageAttachments(owners).success).toBe(true);
    expect(parseMessageAttachments([...owners, attachment]).success).toBe(false);
  });

  it('accepts a chat.status with or without a known kind, and refuses an unknown kind', () => {
    const status = { type: 'chat.status', requestId: 'req-1', status: 'Reading notes.md' };
    expect(parseServerEvent(status).success).toBe(true);
    expect(parseServerEvent({ ...status, kind: 'tool' }).success).toBe(true);
    expect(parseServerEvent({ ...status, kind: 'other' }).success).toBe(false);
  });

  it('round-trips each known server event through SSE and holds back a partial frame', () => {
    const events = [
      { type: 'chat.ack' as const, requestId: 'req-1', userMessage: hello },
      { type: 'chat.delta' as const, requestId: 'req-1', delta: 'Echo: ' },
      { type: 'chat.status' as const, requestId: 'req-1', status: 'Working through it' },
      {
        type: 'chat.status' as const,
        requestId: 'req-1',
        status: 'Vérification du statut',
        kind: 'intent' as const,
      },
      {
        type: 'chat.done' as const,
        requestId: 'req-1',
        assistantMessage: { ...hello, role: 'assistant' as const, content: 'Echo: hello fauve' },
      },
      {
        type: 'chat.message' as const,
        requestId: 'req-1',
        message: { ...hello, role: 'assistant' as const, content: 'First part.' },
      },
      { type: 'chat.error' as const, requestId: 'req-1', message: 'Bot not found' },
      {
        type: 'chat.error' as const,
        requestId: 'req-1',
        message: 'Mistral Vibe is not signed in on the host.',
        agent: 'vibe',
      },
    ];

    for (const event of events) {
      const frame = encodeServerEvent(event);
      const splitAt = Math.max(1, Math.floor(frame.length / 2));
      const first = consumeSseBuffer(frame.slice(0, splitAt));
      expect(first.events).toEqual([]);
      const second = consumeSseBuffer(first.rest + frame.slice(splitAt));
      expect(second.events).toEqual([event]);
      expect(second.rest).toBe('');
      expect(parseServerEvent(event)).toEqual({ success: true, data: event });
    }
  });

  it('rejects an unknown server event type, and the SSE reader skips it', () => {
    expect(parseServerEvent({ type: 'chat.nope', requestId: 'req-1' }).success).toBe(false);
    const delta = { type: 'chat.delta' as const, requestId: 'req-1', delta: 'hi' };
    const frames =
      encodeServerEvent({ type: 'chat.nope', requestId: 'req-1' } as never) +
      encodeServerEvent(delta);
    expect(consumeSseBuffer(frames).events).toEqual([delta]);
    expect(() =>
      consumeSseBuffer(encodeServerEvent({ type: 'chat.delta', requestId: '' } as never)),
    ).toThrow();
  });

  it('ignores SSE heartbeat comments between events', () => {
    const delta = { type: 'chat.delta' as const, requestId: 'req-1', delta: 'hi' };
    const frames = `: keepalive\n\n${encodeServerEvent(delta)}: keepalive\n\n`;
    expect(consumeSseBuffer(frames).events).toEqual([delta]);
    expect(consumeSseBuffer(': keepalive\n\n')).toEqual({ events: [], rest: '' });
  });

  it('parses CRLF-delimited SSE frames across split chunks', () => {
    const delta = { type: 'chat.delta' as const, requestId: 'req-1', delta: 'hello' };
    const crlf = encodeServerEvent(delta).replace(/\n/g, '\r\n');
    const first = consumeSseBuffer(crlf.slice(0, -1));
    expect(first.events).toEqual([]);
    const second = consumeSseBuffer(first.rest + crlf.slice(-1));
    expect(second).toEqual({ events: [delta], rest: '' });
  });

  it('accepts a pending approval and the three decisions', () => {
    const approval = {
      id: 'cccccccc-dddd-4eee-8fff-111111111111',
      botId: nimbus.id,
      action: 'write_file',
      riskLevel: 'high' as const,
      argsSummary: 'write_file hello.txt (2 bytes)',
      status: 'pending' as const,
      createdAt: nimbus.createdAt,
      expiresAt: '2026-11-03T21:01:00.000Z',
      decidedAt: null,
    };
    expect(parseApproval(approval)).toEqual({ success: true, data: approval });
    expect(
      parseApproval({ ...approval, status: 'approved', decidedAt: approval.expiresAt }),
    ).toEqual({
      success: true,
      data: { ...approval, status: 'approved', decidedAt: approval.expiresAt },
    });
    expect(parseApproval({ ...approval, action: 'Write' }).success).toBe(false);
    expect(parseApproval({ ...approval, action: 'mcp:pi.echo' }).success).toBe(true);
    expect(parseApproval({ ...approval, action: 'mcp:pi.echo.extra' }).success).toBe(false);
    expect(parseApproval({ ...approval, riskLevel: 'critical' }).success).toBe(false);
    expect(parseApproval({ ...approval, argsSummary: '   ' }).success).toBe(false);
    expect(parseApproval({ ...approval, extra: true })).toEqual({ success: true, data: approval });
    for (const decision of ['approve_once', 'deny', 'always_allow'] as const) {
      expect(parseApprovalDecisionRequest({ decision })).toEqual({
        success: true,
        data: { decision },
      });
    }
    expect(parseApprovalDecisionRequest({ decision: 'later' }).success).toBe(false);
    expect(parseApprovalDecisionRequest({ decision: 'deny', extra: true }).success).toBe(false);
  });

  it('accepts an allow rule and an audit row', () => {
    const rule = {
      id: 'dddddddd-eeee-4fff-8000-222222222222',
      botId: nimbus.id,
      action: 'write_file',
      createdAt: nimbus.createdAt,
    };
    const audit = {
      id: 'eeeeeeee-ffff-4000-8000-333333333333',
      approvalId: 'cccccccc-dddd-4eee-8fff-111111111111',
      botId: nimbus.id,
      kind: 'requested' as const,
      detail: 'write_file hello.txt (2 bytes)',
      createdAt: nimbus.createdAt,
    };
    expect(parseAllowRule(rule)).toEqual({ success: true, data: rule });
    expect(parseAllowRule({ ...rule, action: '../x' }).success).toBe(false);
    expect(parseApprovalAudit(audit)).toEqual({ success: true, data: audit });
    expect(parseApprovalAudit({ ...audit, kind: 'nope' }).success).toBe(false);
  });

  it('round-trips an approval.required event', () => {
    const approval = {
      id: 'cccccccc-dddd-4eee-8fff-111111111111',
      botId: nimbus.id,
      action: 'write_file',
      riskLevel: 'high' as const,
      argsSummary: 'write_file hello.txt (2 bytes)',
      status: 'pending' as const,
      createdAt: nimbus.createdAt,
      expiresAt: '2026-11-03T21:01:00.000Z',
      decidedAt: null,
    };
    const event = { type: 'approval.required' as const, requestId: 'req-1', approval };
    const frame = encodeServerEvent(event);
    const splitAt = Math.max(1, Math.floor(frame.length / 2));
    const first = consumeSseBuffer(frame.slice(0, splitAt));
    expect(first.events).toEqual([]);
    const second = consumeSseBuffer(first.rest + frame.slice(splitAt));
    expect(second.events).toEqual([event]);
    expect(parseServerEvent(event)).toEqual({ success: true, data: event });
  });

  it('round-trips an approval.settled event and rejects pending', () => {
    for (const status of ['approved', 'denied', 'expired'] as const) {
      const event = {
        type: 'approval.settled' as const,
        requestId: 'req-1',
        approvalId: 'cccccccc-dddd-4eee-8fff-111111111111',
        botId: nimbus.id,
        status,
        decidedAt: '2026-11-03T21:00:30.000Z',
      };
      const frame = encodeServerEvent(event);
      expect(consumeSseBuffer(frame).events).toEqual([event]);
      expect(parseServerEvent(event)).toEqual({ success: true, data: event });
    }
    expect(
      parseServerEvent({
        type: 'approval.settled',
        requestId: 'req-1',
        approvalId: 'cccccccc-dddd-4eee-8fff-111111111111',
        botId: nimbus.id,
        status: 'pending',
        decidedAt: '2026-11-03T21:00:30.000Z',
      }).success,
    ).toBe(false);
  });

  it('accepts workspace files, memory, skills, MCP tools, and browser status', () => {
    const file = { path: 'notes/hello.txt', bytes: 11 };
    const memory = { botId: nimbus.id, text: 'the port is 4937', updatedAt: nimbus.createdAt };
    const skill = { name: 'greet', body: 'Say hello.' };
    const tool = { server: 'echo', name: 'echo', description: 'Echo text' };
    const browser = {
      botId: nimbus.id,
      phase: 'running' as const,
      profilePath: '/tmp/fauve/profiles/' + nimbus.id,
      lastUrl: 'https://example.com/',
    };
    expect(parseWorkspaceFile(file)).toEqual({ success: true, data: file });
    expect(parseWorkspaceFile({ ...file, path: '' }).success).toBe(false);
    expect(parseMemoryDocument(memory)).toEqual({ success: true, data: memory });
    expect(parseMemoryDocument({ ...memory, readsSharedMemory: true })).toEqual({
      success: true,
      data: { ...memory, readsSharedMemory: true },
    });
    expect(parseMemoryDocument({ ...memory, text: '', updatedAt: null })).toEqual({
      success: true,
      data: { ...memory, text: '', updatedAt: null },
    });
    expect(parseSkill(skill)).toEqual({ success: true, data: skill });
    expect(parseSkill({ ...skill, name: 'Greet' }).success).toBe(false);
    expect(parseSkill({ ...skill, body: '' }).success).toBe(false);
    expect(parseSkill({ ...skill, body: 'x'.repeat(skillBodyMaxLength + 1) }).success).toBe(true);
    expect(parseSaveSkillRequest({ body: 'x'.repeat(skillBodyMaxLength + 1) }).success).toBe(false);
    const used = { ...skill, uses: 3, lastUsedAt: '2026-11-17T10:00:00.000Z' };
    expect(parseSkill(used)).toEqual({ success: true, data: used });
    expect(parseSkill({ ...used, uses: 0 }).success).toBe(false);
    expect(parseSkill({ ...used, lastUsedAt: 'yesterday' }).success).toBe(false);
    expect(parseMcpTool(tool)).toEqual({ success: true, data: tool });
    expect(parseMcpTool({ ...tool, name: 'echo tool' }).success).toBe(false);
    const pi = {
      name: 'pi',
      transport: 'http' as const,
      url: 'http://pi.tailnet.ts.net:8080/mcp',
      tokenEnv: 'FAUVE_MCP_TOKEN_PI',
    };
    expect(parseHostMcpSave({ servers: [pi] })).toEqual({ success: true, data: { servers: [pi] } });
    expect(parseHostMcpSave({ servers: [{ ...pi, token: 'secret' }] }).success).toBe(false);
    expect(parseHostMcpServerList([{ name: 'echo', transport: 'stdio', command: 'node' }])).toEqual(
      {
        success: true,
        data: [{ name: 'echo', transport: 'stdio', command: 'node', args: [] }],
      },
    );
    expect(
      parseHostMcpStatusList({
        servers: [
          {
            name: 'pi',
            transport: 'http',
            target: pi.url,
            state: 'up',
            detail: '',
            source: 'settings',
            tokenEnv: 'FAUVE_MCP_TOKEN_PI',
          },
        ],
      }).success,
    ).toBe(true);
    expect(parseBrowserStatus(browser)).toEqual({ success: true, data: browser });
    expect(parseBrowserStatus({ ...browser, phase: 'open' }).success).toBe(false);
    expect(parseBrowserStatus({ ...browser, phase: 'signing_in' }).success).toBe(true);
    expect(parseBrowserStatus({ ...browser, lastUrl: null })).toEqual({
      success: true,
      data: { ...browser, lastUrl: null },
    });
    expect(parseBrowserStatus({ ...browser, lastUrl: 'x'.repeat(4001) })).toEqual({
      success: true,
      data: { ...browser, lastUrl: null },
    });
    for (const input of [
      { kind: 'back' as const },
      { kind: 'forward' as const },
      { kind: 'reload' as const },
      { kind: 'viewport' as const, width: 1440, height: 900 },
      { kind: 'tab-open' as const },
      { kind: 'tab-open' as const, url: 'https://example.com/login' },
      { kind: 'tab-select' as const, tabId: 'tab-2' },
      { kind: 'tab-close' as const, tabId: 'tab-2' },
      { kind: 'click' as const, x: 0.1, y: 0.2, tabId: 'tab-1' },
      { kind: 'text' as const, text: 'hello', tabId: 'tab-1' },
      { kind: 'navigate' as const, url: 'https://example.com/', tabId: 'tab-2' },
    ]) {
      expect(parseBrowserInput(input)).toEqual({ success: true, data: input });
    }
    for (const input of [
      { kind: 'viewport', width: 200, height: 900 },
      { kind: 'viewport', width: 1440, height: 100 },
      { kind: 'viewport', width: 1440.5, height: 900 },
      { kind: 'viewport', width: 3000, height: 900 },
      { kind: 'viewport', width: 1440, height: 900, tabId: 'tab-1' },
      { kind: 'reload', extra: true },
      { kind: 'Stop' },
      { kind: 'tab-open', url: 'x'.repeat(2001) },
      { kind: 'tab-select', tabId: '' },
      { kind: 'tab-select', tabId: 'x'.repeat(41) },
      { kind: 'tab-close', tabId: 7 },
      { kind: 'key', key: 'Enter', tabId: '' },
    ]) {
      expect(parseBrowserInput(input).success, JSON.stringify(input)).toBe(false);
    }
    const frame = {
      type: 'browser.frame' as const,
      jpeg: 'QUJD',
      url: 'https://example.com/',
      tabId: 'tab-1',
    };
    expect(parseBrowserFrame(frame)).toEqual({ success: true, data: frame });
    expect(parseBrowserFrame({ type: 'browser.frame', jpeg: 'QUJD' })).toEqual({
      success: true,
      data: { type: 'browser.frame', jpeg: 'QUJD' },
    });
    expect(parseBrowserFrame({ ...frame, tabId: 7 })).toEqual({
      success: true,
      data: { type: 'browser.frame', jpeg: 'QUJD', url: 'https://example.com/' },
    });
    const tabs = {
      type: 'browser.tabs' as const,
      tabs: [
        { id: 'tab-1', title: 'Happening now', url: 'https://x.com/i/flow/login' },
        { id: 'tab-2', title: 'Sign in - Google Accounts', url: 'https://accounts.google.com/' },
      ],
      activeId: 'tab-2',
    };
    expect(parseBrowserTabs(tabs)).toEqual({ success: true, data: tabs });
    expect(parseBrowserTabs({ type: 'browser.tabs', tabs: [], activeId: null })).toEqual({
      success: true,
      data: { type: 'browser.tabs', tabs: [], activeId: null },
    });
    expect(
      parseBrowserTabs({
        ...tabs,
        tabs: [{ id: 'tab-1', title: 7, url: 'x'.repeat(4100) }],
        activeId: 'tab-1',
      }),
    ).toEqual({
      success: true,
      data: {
        type: 'browser.tabs',
        tabs: [{ id: 'tab-1', title: '', url: '' }],
        activeId: 'tab-1',
      },
    });
    for (const bad of [
      { type: 'browser.tabs', tabs: 'nope', activeId: null },
      { type: 'browser.tabs', tabs: [{ title: 'no id', url: '' }], activeId: null },
      { type: 'browser.tabs', tabs: [], activeId: 7 },
      {
        type: 'browser.tabs',
        tabs: Array.from({ length: 21 }, (_, index) => ({
          id: `tab-${index + 1}`,
          title: '',
          url: '',
        })),
        activeId: 'tab-1',
      },
    ]) {
      expect(parseBrowserTabs(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(parseBrowserFrame({ ...frame, url: 'x'.repeat(4100) })).toEqual({
      success: true,
      data: { type: 'browser.frame', jpeg: 'QUJD', tabId: 'tab-1' },
    });
    expect(parseBrowserFrame({ ...frame, url: 7 })).toEqual({
      success: true,
      data: { type: 'browser.frame', jpeg: 'QUJD', tabId: 'tab-1' },
    });
    const routine = {
      id: '11111111-2222-4333-8444-555555555555',
      botId: nimbus.id,
      name: 'Hourly',
      kind: 'cron' as const,
      schedule: '0 * * * *',
      prompt: 'check the port',
      quiet: true,
      hookPath: null,
      createdAt: nimbus.createdAt,
      nextRunAt: '2026-11-04T13:00:00.000Z',
    };
    expect(parseRoutine(routine)).toEqual({ success: true, data: routine });
    expect(parseRoutine({ ...routine, kind: 'timer' }).success).toBe(false);
    const run = {
      id: '22222222-3333-4444-8555-666666666666',
      routineId: routine.id,
      startedAt: '2026-11-04T12:00:00.000Z',
      finishedAt: '2026-11-04T12:00:09.000Z',
      result: 'quiet' as const,
      output: 'Checked the port.\nNO_REPLY',
    };
    expect(parseRoutineView({ ...routine, runs: [run] })).toEqual({
      success: true,
      data: { ...routine, runs: [run] },
    });
    expect(parseRoutineView({ ...routine, runs: [{ ...run, result: 'skipped' }] }).success).toBe(
      false,
    );
    expect(
      parseCreateRoutineRequest({
        name: 'Ping',
        kind: 'webhook',
        prompt: 'hello hook',
      }),
    ).toEqual({
      success: true,
      data: { name: 'Ping', kind: 'webhook', prompt: 'hello hook' },
    });
  });

  it('takes a routine edit with at least one field, trimmed', () => {
    expect(parseUpdateRoutineRequest({ prompt: '  check the mail  ', quiet: false })).toEqual({
      success: true,
      data: { prompt: 'check the mail', quiet: false },
    });
    expect(parseUpdateRoutineRequest({ schedule: '0 9 * * *' }).success).toBe(true);
    expect(parseUpdateRoutineRequest({}).success).toBe(false);
    expect(parseUpdateRoutineRequest({ prompt: '   ' }).success).toBe(false);
    expect(parseUpdateRoutineRequest({ kind: 'webhook' }).success).toBe(false);
    expect(parseUpdateRoutineRequest({ prompt: 'x'.repeat(2001) }).success).toBe(false);
  });

  it('accepts a device and a tailscale status without a secret', () => {
    const device = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Host',
      platform: 'host' as const,
      role: 'node' as const,
      createdAt: nimbus.createdAt,
      revokedAt: null,
      lastSeenAt: null,
    };
    expect(parseDevice(device)).toEqual({ success: true, data: device });
    expect(parseDevice({ ...device, platform: 'windows' }).success).toBe(false);
    expect(parseCreatePairingRequest({ name: 'Phone', platform: 'ios' })).toEqual({
      success: true,
      data: { name: 'Phone', platform: 'ios' },
    });
    const status = {
      mode: 'mock' as const,
      hostname: 'fauve.tailnet.ts.net',
      url: 'https://fauve.tailnet.ts.net',
      command: 'tailscale serve --bg 4937',
    };
    expect(parseTailscaleStatus(status)).toEqual({ success: true, data: status });
    expect(JSON.stringify(status)).not.toContain('authkey');
  });

  it('keeps memory and local command limits at 8000 characters', () => {
    const memory = (text: string) =>
      parseMemoryDocument({
        botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
        text,
        updatedAt: null,
      }).success;
    expect(memory('m'.repeat(8000))).toBe(true);
    expect(memory('m'.repeat(8001))).toBe(false);
    const command = (content: string) =>
      parseLocalCommand({
        id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
        deviceId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
        botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
        content,
        status: 'pending',
        result: null,
        createdAt: '2026-11-06T10:00:00.000Z',
      }).success;
    expect(command('c'.repeat(8000))).toBe(true);
    expect(command('c'.repeat(8001))).toBe(false);
  });
});

describe('browser clipboard (ADR 0237)', () => {
  it('takes a paste with lines and tabs, aimed at a tab, within one part', () => {
    for (const input of [
      { kind: 'paste' as const, text: 'one\ntwo\tthree' },
      { kind: 'paste' as const, text: 'é 漢字 🙂', tabId: 'tab-2' },
      { kind: 'paste' as const, text: 'x'.repeat(browserPasteMaxLength) },
    ]) {
      expect(parseBrowserInput(input)).toEqual({ success: true, data: input });
    }
    for (const input of [
      { kind: 'paste', text: '' },
      { kind: 'paste', text: 'x'.repeat(browserPasteMaxLength + 1) },
      { kind: 'paste', text: 'carriage\rreturn' },
      { kind: 'paste', text: 'bell\u0007' },
      { kind: 'paste', text: 'escape\u001b[0m' },
      { kind: 'paste', text: 'ok', extra: true },
      { kind: 'text', text: 'one\ntwo' },
    ]) {
      expect(parseBrowserInput(input).success, JSON.stringify(input)).toBe(false);
    }
  });

  it('takes a copy or cut request and reads the selection the gateway gives back', () => {
    for (const request of [{}, { cut: true }, { cut: false, tabId: 'tab-1' }]) {
      expect(parseBrowserCopyRequest(request)).toEqual({ success: true, data: request });
    }
    for (const request of [{ cut: 'yes' }, { tabId: '' }, { text: 'x' }, null]) {
      expect(parseBrowserCopyRequest(request).success, JSON.stringify(request)).toBe(false);
    }
    expect(parseBrowserCopyResult({ text: 'hello', truncated: false }).success).toBe(true);
    expect(parseBrowserCopyResult({ text: '', truncated: false }).success).toBe(true);
    expect(
      parseBrowserCopyResult({ text: 'x'.repeat(browserCopyMaxLength + 1), truncated: true })
        .success,
    ).toBe(false);
    expect(parseBrowserCopyResult({ text: 'hello' }).success).toBe(false);
  });
});

describe('context edit requests', () => {
  it('checks memory, skill, and file edits and a message reaction list', () => {
    expect(parseUpdateMemoryRequest({ text: 'Wife: Sophie', updatedAt: null }).success).toBe(true);
    expect(parseUpdateMemoryRequest({ text: 'x' }).success).toBe(false);
    expect(
      parseUpdateMemoryRequest({ text: 'x'.repeat(memoryMaxLength + 1), updatedAt: null }).success,
    ).toBe(false);
    expect(parseSaveSkillRequest({ body: '  Say hello.  ' })).toMatchObject({
      success: true,
      data: { body: 'Say hello.' },
    });
    expect(parseSaveSkillRequest({ body: '   ' }).success).toBe(false);
    expect(parseWriteFileRequest({ text: '' }).success).toBe(true);
    expect(parseWriteFileRequest({ text: 'x'.repeat(fileTextMaxLength + 1) }).success).toBe(false);
    expect(parseFileText({ path: 'notes/a.md', text: 'hi' }).success).toBe(true);
    expect(parseFileText({ path: '', text: 'hi' }).success).toBe(false);
    expect(parseUpdateMessageRequest({ reactions: ['❤️', '👍'] }).success).toBe(true);
    expect(parseUpdateMessageRequest({ reactions: ['🤖'] }).success).toBe(false);
  });

  it('takes the angry reaction last and drops a reaction it does not know on read (ADR 0211)', () => {
    expect(messageReactions).toEqual(['👍', '❤️', '😂', '😮', '😢', '🙏', '😠']);
    expect(parseUpdateMessageRequest({ reactions: ['😠'] }).success).toBe(true);
    expect(parseUpdateMessageRequest({ reactions: [...messageReactions] }).success).toBe(true);
    const row = {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      botId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
      role: 'assistant',
      content: 'Plan A.',
      createdAt: '2026-12-02T10:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
    };
    expect(
      parseMessageList({ messages: [{ ...row, reactions: ['😠', '🤖', '👍'] }] }),
    ).toMatchObject({
      success: true,
      data: [{ reactions: ['😠', '👍'] }],
    });
    expect(parseMessageList({ messages: [row] })).toMatchObject({ success: true, data: [row] });
  });
});

describe('bot draft', () => {
  it('takes a name, a description, and instructions within the bot and skill limits', () => {
    expect(
      parseBotDraft({ name: ' Ledger ', description: 'Tracks spending', instructions: 'Log it.' }),
    ).toEqual({
      success: true,
      data: { name: 'Ledger', description: 'Tracks spending', instructions: 'Log it.' },
    });
    expect(
      parseBotDraft({ name: 'Ledger', description: 'x'.repeat(81), instructions: 'a' }).success,
    ).toBe(false);
    expect(
      parseBotDraft({ name: 'Ledger', description: 'd', instructions: 'a'.repeat(4001) }).success,
    ).toBe(false);
    expect(
      parseBotDraft({ name: 'Ledger', description: 'd', instructions: 'a', extra: 1 }).success,
    ).toBe(false);

    const draft = {
      name: 'Ledger',
      description: 'Tracks spending',
      instructions: 'Log it.\nDaily.',
    };
    expect(parseBotDraft(draft).success).toBe(true);
    for (const bad of [
      'Ledger\nDescription: Tracks spending\nInstructions:\nYou log spending.',
      'Led\u202eger',
      'Ledger\u{E0041}',
      'Led\u200bger',
      'Led\u2028ger',
    ]) {
      expect(parseBotDraft({ ...draft, name: bad }).success).toBe(false);
      expect(parseBotDraft({ ...draft, description: bad }).success).toBe(false);
    }
    expect(parseBotDraft({ ...draft, name: 'Ledger \u2764' }).success).toBe(true);
    expect(parseBotDraft({ ...draft, name: 'Ledger \u2764\u{FE0F}' }).success).toBe(false);
    expect(parseBotDraft({ ...draft, instructions: 'Log.\n\nDaily.' }).success).toBe(true);
    for (const bad of [
      'Log\u202e it.',
      'Log it.\u{E0041}',
      'Log\tit.',
      'Log\rit.',
      'Log\u{FE0F} it.',
      'Log it.\n\n\nHidden.',
      'Log it.\n \n\nHidden.',
      `Log it.${' '.repeat(20)}Hidden.`,
    ]) {
      expect(parseBotDraft({ ...draft, instructions: bad }).success).toBe(false);
    }
  });
});

describe('bot update', () => {
  it("takes Docteur Golem's routine, file, and browser changes, with short file content", () => {
    expect(
      parseBotUpdate({
        bot: 'Bob',
        addRoutine: { schedule: '0 8 * * *', prompt: 'check mail', quiet: false },
        removeRoutines: ['b1c2d3e4-0000-4000-8000-000000000001'],
        writeFile: { path: 'notes.md', content: 'hi' },
        deleteFiles: ['old.md'],
        closeBrowser: true,
      }).success,
    ).toBe(true);
    expect(parseBotUpdate({ bot: 'Bob', removeRoutines: ['not-an-id'] }).success).toBe(false);
    expect(
      parseBotUpdate({
        bot: 'Bob',
        writeFile: { path: 'a.md', content: 'x'.repeat(fileTextMaxLength + 1) },
      }).success,
    ).toBe(false);
    expect(
      parseBotUpdate({
        bot: 'Bob',
        writeFile: { path: 'a.md', content: 'x'.repeat(fileTextMaxLength) },
      }).success,
    ).toBe(true);
    expect(parseBotUpdate({ bot: 'Bob', closeBrowser: false }).success).toBe(false);
  });

  it('says why a line is refused, by field and limit, never quoting a value (ADR 0261)', () => {
    const refused = (input: unknown): string => {
      const read = readBotUpdate(input);
      return read.success ? 'accepted' : read.reason;
    };
    expect(
      refused({
        bot: 'Bob',
        writeFile: { path: 'a.md', content: `token-${'x'.repeat(fileTextMaxLength)}` },
      }),
    ).toBe(
      `writeFile.content: ${String(fileTextMaxLength + 6)} characters, at most ${String(fileTextMaxLength)}`,
    );
    expect(refused({ bot: 'Bob', description: 'd'.repeat(81) })).toBe(
      'description: 81 characters, at most 80',
    );
    expect(refused({ bot: 'Bob', remember: 'sk-live-123\nmore' })).toMatch(
      /^remember: has a character that cannot be sent here/,
    );
    expect(refused({ bot: 'Bob', deleteFiles: Array.from({ length: 11 }, () => 'a.md') })).toBe(
      'deleteFiles: 11 items, at most 10',
    );
    expect(refused({ bot: 'Bob', writeFile: { path: 'a.md', content: '' } })).toBe(
      'writeFile.content: 0 characters, at least 1',
    );
    expect(refused({ bot: 'Bob', color: 'red' })).toBe('the line: unknown field color');
    expect(refused({ bot: 'Bob' })).toBe('the line names no field to change besides bot');
    expect(refused({ bot: 'Bob', closeBrowser: false })).toBe(
      'closeBrowser: not one of the allowed values',
    );
    expect(refused({ bot: 'Bob', enableSkills: ['Bad Name'] })).toBe(
      'enableSkills[0]: not a valid value',
    );
    expect(refused({ bot: 'Bob', removeRoutines: ['nope'] })).toBe(
      'removeRoutines[0]: not a valid uuid',
    );
    expect(refused({ bot: 'Bob', writeFile: { content: 'x' } })).toBe(
      'writeFile.path: missing, expected string',
    );
    expect(refused('nope')).toBe('the line: expected object');
    expect(refused({ bot: 'Bob', remember: 'sk-live-123\nmore' })).not.toContain('sk-live');
  });

  it('takes only the fields to change, with the same hidden-character rules as a draft', () => {
    expect(parseBotUpdate({ bot: 'Bob', description: 'Tracks money' }).success).toBe(true);
    expect(parseBotUpdate({ bot: 'Bob', model: null, removeMcp: ['notes'] }).success).toBe(true);
    expect(parseBotUpdate({ bot: 'Bob' }).success).toBe(false);
    expect(parseBotUpdate({ bot: 'Bob', color: 'red' }).success).toBe(false);
    expect(parseBotUpdate({ bot: 'Bob', name: 'B\u202eob' }).success).toBe(false);
    expect(parseBotUpdate({ bot: 'Bob', remember: 'a\nb' }).success).toBe(false);
    expect(parseBotUpdate({ bot: 'Bob', enableSkills: ['Bad Name'] }).success).toBe(false);
  });

  it('keeps the built-in server names for fauve-browser and fauve-bots', () => {
    for (const name of ['browser', 'bots', 'BOTS']) {
      expect(parseMcpServer({ name, command: 'npx' }).success).toBe(false);
    }
  });
});

describe('bot model', () => {
  it('parses the model list the CLI gave and drops unknown keys', () => {
    const list = {
      provider: 'claude',
      models: [
        { id: 'sonnet', label: 'Sonnet 5.5', description: 'Efficient', extra: 1 },
        { id: 'claude-fable-5-1[1m]', label: 'Fable 5.1' },
      ],
      defaultId: 'sonnet',
    };
    expect(parseModelList(list)).toEqual({
      success: true,
      data: {
        provider: 'claude',
        models: [
          { id: 'sonnet', label: 'Sonnet 5.5', description: 'Efficient' },
          { id: 'claude-fable-5-1[1m]', label: 'Fable 5.1' },
        ],
        defaultId: 'sonnet',
        efforts: [],
        defaultEffort: null,
      },
    });
    expect(parseModelList({ ...list, defaultId: null }).success).toBe(true);
    expect(parseModelList({ ...list, models: [{ id: '--help', label: 'x' }] }).success).toBe(false);
  });

  it('takes OpenCode provider/model ids and the efforts the provider listed', () => {
    const list = {
      provider: 'opencode',
      models: [{ id: 'mistral/codestral-latest', label: 'Codestral' }],
      defaultId: null,
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'xhigh', label: 'Extra high' },
      ],
      defaultEffort: 'low',
    };
    expect(parseModelList(list).success).toBe(true);
    expect(parseModelList({ ...list, efforts: [{ id: '-x', label: 'x' }] }).success).toBe(false);
    expect(parseModelList({ ...list, defaultEffort: 'a b' }).success).toBe(false);
    expect(parseUpdateBotRequest({ effort: 'high' }).success).toBe(true);
    expect(parseUpdateBotRequest({ effort: null }).success).toBe(true);
    expect(parseUpdateBotRequest({ effort: '--max' }).success).toBe(false);
    expect(parseUpdateServerSettingsRequest({ defaultEffort: 'max' }).success).toBe(true);
  });

  it('parses server settings and a partial, strict settings patch', () => {
    const settings = {
      name: 'Mac mini',
      defaultModel: 'opus',
      approvalTimeoutMs: 60_000,
      scheduler: true,
    };
    expect(parseServerSettings({ ...settings, extra: 1 })).toEqual({
      success: true,
      data: {
        ...settings,
        defaultEffort: null,
        routineModel: null,
        defaultAgent: null,
        autonomous: false,
        icon: null,
        providerFallback: false,
        providerFallbacks: null,
        orchestration: false,
        sessionsRunningMax: 3,
        orchestratorModel: null,
        browserBackend: 'playwright',
        usageRetentionDays: 90,
        companionId: null,
        companionManner: null,
      },
    });
    expect(parseServerSettings({ ...settings, preferredName: 'Sam' })).toMatchObject({
      success: true,
      data: { preferredName: 'Sam' },
    });
    expect(parseUpdateServerSettingsRequest({ preferredName: '  Zoé  ' })).toEqual({
      success: true,
      data: { preferredName: 'Zoé' },
    });
    expect(parseUpdateServerSettingsRequest({ preferredName: null }).success).toBe(true);
    for (const preferredName of [' ', 'a'.repeat(81), 'x\ny', 'x\u200By', false]) {
      expect(parseUpdateServerSettingsRequest({ preferredName }).success).toBe(false);
    }
    for (const usageRetentionDays of [90, 365, 3650, null]) {
      expect(parseUpdateServerSettingsRequest({ usageRetentionDays }).success).toBe(true);
    }
    for (const usageRetentionDays of [30, 89, 3651, 120.5]) {
      expect(parseUpdateServerSettingsRequest({ usageRetentionDays }).success).toBe(false);
    }
    for (const browserBackend of ['auto', 'extension', 'playwright', null]) {
      expect(parseUpdateServerSettingsRequest({ browserBackend }).success).toBe(true);
    }
    expect(parseUpdateServerSettingsRequest({ browserBackend: 'firefox' }).success).toBe(false);
    expect(parseUpdateServerSettingsRequest({ providerFallback: true }).success).toBe(true);
    expect(parseUpdateServerSettingsRequest({ providerFallback: null }).success).toBe(true);
    expect(parseUpdateServerSettingsRequest({ providerFallback: 'on' }).success).toBe(false);
    expect(
      parseUpdateServerSettingsRequest({
        providerFallbacks: [{ agent: 'codex', model: 'gpt-5.5', effort: 'medium' }],
      }).success,
    ).toBe(true);
    expect(parseUpdateServerSettingsRequest({ providerFallbacks: [] }).success).toBe(true);
    expect(parseUpdateServerSettingsRequest({ providerFallbacks: null }).success).toBe(true);
    expect(
      parseUpdateServerSettingsRequest({ providerFallbacks: [{ agent: 'custom' }] }).success,
    ).toBe(false);
    expect(
      parseUpdateServerSettingsRequest({
        providerFallbacks: [{ agent: 'grok', model: 'grok-4.6', effort: 'high' }],
      }).success,
    ).toBe(true);
    for (const defaultAgent of [
      'claude',
      'opencode',
      'codex',
      'antigravity',
      'vibe',
      'grok',
      null,
    ]) {
      expect(parseUpdateServerSettingsRequest({ defaultAgent }).success).toBe(true);
      expect(parseServerSettings({ ...settings, defaultAgent })).toMatchObject({
        success: true,
        data: { defaultAgent },
      });
    }
    expect(parseUpdateServerSettingsRequest({ autonomous: true }).success).toBe(true);
    expect(parseServerSettings({ ...settings, name: null, defaultModel: null }).success).toBe(true);
    expect(parseUpdateServerSettingsRequest({ name: '  Home  ' })).toEqual({
      success: true,
      data: { name: 'Home' },
    });
    expect(parseUpdateServerSettingsRequest({ defaultModel: null, scheduler: false }).success).toBe(
      true,
    );
    expect(
      parseUpdateServerSettingsRequest({ approvalTimeoutMs: null, scheduler: null }).success,
    ).toBe(true);
    for (const bad of [
      {},
      { defaultModel: '--help' },
      { approvalTimeoutMs: 10 },
      { approvalTimeoutMs: 1.5 },
      { name: '' },
      { name: 'Home\u202Eevil' },
      { name: 'Home\u200B' },
      { name: 'Home\u0007' },
      { scheduler: 'yes' },
      { defaultAgent: 'custom' },
      { opencodeAgent: true },
      { token: 'x' },
    ]) {
      expect(parseUpdateServerSettingsRequest(bad).success).toBe(false);
    }
  });

  it('takes a small PNG, JPEG, or WebP data URL as the server icon, and nothing else', () => {
    for (const icon of [
      'data:image/png;base64,iVBORw0KGgo=',
      'data:image/jpeg;base64,/9j/4AAQ',
      'data:image/webp;base64,UklGRg==',
      null,
    ]) {
      expect(parseUpdateServerSettingsRequest({ icon })).toEqual({ success: true, data: { icon } });
    }
    expect(
      parseUpdateServerSettingsRequest({
        icon: `data:image/png;base64,${'A'.repeat(serverIconMaxLength - 22)}`,
      }).success,
    ).toBe(true);
    for (const icon of [
      '',
      'https://example.com/a.png',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'data:image/gif;base64,R0lGOD==',
      'data:text/html;base64,PGI+',
      'data:image/png,<svg onload=alert(1)>',
      'data:image/png;base64,iVBO"Rw0',
      'data:image/png;base64,iVBORw0KGgo= ',
      `data:image/png;base64,${'A'.repeat(serverIconMaxLength - 21)}`,
    ]) {
      expect(parseUpdateServerSettingsRequest({ icon }).success).toBe(false);
    }
    expect(
      parseServerSettings({
        name: null,
        defaultModel: null,
        approvalTimeoutMs: 60_000,
        scheduler: true,
        icon: 'data:image/webp;base64,UklGRg==',
      }),
    ).toMatchObject({ success: true, data: { icon: 'data:image/webp;base64,UklGRg==' } });
  });

  it('reads a server that only wraps an https URL in mcp-remote as that remote server', () => {
    const url = 'https://mcp.executor.sh/mcp';
    const remote = { name: 'executor', type: 'http', url, headers: [] };
    for (const [command, args] of [
      ['npx', ['-y', 'mcp-remote', url]],
      ['npx', ['--yes', 'mcp-remote@latest', url]],
      ['npx', ['mcp-remote', url]],
      ['bunx', ['mcp-remote', url]],
      ['mcp-remote', [url]],
    ] as const) {
      expect(parseMcpServer({ name: 'executor', command, args })).toEqual({
        success: true,
        data: remote,
      });
    }
    expect(
      parseMcpServer({
        name: 'old',
        command: 'npx',
        args: ['-y', 'mcp-remote', 'https://h.example/sse/'],
      }),
    ).toEqual({
      success: true,
      data: { name: 'old', type: 'sse', url: 'https://h.example/sse/', headers: [] },
    });
    expect(
      parseMcpServer({
        name: 'executor',
        askEachTool: true,
        command: 'npx',
        args: ['mcp-remote', url],
      }),
    ).toEqual({ success: true, data: { ...remote, askEachTool: true } });
    for (const args of [
      ['-y', 'mcp-remote', url, '--header', 'X-Key:1'],
      ['-y', 'mcp-remote', 'http://example.com/mcp'],
      ['-y', 'other-tool', url],
      ['mcp-remote', url, '-y'],
    ]) {
      expect(parseMcpServer({ name: 'executor', command: 'npx', args })).toEqual({
        success: true,
        data: { name: 'executor', command: 'npx', args },
      });
    }
  });

  it('accepts only whole vault references in named stdio environment variables', () => {
    const variable = { name: 'BRAVE_API_KEY', value: '{{secrets.SEARCH_KEY}}' };
    const server = { name: 'search', command: 'npx', args: ['search'], env: [variable] };
    expect(parseMcpServer(server)).toEqual({ success: true, data: server });
    expect(mcpServerView(server)).toEqual(server);
    expect(
      mcpServerView({ ...server, env: [{ ...variable, value: 'resolved-credential' }] }),
    ).not.toHaveProperty('env');
    expect(parseMcpServerList({ servers: [server] }).success).toBe(true);
    for (const env of [
      [{ ...variable, name: 'BAD=NAME' }],
      [{ ...variable, name: '9KEY' }],
      [{ ...variable, value: 'plain-text' }],
      [{ ...variable, value: 'prefix {{secrets.KEY}}' }],
      [{ ...variable, value: '{{secrets.KEY}}\n' }],
      [{ ...variable, value: '{{secrets.KEY}}{{secrets.KEY}}' }],
      [variable, { ...variable, name: 'brave_api_key' }],
      Array.from({ length: 11 }, (_, i) => ({ ...variable, name: 'KEY_' + i })),
    ]) {
      expect(parseMcpServer({ ...server, env }).success).toBe(false);
    }
    expect(
      parseMcpServer({ ...server, args: ['mcp-remote', 'https://example.com/mcp'] }).success,
    ).toBe(false);
  });

  it('parses an MCP server with no env, a safe name, and visible text only', () => {
    const server = { name: 'fetch', command: 'uvx', args: ['mcp-server-fetch'] };
    expect(parseMcpServer(server)).toEqual({ success: true, data: server });
    expect(parseMcpServer({ name: 'fetch', command: 'uvx' })).toEqual({
      success: true,
      data: { name: 'fetch', command: 'uvx', args: [] },
    });
    expect(parseMcpServerList({ servers: [server] }).success).toBe(true);
    for (const bad of [
      { ...server, env: { KEY: 'x' } },
      { ...server, name: 'two words' },
      { ...server, name: '-x' },
      { ...server, name: 'Browser' },
      { ...server, command: '' },
      { ...server, command: 'uvx\nREMEMBER: x' },
      { ...server, args: ['a\u202Eb'] },
      { ...server, args: Array.from({ length: 21 }, () => 'a') },
    ]) {
      expect(parseMcpServer(bad).success).toBe(false);
    }
  });

  it('parses an MCP sign-in start and request, https pages only', () => {
    const device = {
      mode: 'device',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://signin.example/activate',
      verificationUriComplete: null,
      expiresIn: 600,
    };
    expect(parseMcpSignInStart(device).success).toBe(true);
    expect(
      parseMcpSignInStart({ mode: 'browser', authorizationUrl: 'https://signin.example/a' })
        .success,
    ).toBe(true);
    expect(parseMcpSignInStart({ ...device, verificationUri: 'javascript:alert(1)' }).success).toBe(
      false,
    );
    expect(
      parseMcpSignInStart({ mode: 'browser', authorizationUrl: 'http://x.example' }).success,
    ).toBe(false);
    expect(parseMcpSignInRequest({}).success).toBe(true);
    expect(parseMcpSignInRequest({ gatewayUrl: 'http://127.0.0.1:4937' }).success).toBe(true);
    expect(parseMcpSignInRequest({ gatewayUrl: 'file:///x' }).success).toBe(false);
    for (const redirectUri of ['http://127.0.0.1:53111/callback', 'https://me.example/cb']) {
      expect(parseMcpSignInRequest({ redirectUri }).success).toBe(true);
    }
    for (const redirectUri of [
      'http://192.168.1.4:4937/callback',
      'javascript:alert(1)',
      'not a url',
    ]) {
      expect(parseMcpSignInRequest({ redirectUri }).success).toBe(false);
    }
    expect(parseMcpSignInComplete({ state: 's', code: 'c' }).success).toBe(true);
    expect(parseMcpSignInComplete({ state: 's', error: 'access_denied' }).success).toBe(true);
    expect(parseMcpSignInComplete({ state: 's', error: 'Denied <b>' }).success).toBe(false);
    expect(parseMcpSignInComplete({ code: 'c' }).success).toBe(false);
  });

  it("carries the owner's Ask before each tool on a server, its view, and alone", () => {
    const stdio = { name: 'fetch', command: 'uvx', args: [], askEachTool: true };
    expect(parseMcpServer(stdio)).toEqual({ success: true, data: stdio });
    const remote = {
      name: 'x',
      type: 'http',
      url: 'https://x.sh/mcp',
      headers: [],
      askEachTool: true,
    };
    expect(parseMcpServer(remote)).toEqual({ success: true, data: remote });
    const parsed = parseMcpServer(remote);
    expect(parsed.success && mcpServerView(parsed.data)).toMatchObject({ askEachTool: true });
    expect(parseMcpServer({ ...stdio, askEachTool: 'yes' }).success).toBe(false);
    expect(parseMcpServerFlag({ askEachTool: false })).toEqual({
      success: true,
      data: { askEachTool: false },
    });
    expect(parseMcpServerFlag({ askEachTool: true, name: 'x' }).success).toBe(false);
    expect(parseMcpServerFlag({}).success).toBe(false);
  });

  it('parses a remote MCP server, and shows it with header names only', () => {
    const remote = {
      name: 'executor',
      type: 'http',
      url: 'https://executor.sh/mcp',
      headers: [{ name: 'Authorization', value: 'Bearer k' }],
    };
    expect(parseMcpServer(remote)).toEqual({ success: true, data: remote });
    expect(parseMcpServer({ ...remote, headers: undefined })).toMatchObject({
      success: true,
      data: { headers: [] },
    });
    const parsed = parseMcpServer(remote);
    expect(parsed.success && mcpServerView(parsed.data)).toEqual({
      name: 'executor',
      type: 'http',
      url: 'https://executor.sh/mcp',
      headerNames: ['Authorization'],
      oauthClient: null,
      signedIn: false,
      signInError: null,
    });
    const keyed = parseMcpServer({
      ...remote,
      oauthClient: { clientId: 'cid', clientSecret: 'GOCSPX-shh', scope: 'a b' },
    });
    expect(keyed.success && mcpServerView(keyed.data)).toMatchObject({
      oauthClient: { clientId: 'cid', hasSecret: true, scope: 'a b' },
    });
    expect(JSON.stringify(keyed.success && mcpServerView(keyed.data))).not.toContain('GOCSPX');
    for (const bad of [
      { ...remote, oauthClient: { clientSecret: 's' } },
      { ...remote, oauthClient: { clientId: 'a b' } },
      { ...remote, oauthClient: { clientId: 'a', clientSecret: 'x\ny' } },
      { ...remote, oauthClient: { clientId: 'a', extra: 1 } },
      { ...remote, type: 'ws' },
      { ...remote, url: 'javascript:alert(1)' },
      { ...remote, url: 'not a url' },
      { ...remote, url: 'https://me:key@executor.sh/mcp' },
      { ...remote, command: 'uvx' },
      { ...remote, headers: [{ name: 'Bad Name', value: 'x' }] },
      { ...remote, headers: [{ name: 'A', value: 'x\nB: y' }] },
      { ...remote, headers: [{ name: 'A', value: '' }] },
    ]) {
      expect(parseMcpServer(bad).success).toBe(false);
    }
  });

  it('accepts a model id or null in a bot patch, never a flag', () => {
    expect(parseUpdateBotRequest({ model: 'opus' })).toEqual({
      success: true,
      data: { model: 'opus' },
    });
    expect(parseUpdateBotRequest({ model: null })).toEqual({
      success: true,
      data: { model: null },
    });
    expect(parseUpdateBotRequest({ model: '-p' }).success).toBe(false);
    expect(parseUpdateBotRequest({ model: 'a b' }).success).toBe(false);
  });
});

describe('sidebar layout', () => {
  const a = '11111111-2222-4333-8444-555555555555';
  const b = '22222222-3333-4444-8555-666666666666';

  it('gives an old bot without a position the first slot', () => {
    const parsed = parseBot({ id: a, name: 'Inbox', createdAt: '2026-11-04T12:00:00.000Z' });
    expect(parsed.success && parsed.data.position).toBe(0);
  });

  it('accepts a layout with pinned, ungrouped, and named sections', () => {
    expect(
      parseBotLayoutRequest({
        pinned: [a],
        ungrouped: [],
        sections: [
          { name: ' Work ', botIds: [b] },
          { name: 'Empty', botIds: [] },
        ],
      }),
    ).toEqual({
      success: true,
      data: {
        pinned: [a],
        ungrouped: [],
        sections: [
          { name: 'Work', botIds: [b] },
          { name: 'Empty', botIds: [] },
        ],
      },
    });
  });

  it('refuses a bot listed twice, a section named twice, or a hidden character', () => {
    const twice = { pinned: [a], ungrouped: [a], sections: [] };
    expect(parseBotLayoutRequest(twice).success).toBe(false);
    const named = {
      pinned: [],
      ungrouped: [],
      sections: [
        { name: 'Work', botIds: [] },
        { name: 'work', botIds: [] },
      ],
    };
    expect(parseBotLayoutRequest(named).success).toBe(false);
    const hidden = { pinned: [], ungrouped: [], sections: [{ name: 'Wo\u202ek', botIds: [] }] };
    expect(parseBotLayoutRequest(hidden).success).toBe(false);
    expect(parseBotLayoutRequest({ pinned: [], ungrouped: [] }).success).toBe(false);
  });

  it('reads the section list', () => {
    expect(parseSectionList({ sections: ['Work', 'Home'] })).toEqual({
      success: true,
      data: { sections: ['Work', 'Home'] },
    });
    expect(parseSectionList({ sections: [''] }).success).toBe(false);
  });

  it('reads an agent sign-in list, and takes a key only as one printable token', () => {
    const go = {
      id: 'opencode-go',
      label: 'OpenCode Go',
      signedIn: false,
      keyUrl: 'https://opencode.ai/go',
    };
    expect(parseAgentSignInList({ signIns: [go] })).toEqual({
      success: true,
      data: { signIns: [go] },
    });
    expect(
      parseAgentSignInList({ signIns: [{ ...go, keyUrl: 'javascript:alert(1)' }] }).success,
    ).toBe(false);
    expect(parseAgentSignInRequest({ key: 'sk-abc12345' })).toEqual({
      success: true,
      data: { key: 'sk-abc12345' },
    });
    for (const key of ['short', 'sk-abc 12345', 'sk-abc12345\n', 'x'.repeat(513)]) {
      expect(parseAgentSignInRequest({ key }).success).toBe(false);
    }
    expect(parseAgentSignInRequest({ key: 'sk-abc12345', extra: 1 }).success).toBe(false);
  });
});

describe('parseMessageAnswer', () => {
  const row = {
    id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
    botId: '11111111-2222-4333-8444-555555555555',
    role: 'user',
    content: 'Use the v2 table',
    createdAt: '2026-11-27T10:00:00.000Z',
    sourceDeviceId: null,
    screenshotId: null,
    replyToId: null,
  };

  it('reads the row a message into a running turn left', () => {
    const parsed = parseMessageAnswer({ message: row });
    expect(parsed.success && parsed.data.message.content).toBe('Use the v2 table');
  });

  it('refuses an answer with no row or a broken one', () => {
    expect(parseMessageAnswer({}).success).toBe(false);
    expect(parseMessageAnswer({ message: { ...row, role: 'robot' } }).success).toBe(false);
  });
});
