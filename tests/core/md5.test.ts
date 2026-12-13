import { describe, expect, it } from "vitest";
import { md5 } from "../../src/core/moodle/md5";

describe("md5", () => {
  it.each([
    ["", "d41d8cd98f00b204e9800998ecf8427e"],
    ["abc", "900150983cd24fb0d6963f7d28e17f72"],
    ["1234567890".repeat(8), "57edf4a22be3c955ac49da2e2107b67a"],
  ])("hashes %j", (text, hash) => {
    expect(md5(text)).toBe(hash);
  });
});
