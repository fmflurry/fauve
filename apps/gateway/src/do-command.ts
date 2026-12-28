import { isSandboxRelativePath } from './sandbox.js';
import { ownerAddress, parseBrowserUrl } from './browser-driver.js';

export type DoCommand =
  | { kind: 'plain' }
  | { kind: 'invalid'; message: string }
  | {
      kind: 'write_file';
      path: string;
      text: string;
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'workspace_write' | 'shared_write';
      path: string;
      text: string;
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'memory_write';
      text: string;
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'skill_save';
      name: string;
      body: string;
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'skill_enable';
      name: string;
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'mcp_call';
      tool: string;
      args: Record<string, unknown>;
      riskLevel: 'high';
      argsSummary: string;
      ruleAction?: string;
    }
  | {
      kind: 'browser_navigate';
      url: string;
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'browser_click' | 'browser_type';
      selector: string;
      text: string;
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'send_message';
      text: string;
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'screenshot';
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'mouse_move' | 'mouse_click';
      x: number;
      y: number;
      button: 'left' | 'right';
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'key_press';
      key: string;
      riskLevel: 'high';
      argsSummary: string;
    }
  | {
      kind: 'key_type';
      text: string;
      riskLevel: 'high';
      argsSummary: string;
    };

const usage =
  'Usage: /do write_file|workspace_write|shared_write|memory_write|skill_save|skill_enable|mcp_call|browser_navigate|browser_click|browser_type|send_message|screenshot|mouse_move|mouse_click|key_press|key_type ...';
