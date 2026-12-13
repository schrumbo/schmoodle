<script lang="ts" generics="T">
  import type { Snippet } from "svelte";
  import { t } from "../../i18n";

  const {
    source,
    empty,
    isEmpty = (value: T) => Array.isArray(value) && value.length === 0,
    children,
  }: {
    source: { readonly value: T | null; readonly busy: boolean };
    empty?: Snippet;
    isEmpty?: (value: T) => boolean;
    children: Snippet<[T]>;
  } = $props();
</script>

{#if source.value !== null}
  {#if empty && isEmpty(source.value)}
    <div class="schmoodle-empty">{@render empty()}</div>
  {:else}
    {@render children(source.value)}
  {/if}
{:else if source.busy}
  <div class="schmoodle-skeleton" role="status">
    <span class="schmoodle-sr">{t("loading")}</span>
    <span></span><span></span><span></span>
  </div>
{/if}
