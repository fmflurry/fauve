import type { Observable } from 'rxjs';
import type { Bot } from '@/modules/bots/core/models/bot.model';

export abstract class ListBotsPort {
  abstract list(): Observable<Bot[]>;
}
