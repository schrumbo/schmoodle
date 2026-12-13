import { PluginSettingTab, Setting, type Plugin, type SettingDefinitionItem } from "obsidian";
import { safePath } from "../core/files/names";
import { DEFAULT_SETTINGS } from "../core/settings/settings";
import { t } from "../i18n";
import type { App } from "../ui/state/app.svelte";

interface Row {
  readonly name: string;
  readonly desc: string;
  readonly build: (setting: Setting) => void;
}

/** The plugin's page in Obsidian's settings. */
export class SchmoodleSettingTab extends PluginSettingTab {
  constructor(
    plugin: Plugin,
    private readonly schmoodle: App,
  ) {
    super(plugin.app, plugin);
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    return this.rows().map(({ name, desc, build }) => ({ name, desc, render: build }));
  }

  override display(): void {
    this.containerEl.empty();
    for (const { name, desc, build } of this.rows()) {
      build(new Setting(this.containerEl).setName(name).setDesc(desc));
    }
  }

  private rows(): Row[] {
    const { schmoodle } = this;
    const account = schmoodle.account;
    return [
      {
        name: t("settingsFolder"),
        desc: t("settingsFolderHelp"),
        build: (setting) => {
          setting.addText((text) => {
            text.setPlaceholder(DEFAULT_SETTINGS.folder).setValue(schmoodle.settings.folder);
            const commit = () => {
              const folder = safePath(text.getValue()) || DEFAULT_SETTINGS.folder;
              text.setValue(folder);
              if (folder !== schmoodle.settings.folder) void schmoodle.changeSettings({ folder });
            };
            text.inputEl.addEventListener("blur", commit);
            text.inputEl.addEventListener("keydown", (event) => {
              if (event.key === "Enter") commit();
            });
          });
        },
      },
      {
        name: t("settingsAccount"),
        desc: account
          ? t("signedInAs", { name: account.fullName, site: account.siteName })
          : t("settingsSignedOut"),
        build: (setting) => {
          if (!account) return;
          setting.addButton((button) =>
            button.setButtonText(t("signOut")).onClick(async () => {
              await schmoodle.signOut();
              setting.setDesc(t("settingsSignedOut"));
              button.buttonEl.remove();
            }),
          );
        },
      },
    ];
  }
}
