import { describe, expect, it } from "vitest";
import type { Http } from "../../src/core/moodle/http";
import { parseSite } from "../../src/core/moodle/site";
import { Session } from "../../src/core/session";
import { response } from "../stubs/http";
import { memory } from "../stubs/storage";

const moodle: Http = ({ url }) =>
  Promise.resolve(
    response(
      url.endsWith("token.php")
        ? '{"token":"the-key"}'
        : '{"userid":7,"sitename":"Uni","fullname":"Mika Muster"}',
    ),
  );

const site = parseSite("moodle.example.org");

describe("Session", () => {
  it("keeps the key out of the remembered data and never stores the password", async () => {
    const storage = memory();
    const session = new Session(moodle, storage);
    await session.signInWithPassword(site, " mika ", "hunter2");
    expect(storage.secretValue).toContain("the-key");
    expect(JSON.stringify(storage.data)).not.toMatch(/the-key|hunter2/);
    expect(session.current()?.account.fullName).toBe("Mika Muster");
  });

  it("forgets the key and the account on sign out but keeps the address", async () => {
    const storage = memory();
    const session = new Session(moodle, storage);
    await session.signInWithKey(site, " the-key\n");
    await session.signOut();
    expect(storage.secretValue).toBe("");
    expect(session.current()).toBeNull();
    expect(session.lastAddress).toBe(site.address);
  });

  it("stores nothing when the key does not work", async () => {
    const storage = memory();
    const refusing: Http = () =>
      Promise.resolve(response('{"errorcode":"invalidtoken","exception":"x"}'));
    await expect(new Session(refusing, storage).signInWithKey(site, "bad")).rejects.toThrow();
    expect(storage.secretValue).toBe("");
    expect(storage.data.account).toBeUndefined();
  });

  it("stores nothing once nobody waits for the answer", async () => {
    const storage = memory();
    await new Session(moodle, storage).signInWithKey(site, "the-key", () => false);
    expect(storage.secretValue).toBe("");
    expect(storage.data.account).toBeUndefined();
  });

  it("is signed out on a device that does not have the key", async () => {
    const storage = memory();
    const session = new Session(moodle, storage);
    await session.signInWithKey(site, "the-key");
    storage.secretValue = "";
    expect(session.current()).toBeNull();
  });

  it("never hands a key to another site or user than the one it came from", async () => {
    const storage = memory();
    const session = new Session(moodle, storage);
    await session.signInWithKey(site, "the-key");
    const { account } = storage.data;
    if (!account) throw new Error("expected an account");
    storage.data = {
      address: "https://other.example.org",
      account: { ...account, address: "https://other.example.org" },
    };
    expect(session.current()).toBeNull();
    storage.data = { address: account.address, account: { ...account, userId: 8 } };
    expect(session.current()).toBeNull();
    storage.data = { address: account.address, account };
    expect(session.current()).not.toBeNull();
  });
});
