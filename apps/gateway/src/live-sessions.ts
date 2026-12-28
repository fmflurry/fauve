export class LiveSessions {
  private readonly held = new Map<string, number>();

  hold(sessionId: string): () => void {
    this.held.set(sessionId, (this.held.get(sessionId) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      const count = (this.held.get(sessionId) ?? 0) - 1;
      if (count > 0) {
        this.held.set(sessionId, count);
      } else {
        this.held.delete(sessionId);
      }
    };
  }

  has(sessionId: string): boolean {
    return this.held.has(sessionId);
  }

  get size(): number {
    return this.held.size;
  }
}
