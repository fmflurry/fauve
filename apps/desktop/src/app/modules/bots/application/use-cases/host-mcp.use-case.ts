import { Injectable, inject } from '@angular/core';
import type { HostMcpHttpServer, HostMcpStatus } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { HostMcpPort } from '@/modules/bots/core/ports/host-mcp.port';

@Injectable()
export class HostMcpUseCase {
  private readonly port = inject(HostMcpPort);

  list(): Observable<HostMcpStatus[]> {
    return this.port.servers();
  }

  save(servers: readonly HostMcpHttpServer[]): Observable<HostMcpStatus[]> {
    return this.port.saveServers(servers);
  }
}
