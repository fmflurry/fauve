const args = process.argv.slice(2);
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  input += chunk;
});
process.stdin.on('end', () => {
  const line = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
  const tools = args[args.indexOf('--tools') + 1];
  if (tools !== '' || !args.includes('--strict-mcp-config')) {
    line({ type: 'result', subtype: 'error_during_execution', is_error: true });
    process.exit(2);
  }
  line({ type: 'system', subtype: 'init' });
  if (input.includes('IGNORE_TERM')) {
    process.on('SIGTERM', () => undefined);
    setInterval(() => undefined, 1_000);
    return;
  }
  if (input.includes('HANG')) {
    setTimeout(() => process.exit(0), 30_000);
    return;
  }
  if (input.includes('ENV') && process.env.FAUVE_GATEWAY_TOKEN !== undefined) {
    line({ type: 'result', subtype: 'error_during_execution', is_error: true });
    process.exit(3);
  }
  if (input.includes('SIGNED_OUT')) {
    line({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: 'Not logged in · Please run /login',
    });
    process.exit(1);
  }
  if (input.includes('FAIL')) {
    process.stderr.write('\u0007not signed\u009b in\n');
    line({ type: 'result', subtype: 'error_during_execution', is_error: true });
    process.exit(1);
  }
  const system = args[args.indexOf('--system-prompt') + 1] ?? '';
  if (input.includes('THINK')) {
    line({ type: 'stream_event', event: { type: 'message_start' } });
    line({
      type: 'stream_event',
      event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } },
    });
  }
  const head = input.includes('SYSTEM') ? system : system.split('\n')[0];
  for (const text of [`[${head}] `, input.trim()]) {
    line({
      type: 'stream_event',
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    });
  }
  line({ type: 'result', subtype: 'success', is_error: false, result: 'ignored' });
});
