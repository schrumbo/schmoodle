import type { VaultFiles } from "../../src/core/storage/ports";
import { bytes } from "../stubs/storage";

interface Stored {
  path: string;
  content: string;
  modified: number;
}

/** A vault on a case-insensitive disk that, like Obsidian, reads only exact paths. */
export function disk() {
  let clock = 1000;
  const stored = new Map<string, Stored>();
  const key = (path: string) => path.toLowerCase();
  const exact = (path: string) => {
    const found = stored.get(key(path));
    return found?.path === path ? found : undefined;
  };
  const isFolder = (path: string) => [...stored.keys()].some((k) => k.startsWith(`${key(path)}/`));
  const put = (path: string, content: string) => {
    clock += 1;
    stored.set(key(path), { path, content, modified: clock });
  };
  const calls = { read: 0, replaced: [] as string[] };
  const vault: VaultFiles = {
    exists: (path) => Promise.resolve(stored.has(key(path)) || isFolder(path)),
    read(path) {
      const found = exact(path);
      calls.read += 1;
      return found ? Promise.resolve(bytes(found.content)) : Promise.reject(new Error(path));
    },
    create(path, data) {
      if (stored.has(key(path)) || isFolder(path))
        return Promise.reject(new Error(`exists ${path}`));
      put(path, new TextDecoder().decode(data));
      return Promise.resolve();
    },
    replace(path, data) {
      if (!exact(path)) return Promise.reject(new Error(`missing ${path}`));
      calls.replaced.push(path);
      put(path, new TextDecoder().decode(data));
      return Promise.resolve();
    },
    trash(path) {
      stored.delete(key(path));
      return Promise.resolve();
    },
    stat(path) {
      const found = exact(path);
      return Promise.resolve(
        found ? { size: bytes(found.content).byteLength, modified: found.modified } : null,
      );
    },
  };
  return {
    vault,
    calls,
    write: put,
    delete: (path: string) => void stored.delete(key(path)),
    content: (path: string) => exact(path)?.content,
    paths: () => [...stored.values()].map((file) => file.path).sort(),
    move(from: string, to: string) {
      for (const [k, file] of [...stored]) {
        if (file.path === from || file.path.startsWith(`${from}/`)) {
          stored.delete(k);
          const path = `${to}${file.path.slice(from.length)}`;
          stored.set(key(path), { ...file, path });
        }
      }
    },
  };
}
