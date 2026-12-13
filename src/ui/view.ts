import { ItemView, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { mount, unmount } from "svelte";
import { Navigator } from "./navigator.svelte";
import { parseRoute } from "./route";
import Shell from "./Shell.svelte";
import type { App } from "./state/app.svelte";

export const VIEW_TYPE = "schmoodle";

/** The plugin's one view; every page lives inside it. */
export class SchmoodleView extends ItemView {
  private shell: ReturnType<typeof mount> | undefined;
  private readonly nav: Navigator;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly schmoodle: App,
  ) {
    super(leaf);
    this.navigation = true;
    this.nav = new Navigator((route, replace) => {
      if (replace) this.nav.route = route;
      else void this.leaf.setViewState({ type: VIEW_TYPE, active: true, state: { ...route } });
    });
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Schmoodle";
  }

  override getIcon(): string {
    return "graduation-cap";
  }

  override getState(): Record<string, unknown> {
    return { ...this.nav.route };
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const next = parseRoute(state);
    if (JSON.stringify(next) !== JSON.stringify(this.nav.route)) {
      result.history = true;
      this.nav.route = next;
    }
    await super.setState(state, result);
  }

  /** Moves the keyboard into the view, so typing never lands in a note behind it. */
  focusContent(): void {
    const empty = [...this.contentEl.querySelectorAll("input")].find((input) => !input.value);
    const target =
      empty ??
      this.contentEl.querySelector<HTMLElement>("[data-row]") ??
      this.contentEl.querySelector<HTMLElement>("[data-tab][aria-current]");
    this.contentEl.tabIndex = -1;
    (target ?? this.contentEl).focus();
  }

  override onOpen(): Promise<void> {
    this.shell = mount(Shell, {
      target: this.contentEl,
      props: { app: this.schmoodle, nav: this.nav },
    });
    return Promise.resolve();
  }

  override async onClose(): Promise<void> {
    if (this.shell) await unmount(this.shell);
    this.shell = undefined;
  }
}
