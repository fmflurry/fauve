import type { Observable } from 'rxjs';
import type { HostMcpHttpServer, HostMcpStatus } from '@fauve/shared';

export abstract class HostMcpPort {
  abstract servers(): Observable<HostMcpStatus[]>;
  abstract saveServers(servers: readonly HostMcpHttpServer[]): Observable<HostMcpStatus[]>;
}
