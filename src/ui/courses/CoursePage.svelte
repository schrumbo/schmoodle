<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { courseItems, downloadRoot, ownFolder, type CourseItem } from "../../core/files/course";
  import { isPending, type Status } from "../../core/files/library";
  import type { Activity, Section } from "../../core/moodle/contents";
  import { t, tn } from "../../i18n";
  import IconButton from "../components/IconButton.svelte";
  import Loadable from "../components/Loadable.svelte";
  import Page from "../components/Page.svelte";
  import { fileSize } from "../lib/format";
  import { icon } from "../lib/icon";
  import { listNav } from "../lib/list-nav";
  import type { Navigator } from "../navigator.svelte";
  import type { App } from "../state/app.svelte";
  import { contentsResource, courseFiles, coursesResource, LARGE_BYTES } from "./downloads.svelte";
  import { focusFor, takeFocus } from "./focus";
  import { activityIcon, fileIcon } from "./kinds";

  const { app, nav, courseId }: { app: App; nav: Navigator; courseId: number } = $props();

  const files = $derived(courseFiles(app));
  const courses = $derived(coursesResource(app));
  const contents = $derived(contentsResource(app, courseId));
  const course = $derived(courses.value?.find((entry) => entry.id === courseId));
  const address = $derived(app.account?.address ?? "");
  const moodlePage = $derived(`${address}/course/view.php?id=${courseId}`);
  const items = $derived(
    course && contents.value
      ? courseItems(downloadRoot(app.settings.folder), course, contents.value)
      : [],
  );
  const byActivity = $derived.by(() => {
    const groups: Record<string, CourseItem[]> = {};
    for (const item of items) (groups[item.key.split("/")[1] ?? ""] ??= []).push(item);
    return groups;
  });
  const pending = $derived(
    files.ready
      ? items.filter((item) => isPending(files.snapshot, item) && !files.queued.has(item.key))
      : [],
  );
  const job = $derived(files.jobs[courseId]);
  const kept = $derived(files.snapshot.keep.includes(courseId));

  let statuses = $state.raw<ReadonlyMap<string, Status>>(new Map());
  let checks = 0;
  let shown = true;

  async function check(list: readonly CourseItem[]): Promise<void> {
    const current = app.current();
    if (!current) return;
    const owner = app.required().owner;
    const turn = ++checks;
    const next = await Promise.all(
      list.map(async (item) => [item.key, await files.library.status(owner, item)] as const),
    );
    if (turn === checks) statuses = new Map(next);
  }

  $effect(() => {
    void courses.ensure();
    void contents.ensure();
  });

  $effect(() => {
    const list = items;
    if (files.version >= 0) untrack(() => void check(list).catch(app.report));
  });

  onDestroy(() => {
    shown = false;
    files.dismiss(courseId);
  });

  function watchVault(node: HTMLElement): () => void {
    const again = () => void check(items).catch(app.report);
    const focused = (event: FocusEvent) => {
      if (!node.contains(event.relatedTarget as Node | null)) again();
    };
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) again();
    });
    observer.observe(node);
    node.addEventListener("focusin", focused);
    node.addEventListener("pointerenter", again);
    return () => {
      observer.disconnect();
      node.removeEventListener("focusin", focused);
      node.removeEventListener("pointerenter", again);
    };
  }

  let body = $state<HTMLElement>();

  function holdFocus(): void {
    const first = body?.querySelector<HTMLElement>("[data-row]");
    if (first) focusFor(first);
  }

  async function show(path: string): Promise<void> {
    try {
      await app.host.open(path);
    } catch (error) {
      app.report(error);
      app.host.notice(t("courses.openFailed", { path }));
    }
  }

  async function openFile(item: CourseItem): Promise<void> {
    const status = await files.library.status(app.required().owner, item);
    if (status.state === "current" || status.state === "changed") return show(status.path);
    try {
      const stored = await files.fetch(item);
      if (stored && shown) await show(stored.path);
    } catch {
      if (!status.path || !shown) return;
      app.host.notice(t("courses.openedOld"));
      await show(status.path);
    }
  }

  async function downloadAll(): Promise<void> {
    const wanted = pending;
    const large = wanted.filter((item) => item.size > LARGE_BYTES);
    if (large.length) {
      const sure = await app.host.confirm({
        title: t("courses.largeTitle"),
        lines: [
          course?.name ?? "",
          ...large.map((item) => `${item.name} (${fileSize(item.size)})`),
          t("courses.largeHint"),
        ],
        confirm: t("courses.largeConfirm"),
      });
      if (!sure) return;
    }
    holdFocus();
    await files.download(courseId, wanted);
  }

  function keep(event: Event): void {
    const box = event.currentTarget as HTMLInputElement;
    void files.keep(courseId, box.checked, items).catch(app.report);
  }

  function visible(section: Section): boolean {
    return section.activities.length > 0;
  }

  function href(activity: Activity): string {
    const web = /^(https?|mailto):/i;
    if (web.test(activity.target)) return activity.target;
    return web.test(activity.link) ? activity.link : moodlePage;
  }

  function details(item: CourseItem, title: string): string {
    const inside = item.folders
      .filter((folder) => folder.id.includes("/"))
      .map((folder) => folder.name)
      .join("/");
    const name = title === item.name ? "" : item.name;
    const size = item.size ? fileSize(item.size).replace(" ", "\u00a0") : "";
    return [name, inside, size].filter(Boolean).join(" · ");
  }
