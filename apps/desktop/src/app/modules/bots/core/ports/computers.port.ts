import type { Observable } from 'rxjs';
import type {
  ComputerAction,
  ComputerActionAnswer,
  ComputerActionInput,
  ComputerCommand,
  ComputerPlatform,
  ComputerRegistration,
  ComputerResult,
  ComputerView,
} from '@fauve/shared';

export abstract class ComputersPort {
  abstract live(id: string, jpeg: boolean, signal: AbortSignal): Promise<WebSocket>;
  abstract list(): Observable<ComputerView[]>;
  abstract act(id: string, action: ComputerActionInput): Observable<ComputerActionAnswer>;
  abstract poll(
    id: string,
    registration: ComputerRegistration,
    signal: AbortSignal,
  ): Promise<ComputerCommand[]>;
  abstract answer(id: string, commandId: string, result: ComputerResult): Promise<void>;
  abstract unregister(id: string): Promise<void>;
}

export type ComputerPermission = 'screenRecording' | 'accessibility';

export type ComputerShellStatus = {
  readonly supported: boolean;
  readonly platform: ComputerPlatform;
  readonly name: string;
  readonly screenRecording: boolean;
  readonly accessibility: boolean;
  readonly screen: { readonly width: number; readonly height: number } | null;
};

export abstract class ComputerShellPort {
  abstract available(): boolean;
  abstract status(): Promise<ComputerShellStatus>;
  abstract requestPermission(kind: ComputerPermission): Promise<boolean>;
  abstract perform(
    action: ComputerAction,
    capture?: ComputerCommand['capture'],
    expectedScreen?: ComputerCommand['expectedScreen'],
    sequence?: ComputerCommand['sequence'],
  ): Promise<Uint8Array>;
}
