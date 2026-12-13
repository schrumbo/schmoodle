import type { MoodleClient } from "../../core/moodle/client";
import { MoodleError } from "../../core/moodle/errors";
import { accountKey, type Account } from "../../core/session";
import type { Cache } from "../../core/storage/cache";
import { describe } from "./failure";

/** What a resource needs from the signed-in app. */
export interface ResourceContext {
  current(): { account: Account; client: MoodleClient } | null;
  readonly cache: Cache;
  report(error: unknown): void;
  expire(): Promise<void>;
}

const FRESH_MS = 5 * 60_000;

/** Something fetched from Moodle: shown from the cache at once, refreshed in place. */
export class Resource<T> {
  value = $state.raw<T | null>(null);
  fetchedAt = $state<number | null>(null);
  busy = $state(false);
  error = $state("");
  private restored: Promise<void> | null = null;
  private running: Promise<void> | null = null;
  private generation = 0;

  constructor(
    private readonly context: ResourceContext,
    private readonly key: string,
    private readonly load: (client: MoodleClient, account: Account) => Promise<T>,
  ) {}

  /** Makes sure something recent is shown. */
  async ensure(maxAge = FRESH_MS): Promise<void> {
    await this.restore();
    if (this.fetchedAt === null || Date.now() - this.fetchedAt > maxAge) await this.refresh();
  }

  /** Fetches again; callers during a fetch share it. */
  refresh(): Promise<void> {
    this.running ??= this.fetch().finally(() => (this.running = null));
    return this.running;
  }

  /** Changes what is shown and cached, for something Moodle has just confirmed. */
  async change(update: (value: T) => T): Promise<void> {
    if (this.value === null) return;
    this.value = update(this.value);
    const current = this.context.current();
    if (!current) return;
    const owner = accountKey(current.account);
    await this.context.cache.write(owner, this.key, this.value, this.fetchedAt ?? Date.now());
  }

  /** Forgets everything; a late answer is ignored. */
  reset(): void {
    this.generation += 1;
    this.value = null;
    this.fetchedAt = null;
    this.busy = false;
    this.error = "";
    this.restored = null;
    this.running = null;
  }

  private restore(): Promise<void> {
    this.restored ??= (async () => {
      const current = this.context.current();
      if (!current) return;
      const generation = this.generation;
      const cached = await this.context.cache.read<T>(accountKey(current.account), this.key);
      if (!cached || generation !== this.generation || this.value !== null) return;
      this.value = cached.value;
      this.fetchedAt = cached.fetchedAt;
    })();
    return this.restored;
  }

  private async fetch(): Promise<void> {
    const current = this.context.current();
    if (!current) return;
    const generation = this.generation;
    const wanted = () => generation === this.generation;
    this.busy = true;
    this.error = "";
    try {
      const value = await this.load(current.client, current.account);
      if (!wanted()) return;
      this.value = value;
      this.fetchedAt = Date.now();
      const owner = accountKey(current.account);
      await this.context.cache.write(owner, this.key, value, this.fetchedAt);
    } catch (error) {
      if (!wanted()) return;
      if (error instanceof MoodleError && error.kind === "key-invalid") {
        await this.context.expire();
      } else {
        this.error = describe(error, (reason) => this.context.report(reason));
      }
    } finally {
      if (wanted()) this.busy = false;
    }
  }
}