</script>

{#snippet fileRow(item: CourseItem, title: string, meta: string)}
  {@const status = statuses.get(item.key)}
  {@const error = files.errors[item.key]}
  {@const state = files.busy.has(item.key)
    ? "busy"
    : files.queued.has(item.key)
      ? "queued"
      : error
        ? "failed"
        : status?.state}
  <li class="schmoodle-file">
    <button
      type="button"
      class="schmoodle-row"
      data-row
      data-file={item.name}
      data-state={state}
      aria-busy={state === "busy"}
      onclick={() => void openFile(item)}
    >
      <span
        class="schmoodle-row-icon"
        class:schmoodle-spin={state === "busy"}
        {@attach icon(state === "busy" ? "loader-circle" : fileIcon(item.name))}
      ></span>
      <span class="schmoodle-row-text">
        <span>{title}</span>
        {#if meta}<small>{meta}</small>{/if}
        {#if error && state === "failed"}
          <small class="schmoodle-error-line">{error}</small>
        {:else if state === "removed"}
          <small>{t("courses.removedHint")}</small>
        {:else if status?.state === "update" && status.edited}
          <small>{t("courses.keepsYours")}</small>
        {/if}
      </span>
      {#if state}
        <span
          class="schmoodle-badge"
          class:is-accent={state === "new" || state === "update"}
          class:is-done={state === "current"}
          class:is-late={state === "failed"}
        >
          {t(`courses.state.${state}`)}
        </span>
      {/if}
    </button>
    {#if status?.state === "update" && status.path}
      <IconButton
        name="book-open"
        label={t("courses.openOld")}
        onclick={() => void show(status.path)}
      />
    {/if}
  </li>
{/snippet}

{#snippet linkRow(activity: Activity, name: string)}
  <a class="schmoodle-row" data-row href={href(activity)} target="_blank" rel="noopener">
    <span class="schmoodle-row-icon" {@attach icon(name)}></span>
    <span class="schmoodle-row-text">{activity.name}</span>
    <span class="schmoodle-row-icon" {@attach icon("external-link")}></span>
  </a>
{/snippet}

{#snippet activityRows(activity: Activity)}
  {@const own = byActivity[`m${activity.id}`] ?? []}
  {#if !activity.available}
    <li class="schmoodle-row is-locked">
      <span class="schmoodle-row-icon" {@attach icon("lock")}></span>
      <span class="schmoodle-row-text">
        <span>{activity.name}</span>
        <small>{activity.note || t("courses.locked")}</small>
      </span>
    </li>
  {:else if activity.kind === "label"}
    <li class="schmoodle-label">{activity.name}</li>
  {:else if own.length && ownFolder(activity)}
    <li>
      {@render linkRow(activity, "folder-open")}
      <ul class="schmoodle-rows schmoodle-nested">
        {#each own as item (item.key)}
          {@render fileRow(item, item.name, details(item, item.name))}
        {/each}
      </ul>
    </li>
  {:else if own[0]}
    {@render fileRow(own[0], activity.name, details(own[0], activity.name))}
  {:else if activity.kind === "assign"}
    <li>
      <button
        type="button"
        class="schmoodle-row"
        data-row
        data-assignment={activity.instance}
        onclick={() => nav.open({ page: "assignment", courseId, assignmentId: activity.instance })}
      >
        <span class="schmoodle-row-icon" {@attach icon(activityIcon("assign"))}></span>
        <span class="schmoodle-row-text">{activity.name}</span>
        <span class="schmoodle-row-icon" {@attach icon("chevron-right")}></span>
      </button>
    </li>
  {:else}
    <li>
      {@render linkRow(activity, activityIcon(activity.kind))}
      {#if activity.kind === "folder"}
        <p class="schmoodle-nested schmoodle-quiet">{t("courses.folderEmpty")}</p>
      {/if}
    </li>
  {/if}
{/snippet}

<Page
  {nav}
  title={course?.name ?? t("courses.course")}
  subtitle={course && course.shortName !== course.name ? course.shortName : ""}
  sources={[contents]}
>
  {#snippet actions()}
    <a
      class="clickable-icon"
      href={moodlePage}
      target="_blank"
      rel="noopener"
      aria-label={t("openInMoodle")}
      {@attach icon("external-link")}
    ></a>
  {/snippet}

  {#if courses.value && !course}
    <p class="schmoodle-empty">{t("courses.unknown")}</p>
  {:else}
    <div bind:this={body} {@attach watchVault}>
      <Loadable source={contents} isEmpty={(sections: Section[]) => !sections.some(visible)}>
        {#snippet empty()}
          <p>{t("courses.empty")}</p>
          <span {@attach takeFocus()}>
            <a href={moodlePage} target="_blank" rel="noopener">{t("openInMoodle")}</a>
          </span>
        {/snippet}
        {#snippet children(sections: Section[])}
          {#if items.length}
            <div class="schmoodle-toolbar schmoodle-downloads">
              {#if pending.length}
                <button type="button" class="mod-cta" onclick={() => void downloadAll()}>
                  {t("courses.downloadAll", { count: pending.length })}
                </button>
              {:else if files.ready && !job?.running}
                <span class="schmoodle-quiet">{t("courses.upToDate")}</span>
              {/if}
              <label class="schmoodle-keep" title={t("courses.keepHint")}>
                <span>{t("courses.keep")}</span>
                <span class="checkbox-container" class:is-enabled={kept}>
                  <input type="checkbox" checked={kept} onchange={keep} />
                </span>
              </label>
            </div>
          {/if}

          {#if job}
            <div class="schmoodle-progress" role="status">
              {#if job.running}
                <span>
                  {t("courses.progress", {
                    at: Math.min(job.total, job.done + job.failed.length + 1),
                    total: job.total,
                  })}
                </span>
                <progress value={job.done + job.failed.length} max={job.total}></progress>
                <button
                  type="button"
                  onclick={() => {
                    holdFocus();
                    files.stop(courseId);
                  }}
                >
                  {t("courses.stop")}
                </button>
              {:else}
                <span class:schmoodle-error-line={job.failed.length > 0}>
                  {#if job.failed.length}
                    {t("courses.failed", { failed: job.failed.length, total: job.total })}
                  {:else if job.stopped}
                    {t("courses.stopped", { done: job.done, total: job.total })}
                  {:else}
                    {tn("courses.finished", job.done)}
                  {/if}
                </span>
                {#if job.failed.length}
                  <button
                    type="button"
                    onclick={() => {
                      holdFocus();
                      void files.retry(courseId);
                    }}
                  >
                    {t("retry")}
                  </button>
                {/if}
                <IconButton
                  name="x"
                  label={t("courses.dismiss")}
                  onclick={() => {
                    holdFocus();
                    files.dismiss(courseId);
                  }}
                />
              {/if}
            </div>
          {/if}

          <div {@attach listNav} {@attach takeFocus()}>
            {#each sections.filter(visible) as section (section.id)}
              <section class="schmoodle-section">
                {#if section.name}<h3>{section.name}</h3>{/if}
                <ul class="schmoodle-rows">
                  {#each section.activities as activity (activity.id)}
                    {@render activityRows(activity)}
                  {/each}
                </ul>
              </section>
            {/each}
          </div>
        {/snippet}
      </Loadable>
    </div>
  {/if}
</Page>
