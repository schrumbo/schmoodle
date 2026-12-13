import { record, text } from "../moodle/parse";

/** What the user can change. */
export interface Settings {
  /** Vault folder that downloads go into. */
  readonly folder: string;
}

export const DEFAULT_SETTINGS: Settings = { folder: "Schmoodle" };

/** Settings from disk, with anything missing or odd replaced by its default. */
export function parseSettings(value: unknown): Settings {
  const stored = record(value);
  return { folder: text(stored["folder"]).trim() || DEFAULT_SETTINGS.folder };
}
