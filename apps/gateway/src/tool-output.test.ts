import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { boundedTranscript, summarizedTranscript } from './acp-provider.js';
import { answerRpc, result } from './browser-mcp.js';
import { readToolText } from './mcp-bridge.js';
import {
  capToolOutput,
  defaultToolOutputMaxChars,
  extractToolCallOutput,
  transcriptToolResultMaxChars,
  truncateMcpToolResult,
  truncateToolOutput,
} from './tool-output.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-tool-output-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('truncateToolOutput', () => {
  it('leaves short outputs untouched', () => {
    const out = truncateToolOutput('short diff output', { maxChars: 1_000 });
    expect(out).toEqual({
      text: 'short diff output',
      truncated: false,
      omittedChars: 0,
      originalChars: 17,
    });
  });

  it('caps large diffs and Azure DevOps JSON with head, tail, and clear marker', () => {
    const hugeJson = JSON.stringify({
      id: 4821,
      fields: {
        title: 'Fix auth token leak',
        description: 'A'.repeat(25_000),
      },
      tailMarker: 'END_OF_WORK_ITEM',
    });
    const out = truncateToolOutput(hugeJson, {
      maxChars: 1_000,
      place: '/workspace/tool-outputs/ado-4821.txt',
    });
    expect(out.truncated).toBe(true);
    expect(out.text.length).toBeLessThanOrEqual(1_000);
    expect(out.omittedChars).toBeGreaterThan(24_000);
    expect(out.text).toContain('"id":4821');
    expect(out.text).toContain('END_OF_WORK_ITEM');
    expect(out.text).toContain(
      `[truncated, ${out.omittedChars} more chars — full output in /workspace/tool-outputs/ado-4821.txt]`,
    );
  });

  it('never splits a UTF-16 surrogate pair at the truncation boundary', () => {
    const emojis = '🔐'.repeat(500);
    const out = truncateToolOutput(emojis, { maxChars: 301, place: 'the turn record' });
    expect(out.truncated).toBe(true);
    expect(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(out.text),
    ).toBe(false);
  });
});

describe('capToolOutput', () => {
  it('spills full redacted output to workspace while returning a capped preview with file path', () => {
    const workspace = mkdtempSync(path.join(scratch, 'ws-'));
    const secret = 'ghp_superSecretTokenValue987654321';
    const raw = `HEADER\n${'x'.repeat(12_000)}\ntoken=${secret}\nFOOTER`;
    const out = capToolOutput(raw, {
      maxChars: 1_000,
      workspaceDir: workspace,
      toolName: 'ado_get_work_item',
      id: () => 'call-1',
      secrets: new Map([['ADO_PAT', secret]]),
    });
    expect(out.stale).toBe(false);
    expect(out.truncated).toBe(true);
    expect(out.fullPath).not.toBeNull();
    expect(out.text).toContain(out.fullPath!);
    expect(out.text).not.toContain(secret);
    const spilled = readFileSync(out.fullPath!, 'utf8');
    expect(spilled).toContain('HEADER');
    expect(spilled).toContain('FOOTER');
    expect(spilled).not.toContain(secret);
    expect(spilled).toContain('«secret ADO_PAT, masked»');
  });

  it('drops the spill cleanly when isCurrent reports the session or model changed', () => {
    const workspace = mkdtempSync(path.join(scratch, 'ws-stale-'));
    const out = capToolOutput('z'.repeat(12_000), {
      maxChars: 1_000,
      workspaceDir: workspace,
      toolName: 'git_diff',
      isCurrent: () => false,
    });
    expect(out.stale).toBe(true);
    expect(out.fullPath).toBeNull();
    expect(out.text).toBe('');
  });
});

describe('MCP and transcript truncation boundaries', () => {
  it('caps text blocks in MCP tools/call responses while preserving image blocks', async () => {
    const big = `START\n${'d'.repeat(defaultToolOutputMaxChars + 5_000)}\nEND`;
    const reply = (await answerRpc(
      'fauve-test',
      [],
      { id: 1, method: 'tools/call', params: { name: 'big_diff' } },
      async () => ({
        content: [
          { type: 'text', text: big },
          { type: 'image', data: 'base64data', mimeType: 'image/png' },
        ],
        isError: false,
      }),
    )) as { result: { content: { type: string; text?: string; data?: string }[] } };
    const textPart = reply.result.content[0];
    const imagePart = reply.result.content[1];
    expect(textPart?.text?.length).toBeLessThanOrEqual(defaultToolOutputMaxChars);
    expect(textPart?.text).toContain('[truncated,');
    expect(textPart?.text).toContain('START');
    expect(textPart?.text).toContain('END');
    expect(imagePart?.data).toBe('base64data');
  });

  it('allows opting out of truncation when an MCP server returns a fixed schema', async () => {
    const schema = 'S'.repeat(defaultToolOutputMaxChars + 2_000);
    const reply = (await answerRpc(
      'fauve-ui',
      [],
      { id: 1, method: 'tools/call', params: { name: 'ui_guide' } },
      async () => result(schema),
      { maxOutputChars: null },
    )) as { result: { content: { text: string }[] } };
    expect(reply.result.content[0]?.text).toBe(schema);
  });

  it('marks truncated host MCP bridge outputs clearly instead of slicing silently', () => {
    const raw = `PREFIX-${'q'.repeat(5_000)}-SUFFIX`;
    const text = readToolText({ content: [{ type: 'text', text: raw }] });
    expect(text.length).toBeLessThanOrEqual(2_000);
    expect(text).toContain('PREFIX-');
    expect(text).toContain('-SUFFIX');
    expect(text).toContain('[truncated,');
    expect(text).toContain('full output in the MCP server response]');
  });

  it('truncates oversized assistant rows in transcripts while keeping owner messages verbatim', () => {
    const ownerBig = `OWNER_START ${'o'.repeat(transcriptToolResultMaxChars + 2_000)} OWNER_END`;
    const assistantBig = `TOOL_START ${'a'.repeat(transcriptToolResultMaxChars + 5_000)} TOOL_END`;
    const rows = [
      { role: 'user' as const, content: ownerBig },
      { role: 'assistant' as const, content: assistantBig },
    ];
    const bounded = boundedTranscript(rows);
    expect(bounded).toContain(ownerBig);
    expect(bounded).not.toContain(assistantBig);
    expect(bounded).toContain('TOOL_START');
    expect(bounded).toContain('TOOL_END');
    expect(bounded).toContain('[truncated,');
    expect(bounded).toContain('full output in the chat history]');

    const summarized = summarizedTranscript('## Notes\nDone.', rows);
    expect(summarized).toContain(ownerBig);
    expect(summarized).toContain('[truncated,');
    expect(summarized).not.toContain(assistantBig);
  });

  it('extracts and caps tool_call_update outputs for mid-turn compaction history', () => {
    const extracted = extractToolCallOutput(
      { rawOutput: { workItem: 4821, body: 'B'.repeat(10_000) } },
      500,
    );
    expect(extracted.length).toBeLessThanOrEqual(500);
    expect(extracted).toContain('4821');
    expect(extracted).toContain('[truncated,');
  });

  it('leaves non-object or non-content MCP results unchanged', () => {
    expect(truncateMcpToolResult(null)).toBeNull();
    expect(truncateMcpToolResult({ ok: true })).toEqual({ ok: true });
  });
});
