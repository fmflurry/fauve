import { Injectable, inject } from '@angular/core';
import { ContextEditPort } from '@/modules/bots/core/ports/context-edit.port';

@Injectable()
export class EditContextUseCase {
  readonly port = inject(ContextEditPort);
}
