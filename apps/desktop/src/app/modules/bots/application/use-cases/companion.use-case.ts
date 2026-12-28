import { Injectable, inject } from '@angular/core';
import { CompanionPort } from '@/modules/bots/core/ports/companion.port';

@Injectable()
export class CompanionUseCase {
  readonly port = inject(CompanionPort);
}
