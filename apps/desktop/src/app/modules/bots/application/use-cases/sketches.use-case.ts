import { Injectable, inject } from '@angular/core';
import type {
  CreateSketchRequest,
  SendSketchRequest,
  Sketch,
  SketchSummary,
  UpdateSketchRequest,
} from '@fauve/shared';
import type { Observable } from 'rxjs';
import { SketchesPort } from '@/modules/bots/core/ports/sketches.port';

@Injectable()
export class SketchesUseCase {
  private readonly port = inject(SketchesPort);

  list(): Observable<SketchSummary[]> {
    return this.port.list();
  }

  get(sketchId: string): Observable<Sketch> {
    return this.port.get(sketchId);
  }

  create(request: CreateSketchRequest): Observable<Sketch> {
    return this.port.create(request);
  }

  update(sketchId: string, patch: UpdateSketchRequest): Observable<Sketch> {
    return this.port.update(sketchId, patch);
  }

  remove(sketchId: string): Observable<void> {
    return this.port.remove(sketchId);
  }

  send(sketchId: string, request: SendSketchRequest): Observable<void> {
    return this.port.send(sketchId, request);
  }

  diagram(sketchId: string): Observable<Sketch> {
    return this.port.diagram(sketchId);
  }

  picture(screenshotId: string): Observable<string | null> {
    return this.port.picture(screenshotId);
  }
}
