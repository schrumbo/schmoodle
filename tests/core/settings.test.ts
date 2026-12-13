import { describe, expect, it } from "vitest";
import { safePath } from "../../src/core/files/names";
import { parseSettings } from "../../src/core/settings/settings";

describe("the download folder as typed", () => {
  it.each([
    ["  Uni/Moodle/ ", "Uni/Moodle"],
    ["Uni\\Kurse", "Uni/Kurse"],
    ["../../etc", "etc"],
    ["/.obsidian/plugins", "obsidian/plugins"],
  ])("cleans %s", (input, folder) => {
    expect(safePath(input)).toBe(folder);
  });

  it.each(["", " ", "..", "/", "???"])("leaves nothing of %j", (input) => {
    expect(safePath(input)).toBe("");
  });
});

describe("parseSettings", () => {
  it("falls back to the default folder", () => {
    expect(parseSettings({ folder: "  " })).toEqual({ folder: "Schmoodle" });
    expect(parseSettings(null)).toEqual({ folder: "Schmoodle" });
  });
});
