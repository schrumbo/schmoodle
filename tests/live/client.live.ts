import { describe, expect, it } from "vitest";
import { publicConfig } from "../../src/core/moodle/client";
import { fetchCourses } from "../../src/core/moodle/courses";
import { http, signIn, site } from "./moodle";

describe("local Moodle", () => {
  it("says how to sign in", async () => {
    await expect(publicConfig(http, site)).resolves.toMatchObject({ login: "password" });
  });

  it("uploads into a draft area and offers an empty one", async () => {
    const { client } = await signIn("student1");
    const data = new TextEncoder().encode("Grüße\n").buffer;
    await expect(client.upload([{ filename: "Über uns.md", data }])).resolves.toBeGreaterThan(0);
    await expect(client.emptyDraft()).resolves.toBeGreaterThan(0);
  });

  it("lists the courses of the signed-in user", async () => {
    const { client, userId } = await signIn("teacher");
    const names = (await fetchCourses(client, userId)).map((course) => course.shortName);
    expect(names).toEqual(expect.arrayContaining(["ALG1", "MED"]));
  });
});
