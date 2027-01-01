import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { maxScreenshotBytes } from './computer.js';
import { computerTiming } from './computer-timing.js';
import { HostComputerError, planHostInput, type HostComputerDriver } from './host-computer.js';

const binary = fileURLToPath(new URL('../dist/live-desktop', import.meta.url));
const launch = () => spawn(binary, ['--computer']);
const uncertain = 'The action may have run. Check the screen before continuing.';

class Helper {
  private pending?: { accept: (packet: Buffer) => void; fail: () => void };
  private idle?: NodeJS.Timeout;
  private closed = false;
  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stderr.resume();
    child.on('error', this.close);
    child.on('close', this.close);
    child.stdin.on('error', this.close);
    child.stdout.on('error', this.close);
    child.stdout.on('data', (chunk: Buffer) => {
      if (!this.pending) this.close();
      else this.pending.accept(chunk);
    });
  }

  close = (): void => {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.idle);
    this.pending?.fail();
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGKILL');
  };

  exchange(payload: unknown): Promise<Buffer> {
    if (this.closed || this.pending) return Promise.reject(new Error('Helper unavailable'));
    clearTimeout(this.idle);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(this.close, 20_000);
      const chunks: Buffer[] = [];
      let bytes = 0;
      let expected = 0;
      this.pending = {
        fail: () => {
          clearTimeout(timer);
          this.pending = undefined;
          reject(new Error('Helper disconnected'));
        },
        accept: (chunk) => {
          chunks.push(chunk);
          bytes += chunk.length;
          if (!expected && bytes >= 4) {
            expected = Buffer.concat(chunks, 4).readUInt32BE() + 4;
            if (expected < 5 || expected > maxScreenshotBytes + 5) return this.close();
          }
          if (!expected || bytes < expected) return;
          if (bytes !== expected) return this.close();
          clearTimeout(timer);
          this.pending = undefined;
          this.idle = setTimeout(this.close, 20_000);
          this.idle.unref();
          resolve(Buffer.concat(chunks, bytes).subarray(4));
        },
      };
      this.child.stdin.write(JSON.stringify(payload) + '\n');
    });
  }

  get alive(): boolean {
    return !this.closed;
  }
}

export function nativeComputerDriver(
  legacy: HostComputerDriver,
  start = launch,
): HostComputerDriver {
  let helper: Helper | undefined;
  const close = () => {
    helper?.close();
    helper = undefined;
  };
  return {
    status: () => legacy.status(),
    close,
    async perform(action, capture, pending = () => true, expectedScreen, sequence) {
      if (!pending()) throw new HostComputerError('Action cancelled.');
      const skip = action.kind === 'release' || capture === 'none';
      const region = typeof capture === 'object' ? capture : undefined;
      const preflight = performance.now();
      let posted = false;
      try {
        if (!helper?.alive) helper = new Helper(start());
        const ready = await helper.exchange({
          action: action.kind,
          skip,
          region,
          expectedScreen,
          sequence,
          ...('x' in action ? { x: action.x, y: action.y } : {}),
          tab:
            action.kind === 'key' &&
            action.key === 'Tab' &&
            action.modifiers.every((m) => m === 'shift')
              ? action.modifiers.length
                ? -1
                : 1
              : 0,
          submit:
            (action.kind === 'key' && action.key === 'Return') ||
            (action.kind === 'type' && action.text.includes('\n')),
        });
        computerTiming(action.kind, 'nativePrepare', preflight);
        if (ready[0] === 10)
          throw new HostComputerError('The display changed. Take a new screenshot.');
        if (ready[0] === 11)
          throw new HostComputerError(
            'The focused window or field could not be verified. No input was sent.',
          );
        if (ready[0] !== (sequence ? 12 : 4) || ready.length !== 1)
          throw new Error('No native capture');
        if (!pending()) throw new HostComputerError('Action cancelled.');
        const steps = planHostInput(action, null);
        const startTime = performance.now();
        posted = true;
        const packet = await helper.exchange(steps);
        computerTiming(action.kind, 'nativeExecute', startTime, packet.length - 1);
        if (action.kind === 'release') close();
        if (packet[0] === 7 && skip && packet.length === 1) return null;
        if (packet[0] === 8 && !skip && packet.length > 1) return packet.subarray(1);
        if (packet[0] === 6)
          throw new HostComputerError('Could not construct the requested input.');
        if (packet[0] === 11)
          throw new HostComputerError('Focus changed before dispatch. No input was sent.');
        if (packet[0] === 13)
          throw new HostComputerError(
            'The input may have run. Could not confirm the intended window or field.',
          );
        throw new HostComputerError(
          action.kind === 'screenshot' ? 'Could not capture the screen.' : uncertain,
        );
      } catch (error) {
        close();
        if (action.kind === 'screenshot' && !region && pending())
          return legacy.perform(action, capture, pending);
        if (error instanceof HostComputerError) throw error;
        if (posted)
          throw new HostComputerError(region ? 'Could not capture that region.' : uncertain);
        if (!pending()) throw new HostComputerError('Action cancelled.');
        if (expectedScreen || sequence)
          throw new HostComputerError('Native screen checks unavailable. Use individual tools.');
        return legacy.perform(action, capture, pending);
      }
    },
  };
}
