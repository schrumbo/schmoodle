import {
  Component,
  FuzzySuggestModal,
  htmlToMarkdown,
  MarkdownRenderer,
  Modal,
  Notice,
  Setting,
  TFile,
  type App,
  type Plugin,
} from "obsidian";
import { t } from "../i18n";
import type { Host, PickedFile, Question } from "../ui/host";
import { signInBrowser } from "./sign-in-window";
import { textFile } from "./text-file";
import { vaultFiles } from "./vault";

function recentFirst(app: App, files: TFile[]): TFile[] {
  const recent = app.workspace.getLastOpenFiles();
  const rank = (file: TFile) => {
    const at = recent.indexOf(file.path);
    return at < 0 ? recent.length : at;
  };
  return [...files].sort((a, b) => rank(a) - rank(b) || b.stat.mtime - a.stat.mtime);
}

const picked = (file: TFile): PickedFile => ({
  path: file.path,
  name: file.name,
  size: file.stat.size,
});

class FilePicker extends FuzzySuggestModal<TFile> {
  private chosen: TFile | null = null;

  constructor(
    app: App,
    private readonly files: TFile[],
    private readonly done: (file: TFile | null) => void,
  ) {
    super(app);
  }

  getItems(): TFile[] {
    return this.files;
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    this.chosen = file;
  }

  override onClose(): void {
    super.onClose();
    window.setTimeout(() => this.done(this.chosen), 0);
  }
}

class Confirm extends Modal {
  private answer = false;

  constructor(
    app: App,
    private readonly question: Question,
    private readonly done: (answer: boolean) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    this.titleEl.setText(this.question.title);
    for (const line of this.question.lines) this.contentEl.createEl("p", { text: line });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t("cancel")).onClick(() => this.close()))
      .addButton((button) => {
        button.setButtonText(this.question.confirm).onClick(() => {
          this.answer = true;
          this.close();
        });
        if (this.question.destructive) button.buttonEl.addClass("mod-warning");
        else button.setCta();
        window.setTimeout(() => button.buttonEl.focus(), 0);
      });
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.answer);
  }
}

function toPortableHtml(root: HTMLElement): string {
  root
    .querySelectorAll("button, .copy-code-button, .edit-block-button")
    .forEach((el) => el.remove());
  root
    .querySelectorAll("a.internal-link")
    .forEach((link) => link.replaceWith(link.textContent ?? ""));
  root.querySelectorAll(".internal-embed, img[src^='app:']").forEach((embed) => {
    embed.replaceWith(embed.getAttribute("alt") ?? embed.getAttribute("src") ?? "");
  });
  root.querySelectorAll("*").forEach((el) => {
    for (const { name } of [...el.attributes]) {
      if (name === "class" || name === "dir" || name.startsWith("data-")) el.removeAttribute(name);
    }
  });
  return root.innerHTML.trim();
}

function passport(app: App): string {
  const key = "schmoodle-sign-in-passport";
  const saved: unknown = app.loadLocalStorage(key);
  if (typeof saved === "string" && saved) return saved;
  const made = crypto.randomUUID();
  app.saveLocalStorage(key, made);
  return made;
}

/** The UI's view of Obsidian. */
export function obsidianHost(plugin: Plugin): Host {
  const { app } = plugin;
  return {
    vault: vaultFiles(app),
    signInBrowser: signInBrowser(plugin),
    signInPassport: passport(app),
    dataFile: (name) => textFile(plugin, name),
    async open(path) {
      const file = app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return;
      const leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(file);
      if (leaf.view.getViewType() === "empty") leaf.detach();
    },
    pickFile: (filter) =>
      new Promise((resolve) => {
        const files = app.vault.getFiles().filter((file) => filter(file.path));
        new FilePicker(app, recentFirst(app, files), (file) =>
          resolve(file && picked(file)),
        ).open();
      }),
    activeNote() {
      const path =
        app.workspace.getActiveFile()?.path ??
        app.workspace.getLastOpenFiles().find((recent) => recent.endsWith(".md"));
      const file = path === undefined ? null : app.vault.getAbstractFileByPath(path);
      return file instanceof TFile && file.extension === "md" ? picked(file) : null;
    },
    async markdownToHtml(markdown, sourcePath) {
      const holder = createDiv();
      const component = new Component();
      component.load();
      try {
        await MarkdownRenderer.render(app, markdown, holder, sourcePath, component);
        return toPortableHtml(holder);
      } finally {
        component.unload();
      }
    },
    htmlToMarkdown: (html) => htmlToMarkdown(html),
    onRename(moved) {
      plugin.registerEvent(app.vault.on("rename", (file, from) => moved(from, file.path)));
    },
    confirm: (question) => new Promise((resolve) => new Confirm(app, question, resolve).open()),
    notice(message) {
      new Notice(message);
    },
  };
}
