import { Injectable } from '@angular/core';
import { Subject, type Observable } from 'rxjs';

@Injectable()
export class SketchChanges {
  private readonly subject = new Subject<void>();

  readonly changes: Observable<void> = this.subject.asObservable();

  tell(): void {
    this.subject.next();
  }
}
