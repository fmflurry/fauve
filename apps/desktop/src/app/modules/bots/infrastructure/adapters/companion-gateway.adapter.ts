import { Injectable, inject } from '@angular/core';
import {
  companionPresetsSchema,
  companionResultsSchema,
  parseCompanionAnswer,
  type CompanionAnswer,
  type CompanionPreset,
  type CompanionRequest,
  type CompanionInbox,
  type CompanionReadChange,
  type SaveCompanionPreset,
} from '@fauve/shared';
import { defer, type Observable } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { CompanionPort } from '@/modules/bots/core/ports/companion.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

const presetsPath = '/v1/companion/presets';

function readPresets(request: () => Promise<unknown>): Observable<readonly CompanionPreset[]> {
  return defer(async () => {
    const answer = companionPresetsSchema.safeParse(await request());
    if (!answer.success) {
      throw new GatewayRequestError('invalid_json', 'The server answered something unexpected');
    }
    return answer.data.presets;
  });
}

@Injectable()
export class CompanionGatewayAdapter extends CompanionPort {
  private readonly endpoint = inject(GatewayEndpoint);

  results(): Observable<CompanionInbox> {
    return this.inbox(() => this.endpoint.get('/v1/companion/results'));
  }

  setRead(change: CompanionReadChange): Observable<CompanionInbox> {
    return this.inbox(() => this.endpoint.put('/v1/companion/results/read', change));
  }

  markRead(id: string): Observable<CompanionInbox> {
    return this.inbox(() =>
      this.endpoint.put('/v1/companion/results/' + encodeURIComponent(id) + '/read'),
    );
  }

  private inbox(request: () => Promise<unknown>): Observable<CompanionInbox> {
    return defer(async () => {
      const answer = companionResultsSchema.safeParse(await request());
      if (!answer.success) {
        throw new GatewayRequestError('invalid_json', 'The routine results are invalid');
      }
      return answer.data;
    });
  }

  presets(): Observable<readonly CompanionPreset[]> {
    return readPresets(() => this.endpoint.get(presetsPath));
  }

  savePreset(preset: SaveCompanionPreset): Observable<readonly CompanionPreset[]> {
    return readPresets(() => this.endpoint.post(presetsPath, preset));
  }

  deletePreset(id: string): Observable<readonly CompanionPreset[]> {
    return readPresets(() => this.endpoint.delete(presetsPath + '/' + encodeURIComponent(id)));
  }

  awaken(request: CompanionRequest): Observable<CompanionAnswer> {
    return defer(async () => {
      const answer = parseCompanionAnswer(await this.endpoint.post('/v1/companion', request));
      if (answer === null) {
        throw new GatewayRequestError('invalid_json', 'The server answered something unexpected');
      }
      return answer;
    });
  }
}
