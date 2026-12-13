<script lang="ts">
  import { untrack } from "svelte";
  import {
    appended,
    embedsFiles,
    hasText,
    KINDS,
    MESSAGE_LIMIT,
    withoutFrontmatter,
    type Draft,
    type Kind,
  } from "../../core/news/draft";
  import type { Target } from "../../core/news/load";
  import { t, tn } from "../../i18n";
  import type { PickedFile } from "../host";
  import { icon } from "../lib/icon";
  import type { Navigator } from "../navigator.svelte";
  import type { App } from "../state/app.svelte";
  import Recipients from "./Recipients.svelte";
  import { rich } from "../lib/rich";
  import type { NewsState } from "./state.svelte";

  const {
    app,
    nav,
    news,
    targets,
    courseId,
  }: {
    app: App;
    nav: Navigator;
    news: NewsState;
    targets: readonly Target[];
    courseId?: number | undefined;
  } = $props();

  const id = $props.id();
  const DURATIONS = [30, 45, 60, 90, 120, 180];
  const PREVIEW_DELAY = 120;

  const written = $derived(hasText(news.draft));
  const byId = (wanted: number | undefined) => targets.find((each) => each.courseId === wanted);
  const target = $derived(
    written
      ? byId(news.draft.courseId)
      : (byId(courseId) ??
          byId(news.draft.courseId) ??
          targets.find((each) => each.forumId) ??
          targets[0]),
  );
  const offered = $derived(written ? byId(courseId) : undefined);
  const kinds = $derived(
    KINDS.filter((kind) =>
      kind === "announcement"
        ? target?.forumId
        : kind === "message"
          ? target?.message
          : target?.date,
    ),
  );
  const kind = $derived<Kind>(
    kinds.includes(news.draft.kind) ? news.draft.kind : (kinds[0] ?? news.draft.kind),
  );
  const draft = $derived<Draft>({ ...news.draft, kind, courseId: target?.courseId ?? 0 });

  const people = $derived(target && kind === "message" ? news.people(target.courseId) : null);
  $effect(() => {
    const source = people;
    untrack(() => void source?.ensure());
  });

  let preview = $state("");
  let rendered = $state("");
  const body = $derived(draft.body.trim());
  const path = $derived(draft.sourcePath);
  $effect(() => {
    const markdown = body;
    const from = path;
    let current = true;
    const timer = window.setTimeout(() => {
      void (markdown ? app.host.markdownToHtml(markdown, from) : Promise.resolve("")).then(
        (html) => {
          if (!current) return;
          preview = html;
          rendered = markdown;
        },
      );
    }, PREVIEW_DELAY);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  });

  const check = $derived(target ? news.problem(draft, people?.value ?? [], preview) : undefined);
  const ready = $derived(Boolean(target && check && !check.problem && rendered === body));
  const origin = $derived.by(() => {
    const site = app.current()?.client.site.address ?? "";
    return { site, page: site };
  });

  function edit(change: Partial<Draft>): void {
    news.edit({ courseId: draft.courseId, kind: draft.kind, ...change });
  }

  function choose(next: number): void {
    news.edit({ courseId: next, picked: [] });
    nav.replace({ page: "compose", courseId: next });
  }

  async function insert(file: PickedFile | null): Promise<void> {
    if (!file) return;
    try {
      const data = await app.host.vault.read(file.path);
      const markdown = withoutFrontmatter(new TextDecoder().decode(data));
      edit({
        body: appended(news.draft.body, markdown),
        title: news.draft.title.trim() ? news.draft.title : file.name.replace(/\.md$/i, ""),
        sourcePath: file.path,
      });
    } catch (error) {
      app.report(error);
      app.host.notice(t("news.noteFailed"));
    }
  }

  async function pick(): Promise<void> {
    await insert(await app.host.pickFile((file) => file.toLowerCase().endsWith(".md")));
  }

  /** Enter in a field must not open the send question; the button and Mod+Enter do. */
  function hold(event: KeyboardEvent): void {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
  }

  function submit(event?: SubmitEvent): void {
    event?.preventDefault();
    if (target && ready) void news.send(target, draft);
  }

  let form = $state<HTMLFormElement>();

  /** Obsidian keeps Mod+Enter from the form itself, so this listens on the window. */
  function keys(event: KeyboardEvent): void {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.repeat) return;
    if (!form?.contains(event.target as Node)) return;
    event.preventDefault();
    submit();
  }
</script>

