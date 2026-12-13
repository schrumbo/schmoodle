import { describe, expect, it } from "vitest";
import { safeName, safePath, withSuffix } from "../../src/core/files/names";

describe("safeName", () => {
  it.each([
    ["Übersicht [#].md", "Übersicht.md"],
    ["Aufgabe #1 [alt].txt", "Aufgabe 1 alt.txt"],
    ["Material [#1]: Übungen & Lösungen", "Material 1 - Übungen & Lösungen"],
    ['a*b?c"d<e>f|g^h.pdf', "a b c d e f g h.pdf"],
    ["AC/DC\\notes.pdf", "AC-DC-notes.pdf"],
    ["trailing. . .", "trailing"],
    ["  .hidden  ", "hidden"],
    ["CON", "CON_"],
    ["con.tar.gz", "con_.tar.gz"],
    ["LPT1 .txt", "LPT1_.txt"],
    ["Console.log", "Console.log"],
    ["tab\there\u202egnp.exe", "tab here gnp.exe"],
    ["U\u0308bung.md", "Übung.md"],
  ])("turns %j into %j", (from, to) => {
    expect(safeName(from, "file")).toBe(to);
  });

  it.each(["", "..", ".", "///", "[#]", " . "])("falls back for %j", (name) => {
    expect(safeName(name, "file")).toBe(name === "///" ? "-" : "file");
  });

  it("bounds the length and keeps the extension", () => {
    const long = safeName(`${"a".repeat(300)}.pdf`, "file");
    expect([...long]).toHaveLength(100);
    expect(long.endsWith(".pdf")).toBe(true);
    const wide = safeName(`${"😀".repeat(100)}.pdf`, "file");
    expect(new TextEncoder().encode(wide).length).toBeLessThanOrEqual(200);
    expect(wide.endsWith("😀.pdf")).toBe(true);
    expect([...withSuffix(long, " (2)")]).toHaveLength(100);
    expect(withSuffix(long, " (2)").endsWith("a (2).pdf")).toBe(true);
  });

  it("gives the same result when applied twice", () => {
    for (const name of ["Übersicht [#].md", "CON", `${"a. ".repeat(80)}.md`, "a : b"]) {
      const once = safeName(name, "file");
      expect(safeName(once, "file")).toBe(once);
    }
  });
});

describe("safePath", () => {
  it("cannot leave the vault", () => {
    expect(safePath("../../etc/./passwd")).toBe("etc/passwd");
    expect(safePath("/Uni//Files/")).toBe("Uni/Files");
    expect(safePath("..\\..")).toBe("");
  });
});
