import type { Observable } from 'rxjs';

export abstract class FullscreenPort {
  abstract enter(): void;
  abstract exit(): void;
  abstract changes(): Observable<boolean>;
}
