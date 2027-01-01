import { Injectable, inject } from '@angular/core';
import {
  parseComputerActionAnswer,
  parseComputerList,
  parseComputerPollAnswer,
  type ComputerActionAnswer,
  type ComputerActionInput,
  type ComputerCommand,
  type ComputerRegistration,
  type ComputerResult,
  type ComputerView,
} from '@fauve/shared';
import { Observable, defer, from, map } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { ComputersPort } from '@/modules/bots/core/ports/computers.port';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';

@Injectable()
export class ComputersGatewayAdapter extends ComputersPort {
  private readonly endpoint = inject(GatewayEndpoint);

  async live(id: string, jpeg: boolean, signal: AbortSignal): Promise<WebSocket> {
    const url = new URL(this.endpoint.baseUrl() + '/v1/computers/live', document.baseURI);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const grant = await this.endpoint.post(
      '/v1/computers/' + encodeURIComponent(id) + '/live',
      {},
      signal,
    );
    signal.throwIfAborted();
    if (
      !grant ||
      typeof grant !== 'object' ||
      !('ticket' in grant) ||
      typeof grant.ticket !== 'string'
    ) {
      throw new Error('Live desktop unavailable.');
    }
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    signal.addEventListener('abort', () => socket.close(), { once: true });
    socket.onopen = () => socket.send(JSON.stringify({ ticket: grant.ticket, jpeg }));
    return socket;
  }

  list(): Observable<ComputerView[]> {
    return defer(() => from(this.endpoint.get('/v1/computers'))).pipe(
      map((payload) => {
        const parsed = parseComputerList(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The computer list is invalid');
        }
        return parsed.data.computers;
      }),
    );
  }

  act(id: string, action: ComputerActionInput): Observable<ComputerActionAnswer> {
    return defer(() =>
      from(this.endpoint.post(`/v1/computers/${encodeURIComponent(id)}/actions`, { action })),
    ).pipe(
      map((payload) => {
        const parsed = parseComputerActionAnswer(payload);
        if (!parsed.success) {
          throw new GatewayRequestError('invalid', 'The computer answer is invalid');
        }
        return parsed.data;
      }),
    );
  }

  async poll(
    id: string,
    registration: ComputerRegistration,
    signal: AbortSignal,
  ): Promise<ComputerCommand[]> {
    const response = await this.endpoint.postStream(
      `/v1/computers/${encodeURIComponent(id)}/poll?capture=1&focus=1`,
      registration,
      signal,
    );
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new GatewayRequestError(
        response.status === 403 ? 'computer_taken' : 'unavailable',
        'The gateway refused this computer',
      );
    }
    const parsed = parseComputerPollAnswer(payload);
    if (!parsed.success) {
      throw new GatewayRequestError('invalid', 'The gateway sent an invalid action');
    }
    return parsed.data.commands;
  }

  async answer(id: string, commandId: string, result: ComputerResult): Promise<void> {
    await this.endpoint.post(
      `/v1/computers/${encodeURIComponent(id)}/commands/${encodeURIComponent(commandId)}`,
      result,
    );
  }

  async unregister(id: string): Promise<void> {
    await this.endpoint.delete(`/v1/computers/${encodeURIComponent(id)}`);
  }
}
