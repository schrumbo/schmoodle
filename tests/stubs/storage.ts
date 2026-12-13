import type { Remembered, SessionStorage } from "../../src/core/session";
import type { TextFile, VaultFiles } from "../../src/core/storage/ports";

export function memory(): SessionStorage & { data: Remembered; secretValue: string } {
  return {
    data: { address: "" },
    secretValue: "",
    load() {
      return this.data;
    },
    save(next) {
      this.data = next;
      return Promise.resolve();
    },
    secret() {
      return this.secretValue || null;
    },
    setSecret(value) {
      this.secretValue = value;
    },
  };
}

export function file(): TextFile & { text: string | null; preserved: string[] } {
  return {
    text: null,
    preserved: [],
    read() {
      return Promise.resolve(this.text);
    },
    write(text) {
      this.text = text;
      return Promise.resolve();
    },
    remove() {
      this.text = null;
      return Promise.resolve();
    },
    preserve() {
      if (this.text !== null) this.preserved.push(this.text);
      this.text = null;
      return Promise.resolve();
    },
  };
}

export function bytes(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
}

export function vault(): VaultFiles & { files: Map<string, string>; trashed: string[] } {
  const files = new Map<string, string>();
  const trashed: string[] = [];
  return {
    files,
    trashed,
    exists: (path) =>
      Promise.resolve(files.has(path) || [...files.keys()].some((k) => k.startsWith(`${path}/`))),
    read(path) {
      const content = files.get(path);
      if (content === undefined) return Promise.reject(new Error(`missing ${path}`));
      return Promise.resolve(bytes(content));
    },
    create(path, data) {
      const taken = [...files.keys()].some((k) => k.toLowerCase() === path.toLowerCase());
      if (taken) return Promise.reject(new Error(`exists ${path}`));
      files.set(path, new TextDecoder().decode(data));
      return Promise.resolve();
    },
    replace(path, data) {
      if (!files.has(path)) return Promise.reject(new Error(`missing ${path}`));
      files.set(path, new TextDecoder().decode(data));
      return Promise.resolve();
    },
    trash(path) {
      for (const key of [...files.keys()]) {
        if (key === path || key.startsWith(`${path}/`)) files.delete(key);
      }
      trashed.push(path);
      return Promise.resolve();
    },
  };
}
