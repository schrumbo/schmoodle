<script lang="ts">
  import { untrack } from "svelte";
  import { courseItems, downloadRoot } from "../../core/files/course";
  import { isPending } from "../../core/files/library";
  import { drain } from "../../core/files/pool";
  import type { Course } from "../../core/moodle/courses";
  import { LOCALE, t, tn } from "../../i18n";
  import Loadable from "../components/Loadable.svelte";
  import Page, { type PageSource } from "../components/Page.svelte";
  import { icon } from "../lib/icon";
  import { listNav } from "../lib/list-nav";
  import type { Navigator } from "../navigator.svelte";
  import type { App } from "../state/app.svelte";
  import { contentsResource, courseFiles, coursesResource } from "./downloads.svelte";
  import { takeFocus } from "./focus";

  const { app, nav }: { app: App; nav: Navigator } = $props();

  const FILTER_FROM = 8;
  const LOOK_INTO = 30;

  const files = $derived(courseFiles(app));
  const courses = $derived(coursesResource(app));

  let query = $state("");
  let unfolded = $state(false);
  let list = $state<HTMLElement>();

  function running(course: Course): boolean {
    return !course.hidden && (!course.endDate || course.endDate * 1000 > Date.now());
  }

  const byName = (a: Course, b: Course) => a.name.localeCompare(b.name, LOCALE);

  const all = $derived(courses.value ?? []);
  const current = $derived(all.filter(running).sort(byName));
  const past = $derived(
    all.filter((course) => !running(course)).sort((a, b) => b.endDate - a.endDate || byName(a, b)),
  );
  const needle = $derived(query.trim().toLocaleLowerCase(LOCALE));
  const matches = (course: Course) =>
    `${course.name} ${course.shortName}`.toLocaleLowerCase(LOCALE).includes(needle);
  const shownCurrent = $derived(current.filter(matches));
  const shownPast = $derived(past.filter(matches));
  const showPast = $derived(unfolded || needle !== "" || current.length === 0);

  const watched = $derived(
    [...current, ...past.filter((course) => files.snapshot.keep.includes(course.id))].slice(
      0,
      LOOK_INTO,
    ),
  );

  const pending = $derived.by(() => {
    const root = downloadRoot(app.settings.folder);
    return new Map(
      (files.ready ? watched : []).map((course) => {
        const sections = contentsResource(app, course.id).value ?? [];
        const items = courseItems(root, course, sections);
        return [course.id, items.filter((item) => isPending(files.snapshot, item)).length];
      }),
    );
  });

  function look(wanted: readonly Course[], fresh: boolean): Promise<void> {
    const queue = wanted.map((course) => contentsResource(app, course.id));
    return drain(
      () => queue.shift(),
      3,
      (resource) => (fresh ? resource.refresh() : resource.ensure()),
    );
  }

  const source: PageSource = {
    get busy() {
      return courses.busy;
    },
    get error() {
      return courses.error;
    },
    get value() {
      return courses.value;
    },
    get fetchedAt() {
      return courses.fetchedAt;
    },
    async refresh() {
      await courses.refresh();
      await look(watched, true);
    },
  };

  $effect(() => {
    const wanted = watched;
    untrack(() => void look(wanted, false));
  });

  $effect(() => {
    void courses.ensure();
  });

  function open(courseId: number): void {
    files.lastCourse = courseId;
    nav.open({ page: "course", courseId });
  }

  function filterKeys(event: KeyboardEvent): void {
    const first = list?.querySelector<HTMLElement>("[data-row]");
    if (event.key === "ArrowDown") {
      event.preventDefault();
      first?.focus();
    } else if (event.key === "Enter" && needle) {
      event.preventDefault();
      first?.click();
    } else if (event.key === "Escape" && query) {
      event.preventDefault();
      query = "";
    }
  }
</script>

{#snippet rows(shown: readonly Course[])}
  <ul class="schmoodle-rows">
    {#each shown as course (course.id)}
      {@const count = pending.get(course.id) ?? 0}
      <li>
        <button
          type="button"
          class="schmoodle-row"
          data-row
          data-course={course.id}
          onclick={() => open(course.id)}
        >
          <span class="schmoodle-row-text">
            <span>{course.name}</span>
            {#if course.shortName !== course.name}
              <small>{course.shortName}</small>
            {/if}
          </span>
          {#if files.snapshot.keep.includes(course.id)}
            <span class="schmoodle-row-icon" title={t("courses.kept")}>
              <span {@attach icon("hard-drive-download")}></span>
              <span class="schmoodle-sr">{t("courses.kept")}</span>
            </span>
          {/if}
          {#if count}
            <span class="schmoodle-badge is-accent">{tn("courses.pending", count)}</span>
          {/if}
        </button>
      </li>
    {/each}
  </ul>
{/snippet}

<Page {nav} title={t("courses.title")} sources={[source]}>
  <Loadable source={courses}>
    {#snippet empty()}
      <p>{t("courses.none")}</p>
      <a href={`${app.account?.address}/my/courses.php`} target="_blank" rel="noopener">
        {t("openInMoodle")}
      </a>
    {/snippet}
    {#if all.length >= FILTER_FROM}
      <input
        type="search"
        class="schmoodle-filter"
        aria-label={t("courses.filter")}
        placeholder={t("courses.filter")}
        bind:value={query}
        onkeydown={filterKeys}
      />
    {/if}
    <div
      bind:this={list}
      {@attach listNav}
      {@attach takeFocus(`[data-course="${files.lastCourse}"]`)}
    >
      {@render rows(shownCurrent)}
      {#if needle && !shownCurrent.length && !shownPast.length}
        <p class="schmoodle-empty">{t("courses.noMatch", { query: query.trim() })}</p>
      {/if}
      {#if shownPast.length}
        <button
          type="button"
          class="schmoodle-fold"
          data-row
          aria-expanded={showPast}
          onclick={() => (unfolded = !showPast)}
        >
          <span {@attach icon(showPast ? "chevron-down" : "chevron-right")}></span>
          {t("courses.past", { count: shownPast.length })}
        </button>
        {#if showPast}{@render rows(shownPast)}{/if}
      {/if}
    </div>
  </Loadable>
</Page>
