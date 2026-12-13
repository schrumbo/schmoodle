<script lang="ts">
  import { t } from "../../i18n";
  import type { Origin } from "../lib/rich";
  import Rich from "./Rich.svelte";

  let {
    html,
    origin,
    accepted = $bindable(),
  }: { html: string; origin: Origin; accepted: boolean } = $props();
</script>

<div class="schmoodle-statement">
  <Rich {html} {origin} />
  <label>
    <input type="checkbox" bind:checked={accepted} />
    <span>{t("assignment.accept")}</span>
  </label>
</div>
