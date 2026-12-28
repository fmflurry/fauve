import { Injectable } from '@angular/core';
import { Subject, type Observable } from 'rxjs';

@Injectable()
export class SessionChanges {
  private readonly subject = new Subject<string | null>();

  readonly changes: Observable<string | null> = this.subject.asObservable();

  tell(botId: string | null): void {
    this.subject.next(botId);
  }
}
