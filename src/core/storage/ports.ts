/** One small text file on this device. */
export interface TextFile {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  remove(): Promise<void>;
  /** Keeps the current content aside under another name, so nothing is lost. */
  preserve(): Promise<void>;
}

/** The files of the user's vault; paths are vault relative with `/`. */
export interface VaultFiles {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<ArrayBuffer>;
  /** Writes a new file, creating folders; rejects if something is already there. */
  create(path: string, data: ArrayBuffer): Promise<void>;
  /** Replaces the content of an existing file. */
  replace(path: string, data: ArrayBuffer): Promise<void>;
  /** Moves a file or folder to the trash the user chose in Obsidian. */
  trash(path: string): Promise<void>;
  /** Size and time of a file, so unchanged files need not be read; null when there is none. */
  stat?(path: string): Promise<{ readonly size: number; readonly modified: number } | null>;
}
