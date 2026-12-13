<script lang="ts">
  import { moodlePages } from "../../core/news/html";
  import { isDone, unsent, type Job } from "../../core/news/send";
  import { t, tn } from "../../i18n";
  import { icon } from "../lib/icon";
  import { describe } from "../state/failure";
  import { MoodleError } from "../../core/moodle/errors";
  import type { NewsState } from "./state.svelte";

  const { news, job }: { news: NewsState; job: Job } = $props();

  const missing = $derived(
    job.kind === "message" ? job.recipients.filter((each) => !each.confirmed) : [],
  );
  const toSend = $derived(unsent(job).length);
  const writes = $derived(job.kind === "message" ? toSend > 0 : !job.createdId);
  const heading = $derived.by(() => {
    if (job.kind === "message") {
      if (missing.length < job.recipients.length) return "news.job.partial";
      return job.recipients.some((each) => each.messageId)
        ? "news.job.unconfirmed"
        : "news.job.unsent";
    }
    if (job.createdId) return "news.job.unconfirmed";
    const kind = job.trouble?.kind;
    return !kind || kind === "offline" || kind === "not-moodle"
      ? "news.job.unclear"
      : "news.job.unsent";
  });
  const reason = $derived(
    job.trouble && job.trouble.kind !== "unexpected"
      ? describe(new MoodleError(job.trouble.kind, job.trouble.detail), () => undefined)
      : job.trouble
        ? t("error.unexpected")
        : "",
  );
  const link = $derived.by(() => {
    const pages = moodlePages(news.site);
    if (job.kind === "announcement") return pages.forum(job.forumId);
    return job.kind === "date" ? pages.calendar(job.courseId) : pages.messages();
  });
</script>

<section class="schmoodle-job" aria-label={t(heading)}>
  <div class="schmoodle-job-heading" role="status">
    <span aria-hidden="true" {@attach icon(news.writing ? "loader" : "triangle-alert")}></span>
    <strong>{news.writing ? t("news.sending") : t(heading)}</strong>
  </div>
  <p>{t("news.sentLine", { title: job.title, course: job.courseName })}</p>
  {#if reason && !news.writing}<p>{reason}</p>{/if}
  {#if news.error}<p role="alert">{news.error}</p>{/if}

  {#if job.kind === "message" && news.writing}
    <progress max={job.recipients.length} value={job.recipients.length - toSend}></progress>
  {:else if job.kind === "message" && !isDone(job)}
    <p>
      {t("news.job.partialLine", {
        sent: job.recipients.length - missing.length,
        total: job.recipients.length,
      })}
    </p>
    <ul class="schmoodle-job-missing">
      {#each missing as person (person.id)}
        <li>
          {person.name}
          <small>
            {person.reason || t(person.messageId ? "news.job.accepted" : "news.job.waiting")}
          </small>
        </li>
      {/each}
    </ul>
  {/if}

  <div class="schmoodle-toolbar">
    <button
      type="button"
      class="mod-cta"
      disabled={news.sending}
      aria-busy={news.sending}
      onclick={() => void news.retry()}
    >
      {#if !writes}
        {t("news.job.check")}
      {:else if job.kind === "message"}
        {tn("news.job.retryMissing", toSend)}
      {:else}
        {t("news.job.retry")}
      {/if}
    </button>
    <button type="button" disabled={news.sending} onclick={() => void news.backToDraft()}>
      {t("news.job.back")}
    </button>
    <a href={link}>{t("openInMoodle")}</a>
  </div>
</section>
