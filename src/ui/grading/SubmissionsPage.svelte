<script lang="ts">
  import { tick, untrack } from "svelte";
  import { formatGrade } from "../../core/grading/grade";
  import type { Participant } from "../../core/moodle/grading";
  import { LOCALE, t, tn } from "../../i18n";
  import LabeledButton from "../components/LabeledButton.svelte";
  import Loadable from "../components/Loadable.svelte";
  import Page from "../components/Page.svelte";
  import type { Navigator } from "../navigator.svelte";
  import type { App } from "../state/app.svelte";
  import Grader from "./Grader.svelte";
  import { assignmentData, gradingState, type Filter } from "./state.svelte";

  const {
    app,
    nav,
    courseId,
    assignmentId,
    userId,
  }: {
    app: App;
    nav: Navigator;
    courseId: number;
    assignmentId: number;
    userId?: number | undefined;
  } = $props();

  const id = $props.id();
  const FILTERS: readonly Filter[] = ["todo", "all", "missing"];

  const grading = $derived(gradingState(app));
  const resource = $derived(assignmentData(app, courseId, assignmentId));
  $effect(() => {
    const source = resource;
    untrack(() => void source.ensure(0));
  });

  const data = $derived(resource.value);

  $effect(() => {
    const assignment = data?.assignment;
    if (assignment) void grading.lookForCopies(assignment);
  });
  const people = $derived(data?.participants ?? []);
  const drafts = $derived(grading.draftsIn(assignmentId));
  const filter = $derived<Filter>(
    grading.filters[assignmentId] ?? (people.some((each) => each.needsGrading) ? "todo" : "all"),
  );
  const matches = (each: Participant): boolean =>
    filter === "all" ||
    (filter === "missing"
      ? !each.submitted
      : each.needsGrading || (data !== null && grading.draftOf(data, each.id) !== undefined));
  const selected = $derived(
    userId ?? grading.selected[assignmentId] ?? people.find((each) => matches(each))?.id,
  );
  const visible = $derived(people.filter((each) => each.id === selected || matches(each)));
  const current = $derived(people.find((each) => each.id === selected));
  const download = $derived(
    grading.download?.assignmentId === assignmentId ? grading.download : null,
  );

  let root = $state<HTMLElement>();
  let list = $state<HTMLElement>();
  let detail = $state<HTMLElement>();

  $effect(() => {
    const next = selected;
    if (!next) return;
    untrack(() => {
      if (grading.selected[assignmentId] === next) return;
      grading.selected[assignmentId] = next;
    });
  });

  let focused = false;
  $effect(() => {
    if (focused || !data || !list) return;
    focused = true;
    const active = document.activeElement;
    if (!active || active === document.body) void tick().then(() => focusShown());
  });

  const narrow = () => list?.offsetParent === null || detail?.offsetParent === null;

  function focusShown(): void {
    const row = list?.querySelector<HTMLElement>(`[data-user="${selected}"]`);
    if (row && list?.offsetParent !== null) row.focus();
    else detail?.focus();
  }

  function select(next: number, how: "open" | "replace"): void {
    grading.selected[assignmentId] = next;
    if (!narrow() && !userId) return;
    nav[how]({ page: "submissions", courseId, assignmentId, userId: next });
  }

  async function move(step: number): Promise<void> {
    const at = visible.findIndex((each) => each.id === selected);
    const next = visible[at + step];
    if (!next) {
      if (grading.focusGrade) app.host.notice(t("grading.last"));
      grading.focusGrade = false;
      return;
    }
    const typing = grading.focusGrade;
    select(next.id, "replace");
    await tick();
    if (!typing || !root?.contains(document.activeElement)) focusShown();
  }

  function keys(event: KeyboardEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !root?.contains(target)) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      grading.focusGrade = true;
      void move(1);
      return;
    }
    if (mod || event.altKey || event.shiftKey) return;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    if (narrow() && !userId) {
      if (!["ArrowDown", "ArrowUp", "j", "k"].includes(event.key)) return;
      event.preventDefault();
      const rows = [...(list?.querySelectorAll<HTMLElement>("[data-user]") ?? [])];
      const step = event.key === "ArrowDown" || event.key === "j" ? 1 : -1;
      rows[rows.indexOf(target) + step]?.focus();
      return;
    }
    const step = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    void move(step);
  }

  const badge = (each: Participant): { text: string; kind: string } => {
    if (data && grading.draftOf(data, each.id)) {
      return { text: t("grading.status.draft"), kind: "is-accent" };
    }
    if (each.needsGrading) return { text: t("grading.status.todo"), kind: "is-late" };
    const grade = data?.grades.find((entry) => entry.userId === each.id)?.grade ?? null;
    const words = data ? formatGrade(grade, data.assignment.grade, data.scale, LOCALE) : "";
    if (words) return { text: words, kind: "is-done" };
    return {
      text: t(each.submitted ? "grading.status.handedIn" : "grading.status.missing"),
      kind: "",
    };
  };