const namedKey = /^(?:Return|Tab|Escape|space|Left|Right|Up|Down|BackSpace)$/;
const typedText = /^[ -~]{1,200}$/;
const skillName = /^[a-z][a-z0-9_]{0,40}$/;
const bareToolName = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const qualifiedToolName = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}\.[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const selectorPattern = /^[A-Za-z0-9_#.[\]=":-]{1,80}$/;

export function parseDoCommand(content: string): DoCommand {
  if (content !== '/do' && !content.startsWith('/do ')) {
    return { kind: 'plain' };
  }
  const rest = content.slice('/do'.length).trim();
  if (rest.length === 0) {
    return { kind: 'invalid', message: usage };
  }
  const actionEnd = rest.indexOf(' ');
  const action = actionEnd === -1 ? rest : rest.slice(0, actionEnd);
  const after = actionEnd === -1 ? '' : rest.slice(actionEnd + 1);
  const trimmed = after.trim();
  switch (action) {
    case 'write_file':
      return parsePathText(trimmed, 'write_file', 'Path must stay inside the golem sandbox');
    case 'workspace_write':
      return parsePathText(trimmed, 'workspace_write', 'Path must stay inside the golem workspace');
    case 'shared_write':
      return parsePathText(trimmed, 'shared_write', 'Path must stay inside shared files');
    case 'memory_write':
      return trimmed.length === 0
        ? { kind: 'invalid', message: usage }
        : {
            kind: 'memory_write',
            text: after.startsWith(' ') ? after.slice(1) : trimmed,
            riskLevel: 'high',
            argsSummary: `memory_write (${Buffer.byteLength(trimmed)} bytes)`,
          };
    case 'skill_save':
      return parseSkillSave(trimmed);
    case 'skill_enable':
      return skillName.test(trimmed)
        ? {
            kind: 'skill_enable',
            name: trimmed,
            riskLevel: 'high',
            argsSummary: `skill_enable ${trimmed}`,
          }
        : { kind: 'invalid', message: usage };
    case 'mcp_call':
      return parseMcp(trimmed);
    case 'browser_navigate':
      return parseNavigate(trimmed);
    case 'browser_click':
      return parseClick(trimmed);
    case 'browser_type':
      return parseType(trimmed);
    case 'send_message':
      return parseSend(trimmed);
    case 'screenshot':
      return trimmed.length === 0
        ? { kind: 'screenshot', riskLevel: 'high', argsSummary: 'screenshot' }
        : { kind: 'invalid', message: usage };
    case 'mouse_move':
      return parsePointer(trimmed, 'mouse_move');
    case 'mouse_click':
      return parsePointer(trimmed, 'mouse_click');
    case 'key_press':
      return namedKey.test(trimmed) || /^[A-Za-z0-9]$/.test(trimmed)
        ? {
            kind: 'key_press',
            key: trimmed,
            riskLevel: 'high',
            argsSummary: `key_press ${trimmed}`,
          }
        : { kind: 'invalid', message: usage };
    case 'key_type':
      return typedText.test(trimmed)
        ? {
            kind: 'key_type',
            text: trimmed,
            riskLevel: 'high',
            argsSummary: `key_type (${Buffer.byteLength(trimmed)} bytes)`,
          }
        : { kind: 'invalid', message: usage };
    default:
      return { kind: 'invalid', message: usage };
  }
}

export function isPointerAction(kind: string): boolean {
  return (
    kind === 'screenshot' ||
    kind === 'mouse_move' ||
    kind === 'mouse_click' ||
    kind === 'key_press' ||
    kind === 'key_type'
  );
}

export function isDeviceBrowserAction(kind: string): boolean {
  return kind === 'browser_navigate' || kind === 'browser_click' || kind === 'browser_type';
}

export function needsDeviceScreenshot(kind: string): boolean {
  return isPointerAction(kind) || isDeviceBrowserAction(kind);
}

function parsePointer(after: string, kind: 'mouse_move' | 'mouse_click'): DoCommand {
  const match = /^(\d{1,5}) (\d{1,5})(?: (left|right))?$/.exec(after);
  if (!match || (kind === 'mouse_move' && match[3] !== undefined)) {
    return { kind: 'invalid', message: usage };
  }
  const x = Number(match[1]);
  const y = Number(match[2]);
  if (x > 10_000 || y > 10_000) {
    return { kind: 'invalid', message: usage };
  }
  const button = match[3] === 'right' ? 'right' : 'left';
  return {
    kind,
    x,
    y,
    button,
    riskLevel: 'high',
    argsSummary: kind === 'mouse_move' ? `mouse_move ${x} ${y}` : `mouse_click ${button} ${x} ${y}`,
  };
}

function parsePathText(
  after: string,
  kind: 'write_file' | 'workspace_write' | 'shared_write',
  blocked: string,
): DoCommand {
  const pathEnd = after.indexOf(' ');
  if (pathEnd <= 0) {
    return {
      kind: 'invalid',
      message: kind === 'write_file' ? 'Usage: /do write_file <path> <text>' : blocked,
    };
  }
  const relativePath = after.slice(0, pathEnd);
  const text = after.slice(pathEnd + 1);
  if (text.length === 0 || !isSandboxRelativePath(relativePath)) {
    return { kind: 'invalid', message: blocked };
  }
  return {
    kind,
    path: relativePath,
    text,
    riskLevel: 'high',
    argsSummary: `${kind} ${relativePath} (${Buffer.byteLength(text)} bytes)`,
  };
}

function parseSkillSave(after: string): DoCommand {
  const nameEnd = after.indexOf(' ');
  if (nameEnd <= 0) {
    return { kind: 'invalid', message: usage };
  }
  const name = after.slice(0, nameEnd);
  const body = after.slice(nameEnd + 1);
  if (!skillName.test(name) || body.length === 0 || body.length > 4000) {
    return { kind: 'invalid', message: usage };
  }
  return {
    kind: 'skill_save',
    name,
    body,
    riskLevel: 'high',
    argsSummary: `skill_save ${name} (${Buffer.byteLength(body)} bytes)`,
  };
}

function parseMcp(after: string): DoCommand {
  const nameEnd = after.indexOf(' ');
  if (nameEnd <= 0) {
    return { kind: 'invalid', message: 'MCP arguments must be a JSON object' };
  }
  const tool = after.slice(0, nameEnd);
  const raw = after.slice(nameEnd + 1);
  if (!bareToolName.test(tool) && !qualifiedToolName.test(tool)) {
    return { kind: 'invalid', message: usage };
  }
  let args: unknown;
  try {
    args = JSON.parse(raw);
  } catch {
    return { kind: 'invalid', message: 'MCP arguments must be a JSON object' };
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return { kind: 'invalid', message: 'MCP arguments must be a JSON object' };
  }
  return {
    kind: 'mcp_call',
    tool,
    args: args as Record<string, unknown>,
    riskLevel: 'high',
    argsSummary: `mcp_call ${tool} (${Buffer.byteLength(raw)} bytes)`,
  };
}

function parseNavigate(after: string): DoCommand {
  const url = parseBrowserUrl(ownerAddress(after));
  if (url === null) {
    return { kind: 'invalid', message: 'Browser URL must be http or https' };
  }
  return {
    kind: 'browser_navigate',
    url,
    riskLevel: 'high',
    argsSummary: `browser_navigate ${url}`,
  };
}

function parseClick(after: string): DoCommand {
  if (!selectorPattern.test(after)) {
    return { kind: 'invalid', message: usage };
  }
  return {
    kind: 'browser_click',
    selector: after,
    text: '',
    riskLevel: 'high',
    argsSummary: `browser_click ${after}`,
  };
}

function parseSend(after: string): DoCommand {
  if (after.length === 0 || after.length > 2000) {
    return { kind: 'invalid', message: usage };
  }
  return {
    kind: 'send_message',
    text: after,
    riskLevel: 'high',
    argsSummary: `send_message (${Buffer.byteLength(after)} bytes)`,
  };
}

function parseType(after: string): DoCommand {
  const selectorEnd = after.indexOf(' ');
  if (selectorEnd <= 0) {
    return { kind: 'invalid', message: usage };
  }
  const selector = after.slice(0, selectorEnd);
  const text = after.slice(selectorEnd + 1);
  if (!selectorPattern.test(selector) || text.length === 0) {
    return { kind: 'invalid', message: usage };
  }
  return {
    kind: 'browser_type',
    selector,
    text,
    riskLevel: 'high',
    argsSummary: `browser_type ${selector} (${Buffer.byteLength(text)} bytes)`,
  };
}
