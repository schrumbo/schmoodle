<script lang="ts">
  import type { MoodleFile } from "../../core/moodle/assignments";
  import { t } from "../../i18n";
  import { fileSize } from "../lib/format";
  import { icon } from "../lib/icon";
  import { listNav } from "../lib/list-nav";

  const {
    files,
    saving,
    keep,
  }: {
    files: readonly MoodleFile[];
    saving: readonly string[];
    keep: (file: MoodleFile) => void;
  } = $props();
</script>

<ul class="schmoodle-rows" {@attach listNav}>
  {#each files as file (file.url)}
    <li>
      <button
        type="button"
        class="schmoodle-row"
        data-row
        title={t("assignment.save", { name: file.name })}
        aria-label={t("assignment.save", { name: file.name })}
        aria-busy={saving.includes(file.url)}
        onclick={() => keep(file)}
      >
        <span class="schmoodle-row-icon" {@attach icon("file")}></span>
        <span class="schmoodle-row-text">{file.name}</span>
        <span class="schmoodle-row-meta">{fileSize(file.size)}</span>
        <span class="schmoodle-row-icon" {@attach icon("download")}></span>
      </button>
    </li>
  {/each}
</ul>
