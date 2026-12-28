type LoginStatus = Promise<boolean | null>;

const statusCacheMs = 30_000;

export class LoginStatusCache {
  private readonly checks = new Map<
    string,
    { started: number; pending: boolean; read: LoginStatus }
  >();

  get(agentId: string, fresh: boolean): LoginStatus | undefined {
    const check = this.checks.get(agentId);
    if (!check) return undefined;
    // A refresh skips old answers but shares a CLI check that is still running.
    if (check.pending || (!fresh && Date.now() - check.started < statusCacheMs)) return check.read;
    return undefined;
  }

  set(agentId: string, read: LoginStatus): LoginStatus {
    const check = { started: Date.now(), pending: true, read };
    check.read = read.finally(() => {
      check.pending = false;
    });
    this.checks.set(agentId, check);
    return check.read;
  }

  delete(agentId: string): void {
    this.checks.delete(agentId);
  }

  clear(): void {
    this.checks.clear();
  }
}
