import { MoodleError } from "../../core/moodle/errors";
import { answers, isKeyLink, launchPage, loginPage, readKey } from "../../core/moodle/site";
import type { Found, Session, Wanted } from "../../core/session";
import type { SignInBrowser } from "../host";
import { describe } from "./failure";

/** The sign-in form's state; it survives closing the view. */
export class SignIn {
  found = $state.raw<Found | null>(null);
  busy = $state(false);
  error = $state("");
  address = $state("");
  username = $state("");
  private generation = 0;
  private opened: { close(): void } | null = null;
  constructor(
    readonly browser: SignInBrowser | null,
    readonly passport: string,
    private readonly session: Session,
    private readonly done: () => void,
    private readonly report: (error: unknown) => void,
  ) {
    this.address = session.lastAddress;
  }

  find(): Promise<void> {
    return this.run(async (wanted) => {
      const found = await this.session.find(this.address);
      if (!wanted()) return;
      this.found = found;
      this.address = found.site.address;
    });
  }

  /** Stops waiting; a late answer is ignored. */
  cancel(): void {
    this.generation += 1;
    this.opened?.close();
    this.opened = null;
    this.busy = false;
    this.error = "";
  }

  back(): void {
    this.cancel();
    this.found = null;
  }

  withPassword(password: string): Promise<void> {
    return this.enter((found, wanted) =>
      this.session.signInWithPassword(found.site, this.username, password, wanted),
    );
  }

  /** Takes a pasted sign-in link or app key. */
  withKey(input: string): Promise<void> {
    return this.enter((found, wanted) => this.take(found, input, this.passport, wanted));
  }

  /** Opens Moodle's sign-in in a window and takes what it ends with. */
  inBrowser(): Promise<void> {
    const browser = this.browser;
    if (!browser) return Promise.resolve();
    return this.enter(async (found, wanted) => {
      const passport = crypto.randomUUID();
      const opened = browser.open(
        launchPage(found.site, passport),
        found.login === "password" ? loginPage(found.site) : null,
      );
      this.opened = opened;
      const link = await opened.link;
      if (!link || !isKeyLink(link) || !wanted()) return false;
      await this.take(found, link, passport, wanted);
      return true;
    });
  }

  private async take(found: Found, input: string, passport: string, wanted: Wanted) {
    const { key, siteId } = readKey(input);
    if (siteId !== null && !answers(siteId, found.roots, passport)) {
      throw new MoodleError("sign-in-link");
    }
    await this.session.signInWithKey(found.site, key, wanted);
  }

  private enter(attempt: (found: Found, wanted: Wanted) => Promise<boolean | void>): Promise<void> {
    const found = this.found;
    if (!found) return Promise.resolve();
    return this.run(async (wanted) => {
      if ((await attempt(found, wanted)) === false || !wanted()) return;
      this.found = null;
      this.done();
    });
  }

  private async run(work: (wanted: Wanted) => Promise<void>): Promise<void> {
    if (this.busy) return;
    const generation = ++this.generation;
    const wanted = () => generation === this.generation;
    this.busy = true;
    this.error = "";
    try {
      await work(wanted);
    } catch (error) {
      if (wanted()) this.error = describe(error, this.report);
    } finally {
      if (wanted()) this.busy = false;
    }
  }
}
