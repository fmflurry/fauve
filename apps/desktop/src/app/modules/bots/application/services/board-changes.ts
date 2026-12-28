import { Injectable } from '@angular/core';
import { Subject, type Observable } from 'rxjs';

@Injectable()
export class BoardChanges {
  private readonly subject = new Subject<string | null>();

  readonly changes: Observable<string | null> = this.subject.asObservable();

  tell(boardId: string | null): void {
    this.subject.next(boardId);
  }
}
