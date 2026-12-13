import type { TextFile } from "./ports";

/** A typed JSON file whose writes never interleave. A damaged file is set aside, not overwritten. */
export class JsonFile<T> {
  private value: T | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: TextFile,
    private readonly empty: () => T,
    private readonly parse: (value: unknown) => T | null,
  ) {}

  load(): Promise<T> {
    return this.enqueue(() => this.current());
  }

  /** Applies `change` to the latest content and writes the result. */
  update(change: (value: T) => T): Promise<T> {
    return this.enqueue(async () => {
      const next = change(await this.current());
      await this.file.write(JSON.stringify(next));
      this.value = next;
      return next;
    });
  }

  remove(): Promise<void> {
    return this.enqueue(async () => {
      await this.file.remove();
      this.value = undefined;
    });
  }

  private enqueue<R>(work: () => Promise<R>): Promise<R> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async current(): Promise<T> {
    if (this.value !== undefined) return this.value;
    const stored = await this.file.read();
    if (stored === null) return (this.value = this.empty());
    let parsed: T | null = null;
    try {
      parsed = this.parse(JSON.parse(stored));
    } catch {
      parsed = null;
    }
    if (parsed === null) {
      await this.file.preserve();
      parsed = this.empty();
    }
    return (this.value = parsed);
  }
}
