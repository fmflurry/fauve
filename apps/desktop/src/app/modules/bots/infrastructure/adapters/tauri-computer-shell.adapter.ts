import { Injectable } from '@angular/core';
import type { ComputerAction, ComputerCommand } from '@fauve/shared';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '@/connection/gateway-connection';
import {
  ComputerShellPort,
  type ComputerPermission,
  type ComputerShellStatus,
} from '@/modules/bots/core/ports/computers.port';

@Injectable()
export class TauriComputerShellAdapter extends ComputerShellPort {
  available(): boolean {
    return isTauriRuntime();
  }

  status(): Promise<ComputerShellStatus> {
    return invoke<ComputerShellStatus>('computer_status');
  }

  requestPermission(kind: ComputerPermission): Promise<boolean> {
    return invoke<boolean>('computer_request_permission', { kind });
  }

  async perform(
    action: ComputerAction,
    capture?: ComputerCommand['capture'],
    expectedScreen?: ComputerCommand['expectedScreen'],
    sequence?: ComputerCommand['sequence'],
  ): Promise<Uint8Array> {
    try {
      return new Uint8Array(
        await invoke<ArrayBuffer>('computer_perform', {
          action,
          capture,
          expectedScreen,
          sequence,
        }),
      );
    } catch (error) {
      throw new Error(typeof error === 'string' ? error : 'The computer could not run the action', {
        cause: error,
      });
    }
  }
}
