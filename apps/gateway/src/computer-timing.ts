import { channel } from 'node:diagnostics_channel';
import type { ComputerAction } from '@fauve/shared';

const timings = channel('fauve.computer');

export function computerTiming(
  action: ComputerAction['kind'],
  stage:
    | 'queue'
    | 'approval'
    | 'input'
    | 'capture'
    | 'command'
    | 'status'
    | 'nativePrepare'
    | 'nativeExecute',
  start: number,
  bytes?: number,
): void {
  if (timings.hasSubscribers) {
    timings.publish({ action, stage, ms: performance.now() - start, bytes });
  }
}
