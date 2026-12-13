import { describe, expect, it } from "vitest";
import { md5 } from "../../src/core/moodle/md5";
import { MoodleError } from "../../src/core/moodle/errors";
import { answers, launchPage, parseSite, readKey } from "../../src/core/moodle/site";

function failure(address: string): string {
  try {
    parseSite(address);
  } catch (error) {
    if (error instanceof MoodleError) return error.kind;
  }
  return "accepted";
}

describe("parseSite", () => {
  it.each([
    ["moodle.example.org", "https://moodle.example.org"],
    ["  https://moodle.example.org/  ", "https://moodle.example.org"],
    ["https://uni.example.org/moodle/course/view.php?id=7#x", "https://uni.example.org/moodle"],
    ["webcal://moodle.example.org/calendar/export.php?authtoken=x", "https://moodle.example.org"],
    ["https://me:pw@moodle.example.org/my/", "https://moodle.example.org"],
    ["http://localhost:8000/login/index.php", "http://localhost:8000"],
    ["http://127.0.0.1:8000", "http://127.0.0.1:8000"],
  ])("reads %s", (input, address) => {
    expect(parseSite(input).address).toBe(address);
  });

  it.each([
    ["", "address"],
    ["https://exa mple.org", "address"],
    ["ftp://moodle.example.org", "address"],
    ["http://moodle.example.org", "insecure"],
    ["http://127.0.0.1.example.org", "insecure"],
  ])("rejects %s", (input, kind) => {
    expect(failure(input)).toBe(kind);
  });

  it("asks Moodle to sign in and hand back a link", () => {
    const url = launchPage(parseSite("uni.example.org/moodle"), "p-1");
    expect(url).toBe(
      "https://uni.example.org/moodle/admin/tool/mobile/launch.php?service=moodle_mobile_app&passport=p-1&urlscheme=schmoodle",
    );
    expect(launchPage(parseSite("uni.example.org"), "p", true)).toContain("confirmed=1");
  });

  it("reads a sign-in link, or takes the input as the key", () => {
    const packed = btoa("abc:::the-key:::private");
    expect(readKey(` schmoodle://token=${packed} `)).toEqual({ key: "the-key", siteId: "abc" });
    expect(readKey(`moodlemobile://token=${packed}`).key).toBe("the-key");
    expect(readKey(`schmoodle://token=${packed}/`).key).toBe("the-key");
    expect(readKey(" 0123abc ")).toEqual({ key: "0123abc", siteId: null });
    expect(() => readKey("schmoodle://token=%%%")).toThrow();
    expect(() => readKey(`schmoodle://token=${btoa("only-one-part")}`)).toThrow();
  });

  it("takes a link only from the site and request it was made for", () => {
    const roots = ["https://uni.example.org"];
    const siteId = md5("https://uni.example.org" + "p-1");
    expect(answers(siteId, roots, "p-1")).toBe(true);
    expect(answers(siteId, roots, "p-2")).toBe(false);
    expect(answers(siteId, ["https://other.example.org"], "p-1")).toBe(false);
  });
});
