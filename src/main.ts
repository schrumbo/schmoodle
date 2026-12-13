import { Plugin } from "obsidian";
import { t } from "./i18n";
import { obsidianHost } from "./platform/host";
import { obsidianHttp } from "./platform/http";
import { SchmoodleSettingTab } from "./platform/settings-tab";
import { sessionStorage } from "./platform/storage";
import type { Route } from "./ui/route";
import { libraryOf } from "./ui/courses/library";
import { App } from "./ui/state/app.svelte";
import { SchmoodleView, VIEW_TYPE } from "./ui/view";
import "./ui/styles/index.css";

export default class SchmoodlePlugin extends Plugin {
  override async onload(): Promise<void> {
    const app = new App(obsidianHost(this), obsidianHttp, await sessionStorage(this));
    await app.loadSettings();
    libraryOf(app);
    this.addSettingTab(new SchmoodleSettingTab(this, app));
    this.registerView(VIEW_TYPE, (leaf) => new SchmoodleView(leaf, app));
    this.addRibbonIcon("graduation-cap", "Schmoodle", () => void this.reveal());
    this.addCommand({ id: "open", name: t("open"), callback: () => void this.reveal() });
    const whenSignedIn = (run: () => Promise<void>) => (checking: boolean) => {
      if (!app.account) return false;
      if (!checking) void run();
      return true;
    };
    const pages = [
      ["show-today", t("showToday"), { page: "today" }],
      ["show-courses", t("showCourses"), { page: "courses" }],
      ["show-grading", t("showGrading"), { page: "grading" }],
      ["show-news", t("showNews"), { page: "news" }],
      ["new-announcement", t("newAnnouncement"), { page: "compose" }],
    ] as const;
    for (const [id, name, route] of pages) {
      this.addCommand({ id, name, checkCallback: whenSignedIn(() => this.reveal(route)) });
    }
    this.addCommand({
      id: "refresh",
      name: t("refresh"),
      checkCallback: whenSignedIn(() => app.refreshAll()),
    });
    this.addCommand({
      id: "sign-out",
      name: t("signOut"),
      checkCallback: whenSignedIn(() => app.signOut()),
    });
  }

  private async reveal(route?: Route): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    const state = route ? { state: { ...route } } : {};
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true, ...state });
    } else if (route) {
      await leaf.setViewState({ type: VIEW_TYPE, active: true, ...state });
    }
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
    if (leaf.view instanceof SchmoodleView) leaf.view.focusContent();
  }
}
