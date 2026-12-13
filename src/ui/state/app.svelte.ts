import type { MoodleClient } from "../../core/moodle/client";
import type { Http } from "../../core/moodle/http";
import { DEFAULT_SETTINGS, parseSettings, type Settings } from "../../core/settings/settings";
import { JsonFile } from "../../core/storage/json-file";
import { accountKey, Session, type Account, type SessionStorage } from "../../core/session";
import { Cache } from "../../core/storage/cache";
import { t } from "../../i18n";
import type { Host } from "../host";
import { Resource, type ResourceContext } from "./resource.svelte";
import { SignIn } from "./signin.svelte";

/** What every open view shares; one per plugin. */
export class App implements ResourceContext {
  account = $state.raw<Account | null>(null);
  justSignedIn = false;
  settings = $state.raw<Settings>(DEFAULT_SETTINGS);
  private readonly settingsFile: JsonFile<Settings>;
  readonly signIn: SignIn;
  readonly cache: Cache;
  private readonly session: Session;
  private resources: Record<string, Resource<unknown>> = {};
  private features: Record<symbol, unknown> = {};
  private endings: (() => void)[] = [];

  constructor(
    readonly host: Host,
    http: Http,
    storage: SessionStorage,
    readonly report: (error: unknown) => void = (error) => console.error(error),
  ) {
    this.session = new Session(http, storage);
    this.cache = new Cache(host.dataFile("cache.json"));
    this.settingsFile = new JsonFile(
      host.dataFile("settings.json"),
      () => DEFAULT_SETTINGS,
      parseSettings,
    );
    this.account = this.session.current()?.account ?? null;
    this.signIn = new SignIn(
      host.signInBrowser,
      host.signInPassport,
      this.session,
      () => {
        this.justSignedIn = true;
        this.account = this.session.current()?.account ?? null;
      },
      report,
    );
  }

  async loadSettings(): Promise<void> {
    this.settings = await this.settingsFile.load();
  }

  async changeSettings(change: Partial<Settings>): Promise<void> {
    this.settings = await this.settingsFile.update((settings) => ({ ...settings, ...change }));
  }

  current(): { account: Account; client: MoodleClient } | null {
    return this.account ? this.session.current() : null;
  }

  /** The signed-in account with its client; only for actions offered while signed in. */
  required(): { account: Account; client: MoodleClient; owner: string } {
    const current = this.current();
    if (!current) throw new Error("not signed in");
    return { ...current, owner: accountKey(current.account) };
  }

  /** The one resource called `key`, created on first use. */
  resource<T>(
    key: string,
    load: (client: MoodleClient, account: Account) => Promise<T>,
  ): Resource<T> {
    this.resources[key] ??= new Resource<unknown>(this, key, load);
    return this.resources[key] as Resource<T>;
  }

  /** A feature's own state, one per app, gone on sign out. */
  feature<T>(id: symbol, create: () => T): T {
    this.features[id] ??= create();
    return this.features[id] as T;
  }

  /** Runs `ending` once the account is signed out. */
  onSignOut(ending: () => void): void {
    this.endings.push(ending);
  }

  async refreshAll(): Promise<void> {
    await Promise.all(Object.values(this.resources).map((resource) => resource.refresh()));
  }

  async signOut(): Promise<void> {
    this.signIn.back();
    this.account = null;
    for (const resource of Object.values(this.resources)) resource.reset();
    this.resources = {};
    for (const ending of this.endings) ending();
    this.endings = [];
    this.features = {};
    await this.session.signOut();
    await this.cache.clear();
  }

  async expire(): Promise<void> {
    await this.signOut();
    this.signIn.error = t("expired");
  }
}
