import type { TextFile, VaultFiles } from "../core/storage/ports";

/** A vault file the user chose. */
export interface PickedFile {
  readonly path: string;
  readonly name: string;
  readonly size: number;
}

/** What a confirmation names before anything happens. */
export interface Question {
  readonly title: string;
  readonly lines: readonly string[];
  readonly confirm: string;
  readonly destructive?: boolean;
}

/** Moodle's own sign-in in a window; only where the app can open one. */
export interface SignInBrowser {
  /**
   * Loads `url`, then `next`, and shows the window. `link` resolves with the address Moodle
   * ends with, or null when the window was closed.
   */
  open(url: string, next: string | null): { readonly link: Promise<string | null>; close(): void };
}

/** Everything the UI needs from Obsidian. */
export interface Host {
  readonly vault: VaultFiles;
  readonly signInBrowser: SignInBrowser | null;
  /** Ties pasted sign-in links to this device; stays the same across restarts. */
  readonly signInPassport: string;
  /** A file in the plugin's folder, for state that is not the user's content. */
  dataFile(name: string): TextFile;
  open(path: string): Promise<void>;
  /** A note the user picks, or null. */
  pickFile(filter: (path: string) => boolean): Promise<PickedFile | null>;
  /** The note that was last active, if any. */
  activeNote(): PickedFile | null;
  markdownToHtml(markdown: string, sourcePath: string): Promise<string>;
  htmlToMarkdown(html: string): string;
  /** Calls `moved` when the user renames or moves something in the vault. */
  onRename(moved: (from: string, to: string) => void): void;
  confirm(question: Question): Promise<boolean>;
  notice(message: string): void;
}
