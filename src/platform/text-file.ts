import { normalizePath, type Plugin } from "obsidian";
import type { TextFile } from "../core/storage/ports";

/** A file in the plugin's own folder, replaced through a temporary copy. */
export function textFile(plugin: Plugin, name: string): TextFile {
  const { adapter, configDir } = plugin.app.vault;
  const folder = plugin.manifest.dir ?? `${configDir}/plugins/${plugin.manifest.id}`;
  const path = normalizePath(`${folder}/${name}`);
  const next = `${path}.new`;
  const remove = async (target: string) => {
    if (await adapter.exists(target)) await adapter.remove(target);
  };
  return {
    async read() {
      if (await adapter.exists(path)) return adapter.read(path);
      return (await adapter.exists(next)) ? adapter.read(next) : null;
    },
    async write(text) {
      await adapter.write(next, text);
      await remove(path);
      await adapter.rename(next, path);
    },
    async remove() {
      await remove(next);
      await remove(path);
    },
    async preserve() {
      if (await adapter.exists(path)) await adapter.rename(path, `${path}.damaged-${Date.now()}`);
    },
  };
}
