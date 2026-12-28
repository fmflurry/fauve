import type {
  CreateSketchRequest,
  SendSketchRequest,
  Sketch,
  SketchSummary,
  UpdateSketchRequest,
} from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class SketchesPort {
  abstract list(): Observable<SketchSummary[]>;
  abstract get(sketchId: string): Observable<Sketch>;
  abstract create(request: CreateSketchRequest): Observable<Sketch>;
  abstract update(sketchId: string, patch: UpdateSketchRequest): Observable<Sketch>;
  abstract remove(sketchId: string): Observable<void>;
  abstract send(sketchId: string, request: SendSketchRequest): Observable<void>;
  abstract diagram(sketchId: string): Observable<Sketch>;
  abstract picture(screenshotId: string): Observable<string | null>;
}
