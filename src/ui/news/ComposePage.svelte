<script lang="ts">
  import { untrack } from "svelte";
  import { hasText } from "../../core/news/draft";
  import type { Targets } from "../../core/news/load";
  import { t, tn } from "../../i18n";
  import Loadable from "../components/Loadable.svelte";
  import Page from "../components/Page.svelte";
  import { icon } from "../lib/icon";
  import type { Navigator } from "../navigator.svelte";
  import type { App } from "../state/app.svelte";
  import ComposeForm from "./ComposeForm.svelte";
  import JobPanel from "./JobPanel.svelte";
  import { newsState } from "./state.svelte";

  const { app, nav, courseId }: { app: App; nav: Navigator; courseId?: number | undefined } =
    $props();

  const news = $derived(newsState(app));
  const targets = $derived(news.targets);

  $effect(() => {
    const state = news;
    untrack(() => {
      void state.load();
      void state.targets.ensure();
    });
    return () => (state.sent = null);
  });

  const sources = $derived([targets]);
  const sent = $derived(news.sent && !hasText(news.draft) ? news.sent : null);
</script>

<Page {nav} title={t("news.write")} {sources}>
  {#if news.unsaved}
    <p class="schmoodle-banner" role="alert">{t("news.keepFailed")}</p>
  {/if}
  {#if !news.loaded}
    {#if news.error}<p class="schmoodle-banner" role="alert">{news.error}</p>{/if}
  {:else if news.job}
    <JobPanel {news} job={news.job} />
  {:else if sent}
    <div class="schmoodle-empty schmoodle-compose-sent" role="status">
      <span aria-hidden="true" {@attach icon("circle-check")}></span>
      <p><strong>{t(`news.sent.${sent.job.kind}`)}</strong></p>
      <p>{t("news.sentLine", { title: sent.job.title, course: sent.job.courseName })}</p>
      {#if sent.job.kind === "message"}
        <p>{t("news.sentPeople", { people: tn("news.people", sent.job.recipients.length) })}</p>
      {/if}
      <a href={sent.link}>{t("openInMoodle")}</a>
      <div class="schmoodle-toolbar">
        <button type="button" onclick={() => (news.sent = null)}>{t("news.another")}</button>
        <button type="button" class="mod-cta" onclick={() => nav.open({ page: "news" })}>
          {t("news.toNews")}
        </button>
      </div>
    </div>
  {:else}
    {#if targets.value?.unavailable.length}
      <p class="schmoodle-news-note">
        {t("news.unavailable", {
          kinds: targets.value.unavailable.map((kind) => t(`news.kind.${kind}`)).join(", "),
        })}
        <a href={news.site}>{t("openInMoodle")}</a>
      </p>
    {/if}
    <Loadable source={targets} isEmpty={(value: Targets) => value.targets.length === 0}>
      {#snippet empty()}
        <span aria-hidden="true" {@attach icon("megaphone-off")}></span>
        <p><strong>{t("news.none")}</strong></p>
        {#if !targets.value?.unavailable.length}<p>{t("news.noneHint")}</p>{/if}
        <button type="button" onclick={() => nav.open({ page: "news" })}>{t("news.toNews")}</button>
      {/snippet}
      {#snippet children(value: Targets)}
        <ComposeForm {app} {nav} {news} targets={value.targets} {courseId} />
      {/snippet}
    </Loadable>
  {/if}
</Page>
