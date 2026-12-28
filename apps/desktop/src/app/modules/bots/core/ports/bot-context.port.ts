import type {
  AutonomyView,
  AutonomyEdit,
  CreateRoutineRequest,
  RoutineView,
  UpdateRoutineRequest,
} from '@fauve/shared';
import type { Observable } from 'rxjs';

export type BotContextView = {
  readonly memory: string;
  readonly skills: string;
  readonly mcp: string;
  readonly browserPhase: string;
  readonly workspace: string;
  readonly routines: readonly RoutineView[];
};

export type IssuedHookSecret = { readonly routineId: string; readonly secret: string };

export abstract class BotContextPort {
  autonomy?(botId: string, edit?: AutonomyEdit): Observable<AutonomyView>;
  abstract loadContext(botId: string): Observable<BotContextView>;
  abstract createRoutine(
    botId: string,
    input: CreateRoutineRequest,
  ): Observable<IssuedHookSecret | null>;
  abstract renewHookSecret(botId: string, routineId: string): Observable<IssuedHookSecret>;
  abstract updateRoutine(
    botId: string,
    routineId: string,
    patch: UpdateRoutineRequest,
  ): Observable<void>;
  abstract deleteRoutine(botId: string, routineId: string): Observable<void>;
  abstract takeover(botId: string): Observable<string>;
  abstract release(botId: string): Observable<string>;
  abstract open(botId: string, url?: string): Observable<string>;
  abstract startSignIn(botId: string, url?: string): Observable<string>;
  abstract finishSignIn(botId: string): Observable<string>;
}