<svelte:window onkeydowncapture={keys} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form bind:this={form} class="schmoodle-compose" onsubmit={submit} onkeydown={hold}>
  <fieldset disabled={news.sending}>
    <div class="schmoodle-compose-field">
      <label for="{id}-course">{t("news.course")}</label>
      <select
        id="{id}-course"
        class="dropdown"
        value={target?.courseId ?? 0}
        onchange={(event) => choose(Number(event.currentTarget.value))}
      >
        {#if !target}<option value={0} disabled>{t("news.chooseCourse")}</option>{/if}
        {#each targets as each (each.courseId)}
          <option value={each.courseId}>{each.name}</option>
        {/each}
      </select>
      {#if offered && offered.courseId !== target?.courseId}
        <button type="button" class="schmoodle-link" onclick={() => choose(offered.courseId)}>
          {offered.name}?
        </button>
      {/if}
    </div>

    {#if target}
      <div class="schmoodle-segments" role="radiogroup" aria-label={t("news.kind")}>
        {#each kinds as each (each)}
          <label>
            <input
              type="radio"
              name="{id}-kind"
              value={each}
              checked={kind === each}
              onchange={() => edit({ kind: each })}
            />
            <span>{t(`news.kind.${each}`)}</span>
          </label>
        {/each}
      </div>

      {#if kind === "message" && people}
        <Recipients {draft} {people} {edit} />
      {/if}

      <div class="schmoodle-compose-field">
        <label for="{id}-title">{t(kind === "message" ? "news.subject" : "news.title")}</label>
        <input
          id="{id}-title"
          type="text"
          maxlength="255"
          aria-describedby={kind === "message" ? `${id}-subject-hint` : undefined}
          value={draft.title}
          oninput={(event) => edit({ title: event.currentTarget.value })}
        />
        {#if kind === "message"}
          <small id="{id}-subject-hint">{t("news.subjectHint")}</small>
        {/if}
      </div>

      {#if kind === "date"}
        <div class="schmoodle-compose-pair">
          <div class="schmoodle-compose-field">
            <label for="{id}-when">{t("news.when")}</label>
            <input
              id="{id}-when"
              type="datetime-local"
              value={draft.when}
              oninput={(event) => edit({ when: event.currentTarget.value })}
            />
          </div>
          <div class="schmoodle-compose-field">
            <label for="{id}-duration">{t("news.duration")}</label>
            <select
              id="{id}-duration"
              class="dropdown"
              value={draft.minutes}
              onchange={(event) => edit({ minutes: Number(event.currentTarget.value) })}
            >
              <option value={0}>{t("news.noDuration")}</option>
              {#each DURATIONS as minutes (minutes)}
                <option value={minutes}>{tn("news.minutes", minutes)}</option>
              {/each}
            </select>
          </div>
        </div>
      {/if}

      <div class="schmoodle-compose-split">
        <div class="schmoodle-compose-field">
          <label for="{id}-body">{t(kind === "date" ? "news.description" : "news.text")}</label>
          <textarea
            id="{id}-body"
            rows="10"
            aria-describedby="{id}-body-hint"
            value={draft.body}
            oninput={(event) => edit({ body: event.currentTarget.value })}></textarea>
          <div class="schmoodle-compose-under">
            <small id="{id}-body-hint">{t("news.markdownHint")}</small>
            <button type="button" class="schmoodle-link" onclick={() => void pick()}>
              {t("news.insertNote")}
            </button>
          </div>
          {#if embedsFiles(draft.body)}
            <small class="schmoodle-compose-warning">{t("news.embeds")}</small>
          {/if}
        </div>

        <section class="schmoodle-compose-field" aria-label={t("news.preview")}>
          <span>{t("news.preview")}</span>
          <div class="schmoodle-compose-preview">
            {#if draft.title.trim()}<strong>{draft.title.trim()}</strong>{/if}
            {#if body}
              <div class="schmoodle-rich" {@attach rich(preview, origin)}></div>
            {:else}
              <small>{t("news.previewEmpty")}</small>
            {/if}
          </div>
        </section>
      </div>

      {#if check?.problem === "too-long"}
        <p class="schmoodle-compose-warning">
          {t("news.bytes", { used: check.bytes, limit: MESSAGE_LIMIT })}
        </p>
      {/if}
    {/if}

    <p class="schmoodle-compose-error" role="alert">{news.error}</p>

    <div class="schmoodle-compose-footer">
      {#if written}
        <button type="button" class="schmoodle-link" onclick={() => void news.discard()}>
          {t("news.discard")}
        </button>
      {/if}
      <small class="schmoodle-compose-hint" id="{id}-problem">
        {check?.problem ? t(`news.problem.${check.problem}`) : ""}
      </small>
      <button
        type="submit"
        class="mod-cta"
        disabled={!ready || news.sending}
        aria-busy={news.sending}
        aria-describedby="{id}-problem"
      >
        <span aria-hidden="true" {@attach icon("send")}></span>
        {news.writing
          ? t("news.sending")
          : t(
              kind === "announcement"
                ? "news.post"
                : kind === "message"
                  ? "news.sendMessage"
                  : "news.addDate",
            )}
      </button>
    </div>
  </fieldset>
</form>