</script>

<svelte:window onkeydowncapture={keys} />

<div bind:this={root} class="schmoodle-grading">
  <Page
    {nav}
    title={data?.assignment.name ?? t("grading")}
    subtitle={data?.assignment.courseName ?? ""}
    sources={[resource]}
  >
    <Loadable source={resource}>
      {#snippet children(value)}
        <div class="schmoodle-toolbar schmoodle-grading-bar" class:is-open={userId !== undefined}>
          <div class="schmoodle-segments" role="radiogroup" aria-labelledby="{id}-filter">
            <span id="{id}-filter" class="schmoodle-sr">{t("grading.filter")}</span>
            {#each FILTERS as each (each)}
              <label>
                <input
                  type="radio"
                  name="{id}-filter"
                  value={each}
                  checked={filter === each}
                  onchange={() => (grading.filters[assignmentId] = each)}
                />
                <span>{t(`grading.filter.${each}`)}</span>
              </label>
            {/each}
          </div>
          <div class="schmoodle-grading-actions">
            {#if download}
              <span role="status">
                {t("grading.downloading", { done: download.done, total: download.total })}
              </span>
              <button type="button" onclick={() => grading.cancelDownload()}>{t("cancel")}</button>
            {:else}
              <LabeledButton
                name="download"
                data-action="download-all"
                label={t("grading.downloadAll")}
                disabled={!value.participants.some((each) => each.submitted)}
                onclick={() => void grading.downloadAll(value)}
              />
            {/if}
            {#if grading.copies[assignmentId]}
              <LabeledButton
                name="trash-2"
                data-action="remove-copies"
                label={t("grading.removeCopies")}
                onclick={() => void grading.removeCopies(value.assignment)}
              />
            {/if}
            {#if grading.publishing}
              <span role="status">{t("grading.publishing", grading.publishing)}</span>
            {:else if drafts.length}
              <button
                type="button"
                class="mod-cta schmoodle-grading-publish-all"
                onclick={() => void grading.publishAll(assignmentId)}
              >
                {tn("grading.publishAll", drafts.length)}
              </button>
            {/if}
          </div>
        </div>

        <div class="schmoodle-grading-split" class:is-open={userId !== undefined}>
          <div bind:this={list} class="schmoodle-grading-list">
            {#if visible.length}
              <span id="{id}-people" class="schmoodle-sr">{t("grading.participants")}</span>
              <ul class="schmoodle-rows" aria-labelledby="{id}-people">
                {#each visible as each (each.id)}
                  {@const state = badge(each)}
                  <li>
                    <button
                      type="button"
                      class="schmoodle-row"
                      data-user={each.id}
                      aria-current={each.id === selected ? "true" : undefined}
                      onclick={() => select(each.id, "open")}
                    >
                      <span class="schmoodle-row-text">
                        <span>{each.name}</span>
                        {#if value.assignment.teamSubmission && each.groupName}
                          <small>{each.groupName}</small>
                        {/if}
                      </span>
                      <span class="schmoodle-badge {state.kind}">{state.text}</span>
                    </button>
                  </li>
                {/each}
              </ul>
            {:else}
              <div class="schmoodle-empty">
                <p>{t(`grading.empty.${filter}`)}</p>
                {#if filter !== "all"}
                  <button type="button" onclick={() => (grading.filters[assignmentId] = "all")}>
                    {t("grading.showAll")}
                  </button>
                {/if}
              </div>
            {/if}
          </div>
          <div bind:this={detail} class="schmoodle-grading-detail" tabindex="-1">
            {#if current}
              {#key current.id}
                <Grader {app} data={value} participant={current} />
              {/key}
            {:else if visible.length}
              <div class="schmoodle-empty"><p>{t("grading.choose")}</p></div>
            {/if}
          </div>
        </div>
      {/snippet}
    </Loadable>
  </Page>
</div>
