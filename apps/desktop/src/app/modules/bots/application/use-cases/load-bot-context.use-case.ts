import { Injectable, inject } from '@angular/core';
import type {
  AutonomyView,
  AutonomyEdit,
  CreateRoutineRequest,
  UpdateRoutineRequest,
} from '@fauve/shared';
import type { Observable } from 'rxjs';
import {
  BotContextPort,
  type BotContextView,
  type IssuedHookSecret,
} from '@/modules/bots/core/ports/bot-context.port';

@Injectable()
export class LoadBotContextUseCase {
  private readonly port = inject(BotContextPort);

  autonomy(botId: string, edit?: AutonomyEdit): Observable<AutonomyView> | undefined {
    return this.port.autonomy?.(botId, edit);
  }

  execute(botId: string): Observable<BotContextView> {
    return this.port.loadContext(botId);
  }

  createRoutine(botId: string, input: CreateRoutineRequest): Observable<IssuedHookSecret | null> {
    return this.port.createRoutine(botId, input);
  }

  renewHookSecret(botId: string, routineId: string): Observable<IssuedHookSecret> {
    return this.port.renewHookSecret(botId, routineId);
  }

  updateRoutine(botId: string, routineId: string, patch: UpdateRoutineRequest): Observable<void> {
    return this.port.updateRoutine(botId, routineId, patch);
  }

  deleteRoutine(botId: string, routineId: string): Observable<void> {
    return this.port.deleteRoutine(botId, routineId);
  }

  takeover(botId: string): Observable<string> {
    return this.port.takeover(botId);
  }

  release(botId: string): Observable<string> {
    return this.port.release(botId);
  }

  open(botId: string, url?: string): Observable<string> {
    return this.port.open(botId, url);
  }

  startSignIn(botId: string, url?: string): Observable<string> {
    return this.port.startSignIn(botId, url);
  }

  finishSignIn(botId: string): Observable<string> {
    return this.port.finishSignIn(botId);
  }
}
