export const toolBatchingInstruction =
  'When you need several independent reads, searches, lookups, or tool calls whose inputs do not depend on each other, issue them together in a single turn rather than one per turn, so they execute in parallel with one context read. Reserve separate turns for steps that depend on an earlier result.';

export class ParallelStepPool<Event> {
  private readonly active = new Set<Promise<void>>();

  constructor(private readonly emit: (event: Event) => void) {}

  get size(): number {
    return this.active.size;
  }

  launch(task: AsyncIterable<Event>, onError?: (error: unknown) => void): void {
    const run = (async () => {
      try {
        for await (const event of task) {
          this.emit(event);
        }
      } catch (error: unknown) {
        onError?.(error);
      }
    })();
    this.active.add(run);
    void run.finally(() => {
      this.active.delete(run);
    });
  }

  async drain(): Promise<void> {
    while (this.active.size > 0) {
      await Promise.all([...this.active]);
    }
  }
}

export function takeMatchingBatch<Item, Match extends Item>(
  queue: Item[],
  predicate: (item: Item) => item is Match,
  maxBatch = 16,
): Match[] {
  const batch: Match[] = [];
  let index = 0;
  while (index < queue.length && batch.length < maxBatch) {
    const item = queue[index];
    if (item !== undefined && predicate(item)) {
      batch.push(item);
      queue.splice(index, 1);
    } else {
      index += 1;
    }
  }
  return batch;
}
