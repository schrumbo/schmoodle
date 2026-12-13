import type { Plugin } from "obsidian";
import type { Account, Remembered, SessionStorage } from "../core/session";

const SECRET = "schmoodle-moodle-key";

function isAccount(value: unknown): value is Account {
  const account = value as Partial<Account> | null;
  return (
    typeof account?.address === "string" &&
    typeof account.siteName === "string" &&
    typeof account.userId === "number" &&
    typeof account.fullName === "string"
  );
}

/** The session in the plugin's data file, the key in Obsidian's secret storage. */
export async function sessionStorage(plugin: Plugin): Promise<SessionStorage> {
  const data = (await plugin.loadData()) as Partial<Remembered> | null;
  let remembered: Remembered = {
    address: typeof data?.address === "string" ? data.address : "",
    ...(isAccount(data?.account) ? { account: data.account } : {}),
  };
  const secrets = plugin.app.secretStorage;
  return {
    load: () => remembered,
    async save(next) {
      remembered = next;
      await plugin.saveData(next);
    },
    secret: () => secrets.getSecret(SECRET) || null,
    setSecret: (value) => secrets.setSecret(SECRET, value),
  };
}
