import { Injectable, inject } from '@angular/core';
import {
  parseSketch,
  parseSketchList,
  type CreateSketchRequest,
  type SendSketchRequest,
  type Sketch,
  type SketchSummary,
  type UpdateSketchRequest,
} from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import { SketchesPort } from '@/modules/bots/core/ports/sketches.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { loadScreenshot } from '@/modules/bots/infrastructure/api/screenshot';

@Injectable()
export class SketchesGatewayAdapter extends SketchesPort {
  private readonly endpoint = inject(GatewayEndpoint);
  private readonly urls = inject(GatewayUrlPort);

  list(): Observable<SketchSummary[]> {
    return request(() => this.endpoint.get('/v1/sketches')).pipe(
      map((payload) => {
        const parsed = parseSketchList(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The sketch list is invalid');
        }
        return parsed.data.sketches;
      }),
    );
  }

  get(sketchId: string): Observable<Sketch> {
    return request(() => this.endpoint.get(sketchPath(sketchId))).pipe(map(sketch));
  }

  create(body: CreateSketchRequest): Observable<Sketch> {
    return request(() => this.endpoint.post('/v1/sketches', body)).pipe(map(sketch));
  }

  update(sketchId: string, patch: UpdateSketchRequest): Observable<Sketch> {
    return request(() => this.endpoint.patch(sketchPath(sketchId), patch)).pipe(map(sketch));
  }

  remove(sketchId: string): Observable<void> {
    return request(() => this.endpoint.delete(sketchPath(sketchId))).pipe(map(() => undefined));
  }

  send(sketchId: string, body: SendSketchRequest): Observable<void> {
    return request(() => this.endpoint.post(`${sketchPath(sketchId)}/send`, body)).pipe(
      map(() => undefined),
    );
  }

  diagram(sketchId: string): Observable<Sketch> {
    return request(() => this.endpoint.post(`${sketchPath(sketchId)}/diagram`, {})).pipe(
      map(sketch),
    );
  }

  picture(screenshotId: string): Observable<string | null> {
    return defer(() =>
      from(
        loadScreenshot(
          this.endpoint.baseUrl(),
          this.urls.token(),
          encodeURIComponent(screenshotId),
        ),
      ),
    );
  }
}

function request(send: () => Promise<unknown>): Observable<unknown> {
  return defer(() => from(send()));
}

function sketchPath(sketchId: string): string {
  return `/v1/sketches/${encodeURIComponent(sketchId)}`;
}

function sketch(payload: unknown): Sketch {
  const parsed = parseSketch(payload);
  if (!parsed.success) {
    throw new GatewayRequestError('invalid', 'The sketch is invalid');
  }
  return parsed.data;
}
