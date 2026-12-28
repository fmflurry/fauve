import { Injectable, inject } from '@angular/core';
import type {
  ComputerActionAnswer,
  ComputerActionInput,
  ComputerCommand,
  ComputerRegistration,
  ComputerResult,
  ComputerView,
} from '@fauve/shared';
import type { Observable } from 'rxjs';
import { ComputersPort } from '@/modules/bots/core/ports/computers.port';

@Injectable()
export class ComputersUseCase {
  private readonly port = inject(ComputersPort);

  live(id: string, jpeg: boolean, signal: AbortSignal): Promise<WebSocket> {
    return this.port.live(id, jpeg, signal);
  }

  list(): Observable<ComputerView[]> {
    return this.port.list();
  }

  act(id: string, action: ComputerActionInput): Observable<ComputerActionAnswer> {
    return this.port.act(id, action);
  }

  poll(
    id: string,
    registration: ComputerRegistration,
    signal: AbortSignal,
  ): Promise<ComputerCommand[]> {
    return this.port.poll(id, registration, signal);
  }

  answer(id: string, commandId: string, result: ComputerResult): Promise<void> {
    return this.port.answer(id, commandId, result);
  }

  unregister(id: string): Promise<void> {
    return this.port.unregister(id);
  }
}
