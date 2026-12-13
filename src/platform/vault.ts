import { normalizePath, TFile, type App } from "obsidian";
import type { VaultFiles } from "../core/storage/ports";

/** The vault, through Obsidian so its index and links stay right. */
export function vaultFiles(app: App): VaultFiles {
  const { vault } = app;
  const file = (path: string): TFile => {
    const found = vault.getAbstractFileByPath(normalizePath(path));
    if (found instanceof TFile) return found;
    throw new Error(`no such file: ${path}`);
  };
  const ensureFolder = async (path: string) => {
    const parts = normalizePath(path).split("/").slice(0, -1);
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const folder = parts.slice(0, depth).join("/");
      if (vault.getAbstractFileByPath(folder)) continue;
      try {
        await vault.createFolder(folder);
      } catch (error) {
        if (!(await vault.adapter.exists(folder))) throw error;
      }
    }
  };
  return {
    exists: (path) => vault.adapter.exists(normalizePath(path)),
    read: (path) => vault.readBinary(file(path)),
    async create(path, data) {
      if (await vault.adapter.exists(normalizePath(path))) throw new Error(`exists: ${path}`);
      await ensureFolder(path);
      await vault.createBinary(normalizePath(path), data);
    },
    replace: (path, data) => vault.modifyBinary(file(path), data),
    async trash(path) {
      const found = vault.getAbstractFileByPath(normalizePath(path));
      if (found) await app.fileManager.trashFile(found);
    },
    async stat(path) {
      const found = await vault.adapter.stat(normalizePath(path));
      return found?.type === "file" ? { size: found.size, modified: found.mtime } : null;
    },
  };
}
