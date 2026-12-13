import { describe, expect, it } from "vitest";
import { Cache } from "../../src/core/storage/cache";
import { JsonFile } from "../../src/core/storage/json-file";
import { file } from "../stubs/storage";

const numbers = (value: unknown) => (Array.isArray(value) ? (value as number[]) : null);

describe("JsonFile", () => {
  it("applies updates in order even when they overlap", async () => {
    const storage = file();
    const json = new JsonFile<number[]>(storage, () => [], numbers);
    await Promise.all([1, 2, 3].map((n) => json.update((all) => [...all, n])));
    expect(storage.text).toBe("[1,2,3]");
  });

  it("sets a damaged file aside instead of overwriting it", async () => {
    const storage = file();
    storage.text = "{half";
    const json = new JsonFile<number[]>(storage, () => [], numbers);
    await json.update((all) => [...all, 1]);
    expect(storage.preserved).toEqual(["{half"]);
    expect(storage.text).toBe("[1]");
  });
});

describe("Cache", () => {
  it("never hands one account another's entries", async () => {
    const storage = file();
    const cache = new Cache(storage);
    await cache.write("a#1", "courses", ["x"], 5);
    await expect(cache.read("a#1", "courses")).resolves.toEqual({ fetchedAt: 5, value: ["x"] });
    await expect(cache.read("a#2", "courses")).resolves.toBeNull();
    await cache.write("a#2", "other", 1, 6);
    await expect(cache.read("a#1", "courses")).resolves.toBeNull();
  });
});
