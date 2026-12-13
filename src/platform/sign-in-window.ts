import { Platform, type Plugin } from "obsidian";
import { MoodleError } from "../core/moodle/errors";
import { isKeyLink } from "../core/moodle/site";
import type { SignInBrowser } from "../ui/host";

type Watch = (event: { preventDefault(): void }, url: string) => void;

interface BrowserWindow {
  readonly webContents: {
    on(event: "will-redirect" | "will-navigate", watch: Watch): void;
    once(event: "dom-ready", done: () => void): void;
    removeAllListeners(event: "will-navigate"): void;
    readonly session: {
      clearStorageData(): Promise<void>;
      setPermissionRequestHandler(
        handler: (contents: unknown, permission: string, allow: (yes: boolean) => void) => void,
      ): void;
    };
  };
  on(event: "closed", done: () => void): void;
  loadURL(url: string): Promise<void>;
  isDestroyed(): boolean;
  show(): void;
  destroy(): void;
}

interface Electron {
  remote?: { BrowserWindow: new (options: object) => BrowserWindow };
}

function electron(): Electron | null {
  const { require } = window as unknown as { require?: (name: string) => unknown };
  return (require?.("electron") as Electron | undefined) ?? null;
}

/** Moodle's sign-in in a window of its own, on desktop. */
export function signInBrowser(plugin: Plugin): SignInBrowser | null {
  if (!Platform.isDesktopApp) return null;
  const Window = electron()?.remote?.BrowserWindow;
  if (!Window) return null;
  let closeOpen = () => {};
  plugin.register(() => closeOpen());

  return {
    open(url, next) {
      closeOpen();
      const page = new Window({
        show: false,
        width: 520,
        height: 720,
        autoHideMenuBar: true,
        webPreferences: {
          partition: "schmoodle-sign-in",
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
        },
      });
      let finish: (link: string | null) => void = () => {};
      let fail: (error: Error) => void = () => {};
      const link = new Promise<string | null>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
      let over = false;
      const end = (result: string | null) => {
        if (over) return;
        over = true;
        finish(result);
        if (!page.isDestroyed()) page.destroy();
      };
      const watch: Watch = (event, target) => {
        if (!isKeyLink(target)) return;
        event.preventDefault();
        end(target);
      };
      page.on("closed", () => {
        over = true;
        finish(null);
      });
      page.webContents.removeAllListeners("will-navigate");
      page.webContents.on("will-redirect", watch);
      page.webContents.on("will-navigate", watch);
      const { session } = page.webContents;
      session.setPermissionRequestHandler((_, __, allow) => allow(false));
      const show = () => {
        if (!page.isDestroyed()) page.show();
      };
      const load = async () => {
        await session.clearStorageData();
        if (next) await page.loadURL(url);
        page.webContents.once("dom-ready", show);
        await page.loadURL(next ?? url);
      };
      void load().catch((error: unknown) => {
        if (over || String(error).includes("ERR_ABORTED")) return show();
        over = true;
        fail(new MoodleError("offline"));
        if (!page.isDestroyed()) page.destroy();
      });
      closeOpen = () => end(null);
      return { link, close: () => end(null) };
    },
  };
}
