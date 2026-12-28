import { Injectable, inject } from '@angular/core';
import type { ComputerControl } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { ComputerControlPort } from '@/modules/bots/core/ports/computer-control.port';

@Injectable()
export class ComputerControlUseCase {
  private readonly port = inject(ComputerControlPort);

  read(botId: string): Observable<ComputerControl> {
    return this.port.read(botId);
  }

  stop(botId: string): Observable<ComputerControl> {
    return this.port.stop(botId);
  }
}
