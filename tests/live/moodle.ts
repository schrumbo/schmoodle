import { MoodleClient, requestToken } from "../../src/core/moodle/client";
import type { Http } from "../../src/core/moodle/http";
import { parseSite } from "../../src/core/moodle/site";

export const site = parseSite("http://localhost:8790");

export const http: Http = async ({ url, body, contentType }) => {
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    ...(body === undefined ? {} : { body }),
    ...(contentType === undefined ? {} : { headers: { "Content-Type": contentType } }),
  });
  const bytes = await response.arrayBuffer();
  return {
    status: response.status,
    bytes,
    get text() {
      return new TextDecoder().decode(bytes);
    },
  };
};

export type Account = "teacher" | "student1" | "student2" | "student3";

export async function signIn(username: Account): Promise<{ client: MoodleClient; userId: number }> {
  const token = await requestToken(http, site, username, "Test-1234!");
  const client = new MoodleClient(http, site, token);
  const { userId } = await client.siteInfo();
  return { client, userId };
}
