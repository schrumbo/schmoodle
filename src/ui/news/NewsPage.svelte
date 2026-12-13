<script lang="ts">
  import { untrack } from "svelte";
  import { buildFeed, type Item } from "../../core/news/feed";
  import { moodlePages } from "../../core/news/html";
  import { t, tn } from "../../i18n";
  import IconButton from "../components/IconButton.svelte";
  import Loadable from "../components/Loadable.svelte";
  import Page from "../components/Page.svelte";
  import { icon } from "../lib/icon";
  import { listNav } from "../lib/list-nav";
  import type { Navigator } from "../navigator.svelte";
  import type { App } from "../state/app.svelte";
  import NewsRow from "./NewsRow.svelte";
  import { newsState } from "./state.svelte";

  const { app, nav }: { app: App; nav: Navigator } = $props();

  const news = $derived(newsState(app));
  const feed = $derived(news.feed);
  const targets = $derived(news.targets);
  const sendable = $derived(targets.value?.targets ?? []);
  const sendLabel = $derived(
    t(sendable.some((target) => target.forumId) ? "news.new" : "news.newOther"),
  );

  $effect(() => {
    const state = news;
    untrack(() => {
      void state.load();
      void state.feed.ensure();
      void state.targets.ensure(24 * 60 * 60 * 1000);
    });
  });

  const items = $derived<Item[]>(feed.value ? buildFeed(feed.value, news.seen, Date.now()) : []);
  const unread = $derived(items.filter((item) => item.unread).length);
  const site = $derived(app.current()?.client.site.address ?? "");
  const source = $derived({ value: news.loaded ? items : null, busy: feed.busy || !news.loaded });
  const sources = $derived([feed]);
</script>

<Page {nav} title={t("news")} subtitle={unread ? tn("news.unreadCount", unread) : ""} {sources}>
  {#snippet actions()}
    {#if unread}
      <IconButton
        name="check-check"
        label={t("news.markAll")}
        aria-disabled={news.marking}
        aria-busy={news.marking}
        onclick={() => void news.markAllRead(items)}
      />
    {/if}
    {#if sendable.length || news.job}
      <button
        type="button"
        class="mod-cta schmoodle-news-new"
        aria-label={sendLabel}
        onclick={() => nav.open({ page: "compose" })}
      >
        <span aria-hidden="true" {@attach icon("square-pen")}></span>
        <span class="schmoodle-news-new-label">{sendLabel}</span>
      </button>
    {/if}
  {/snippet}

  {#if feed.value}
    {#each feed.value.unavailable as missing (missing)}
      <p class="schmoodle-news-note">
        {t(missing === "announcements" ? "news.noAnnouncements" : "news.noNotices")}
        <a href={site}>{t("openInMoodle")}</a>
      </p>
    {/each}
    {#if feed.value.failed.length}
      <p class="schmoodle-news-note">
        {t("news.failed", { courses: feed.value.failed.join(", ") })}
        <a href={site}>{t("openInMoodle")}</a>
      </p>
    {/if}
  {/if}

  <Loadable {source} isEmpty={(value: Item[]) => value.length === 0}>
    {#snippet empty()}
      <span aria-hidden="true" {@attach icon("inbox")}></span>
      <p><strong>{t("news.empty")}</strong></p>
      <p>{t("news.emptyHint")}</p>
      <a href={moodlePages(site).notifications()}>{t("openInMoodle")}</a>
    {/snippet}
    {#snippet children(value: Item[])}
      <ul class="schmoodle-rows schmoodle-news" {@attach listNav}>
        {#each value as item (`${item.kind}:${item.id}`)}
          <NewsRow {app} {news} {item} />
        {/each}
      </ul>
    {/snippet}
  </Loadable>
</Page>
