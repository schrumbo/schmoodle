<script lang="ts">
  import type { Item } from "../../core/news/feed";
  import { t } from "../../i18n";
  import { dateTime, relative } from "../lib/format";
  import { icon } from "../lib/icon";
  import type { App } from "../state/app.svelte";
  import { rich, richHtml, type Origin } from "../lib/rich";
  import type { NewsState } from "./state.svelte";

  const { app, news, item }: { app: App; news: NewsState; item: Item } = $props();

  const id = $props.id();
  const key = $derived(`${item.kind}:${item.id}`);
  const open = $derived(news.open.has(key));
  const origin: Origin = $derived({
    site: app.current()?.client.site.address ?? "",
    page: app.current() ? news.linkOf(item) : "",
  });
  const from = $derived(
    item.kind === "announcement"
      ? [item.course, item.author].filter(Boolean).join(" · ")
      : t("news.notification"),
  );

  let row = $state<HTMLButtonElement>();

  function toggle(): void {
    if (open) news.open.delete(key);
    else {
      news.open.add(key);
      void news.markRead(item);
    }
  }

  function keys(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    news.open.delete(key);
    row?.focus();
  }

  function save(): void {
    void news.save(item, app.host.htmlToMarkdown(richHtml(item.html, origin)));
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<li class:is-open={open} class:is-unread={item.unread} onkeydown={keys}>
  <button
    bind:this={row}
    type="button"
    class="schmoodle-row"
    data-row
    aria-expanded={open}
    aria-controls={open ? id : undefined}
    onclick={toggle}
  >
    <span
      class="schmoodle-row-icon"
      aria-hidden="true"
      {@attach icon(item.kind === "announcement" ? "megaphone" : "bell")}
    ></span>
    <span class="schmoodle-row-text">
      <span class="schmoodle-news-title">
        {#if item.unread}<span class="schmoodle-sr">{t("news.unread")}: </span>{/if}{item.title}
      </span>
      <small>{from}</small>
    </span>
    <span class="schmoodle-row-meta" title={dateTime(item.created)}>{relative(item.created)}</span>
    <span class="schmoodle-news-dot" aria-hidden="true"></span>
  </button>

  {#if open}
    <div {id} class="schmoodle-news-body">
      <small>{dateTime(item.created)}</small>
      <div class="schmoodle-rich" {@attach rich(item.html, origin)}></div>
      {#if item.kind === "announcement" && item.attachments.length}
        <small>{t("news.attachments", { names: item.attachments.join(", ") })}</small>
      {/if}
      <div class="schmoodle-news-actions">
        <a class="schmoodle-news-link" href={origin.page}>
          <span aria-hidden="true" {@attach icon("external-link")}></span>
          {item.kind === "announcement" ? t("news.reply") : item.urlName || t("openInMoodle")}
        </a>
        <button type="button" class="schmoodle-link" onclick={save}>{t("news.save")}</button>
      </div>
    </div>
  {/if}
</li>
