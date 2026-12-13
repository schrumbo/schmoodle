import { MoodleClient, publicConfig, requestToken, type PublicConfig } from "./moodle/client";
import type { Http } from "./moodle/http";
import { parseSite, type Site } from "./moodle/site";

/** Who is signed in where. Holds no secret. */
export interface Account {
  readonly address: string;
  readonly siteName: string;
  readonly userId: number;
  readonly fullName: string;
}

/** What the session keeps between starts. */
export interface Remembered {
  readonly address: string;
  readonly account?: Account;
}

/** Names an account in everything stored for it. */
export function accountKey(account: Account): string {
  return `${account.address}#${account.userId}`;
}

/** Keeps the key and the rest apart, so the key never lands in the vault. */
export interface SessionStorage {
  load(): Remembered;
  save(remembered: Remembered): Promise<void>;
  secret(): string | null;
  setSecret(value: string): void;
}

/** A Moodle found at an address, ready for someone to sign in. */
export interface Found extends PublicConfig {
  readonly site: Site;
}

/** False once the user no longer waits for an answer. */
export type Wanted = () => boolean;

/** Signing in and out. */
export class Session {
  constructor(
    private readonly http: Http,
    private readonly storage: SessionStorage,
  ) {}

  get lastAddress(): string {
    return this.storage.load().address;
  }

  /** The signed-in account with its client, if the key is still on this device. */
  current(): { account: Account; client: MoodleClient } | null {
    const { account } = this.storage.load();
    if (!account) return null;
    const key = this.keyFor(account);
    if (!key) return null;
    const site = parseSite(account.address);
    return { account, client: new MoodleClient(this.http, site, key) };
  }

  async find(address: string): Promise<Found> {
    const site = parseSite(address);
    const config = await publicConfig(this.http, site);
    await this.storage.save({ ...this.storage.load(), address: site.address });
    return { ...config, site };
  }

  async signInWithPassword(
    site: Site,
    username: string,
    password: string,
    wanted: Wanted = () => true,
  ): Promise<void> {
    const key = await requestToken(this.http, site, username.trim(), password);
    await this.adopt(site, key, wanted);
  }

  async signInWithKey(site: Site, key: string, wanted: Wanted = () => true): Promise<void> {
    await this.adopt(site, key.trim(), wanted);
  }

  async signOut(): Promise<void> {
    this.storage.setSecret("");
    await this.storage.save({ address: this.storage.load().address });
  }

  private async adopt(site: Site, key: string, wanted: Wanted): Promise<void> {
    const info = await new MoodleClient(this.http, site, key).siteInfo();
    if (!wanted()) return;
    const account = {
      address: site.address,
      siteName: info.siteName,
      userId: info.userId,
      fullName: info.fullName,
    };
    this.storage.setSecret(JSON.stringify({ address: account.address, userId: info.userId, key }));
    await this.storage.save({ address: site.address, account });
  }

  private keyFor(account: Account): string | null {
    let stored: unknown;
    try {
      stored = JSON.parse(this.storage.secret() ?? "null");
    } catch {
      return null;
    }
    const owner = stored as { address?: unknown; userId?: unknown; key?: unknown } | null;
    if (owner?.address !== account.address || owner.userId !== account.userId) return null;
    return typeof owner.key === "string" ? owner.key : null;
  }
}
