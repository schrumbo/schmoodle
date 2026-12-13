<script lang="ts" module>
  /** What a page's header can show about the data behind it. */
  export interface PageSource {
    readonly busy: boolean;
    readonly error: string;
    readonly value: unknown;
    readonly fetchedAt: number | null;
    refresh(): Promise<void>;
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { t } from "../../i18n";
  import { dateTime } from "../lib/format";
  import type { Navigator } from "../navigator.svelte";
  import { parentOf } from "../route";
  import IconButton from "./IconButton.svelte";

  const {
    nav,
    title,
    subtitle = "",
    sources = [],
    actions,
    children,
  }: {
    nav: Navigator;
    title: string;
    subtitle?: string;
    sources?: readonly PageSource[];
    actions?: Snippet;
    children: Snippet;
  } = $props();

  let refreshButton = $state<HTMLElement>();

  const busy = $derived(sources.some((source) => source.busy));
  const error = $derived(sources.find((source) => source.error)?.error ?? "");
  const stale = $derived(
    error ? Math.min(...sources.map((source) => source.fetchedAt ?? Infinity)) : Infinity,
  );
  const refreshing = $derived(busy && sources.every((source) => source.value !== null));

  function refresh(): void {
    refreshButton?.querySelector("button")?.focus();
    for (const source of sources) void source.refresh();
  }
</script>

<header class="schmoodle-header">
  {#if parentOf(nav.route)}
    <IconButton name="arrow-left" label={t("back")} onclick={() => nav.back()} />
  {/if}
  <div class="schmoodle-heading">
    <h2>{title}</h2>
    {#if subtitle}<small>{subtitle}</small>{/if}
  </div>
  {@render actions?.()}
  {#if sources.length}
    <span bind:this={refreshButton}>
      <IconButton
        name="refresh-cw"
        label={refreshing ? t("refreshing") : t("refresh")}
        aria-disabled={busy}
        aria-busy={busy}
        onclick={refresh}
      />
    </span>
  {/if}
</header>

<p class="schmoodle-sr" role="status">{refreshing ? t("refreshing") : ""}</p>

{#if error}
  <div class="schmoodle-banner" role="alert">
    <span>
      {error}
      {#if Number.isFinite(stale)}{t("asOf", { time: dateTime(stale / 1000) })}{/if}
    </span>
    <button type="button" onclick={refresh}>{t("retry")}</button>
  </div>
{/if}

{@render children()}
