<script lang="ts">
  import { t, tn } from "../../i18n";
  import Loadable from "../components/Loadable.svelte";
  import Page from "../components/Page.svelte";
  import { dateTime } from "../lib/format";
  import { icon } from "../lib/icon";
  import { listNav } from "../lib/list-nav";
  import type { Navigator } from "../navigator.svelte";
  import type { App } from "../state/app.svelte";
  import { gradingList, gradingState } from "./state.svelte";

  const { app, nav }: { app: App; nav: Navigator } = $props();

  const list = $derived(gradingList(app));
  const grading = $derived(gradingState(app));

  $effect(() => {
    void list.ensure(0);
  });
</script>

<Page {nav} title={t("grading")} sources={[list]}>
  <Loadable source={list}>
    {#snippet empty()}
      <span {@attach icon("clipboard-check")}></span>
      <p>{t("grading.nothing")}</p>
      <small>{t("grading.nothingHint")}</small>
    {/snippet}
    {#snippet children(assignments)}
      <ul class="schmoodle-rows" {@attach listNav}>
        {#each assignments as each (each.id)}
          {@const drafts = grading.draftsIn(each.id).length}
          <li>
            <button
              type="button"
              class="schmoodle-row"
              data-row
              data-assignment={each.id}
              onclick={() =>
                nav.open({ page: "submissions", courseId: each.courseId, assignmentId: each.id })}
            >
              <span class="schmoodle-row-text">
                <span>{each.name}</span>
                <small>{each.courseName}</small>
                <small>
                  {t("grading.submitted", {
                    submitted: each.submitted,
                    total: each.participants,
                  })}{each.dueDate
                    ? ` · ${t("grading.due", { date: dateTime(each.dueDate) })}`
                    : ""}
                </small>
              </span>
              <span class="schmoodle-row-meta schmoodle-grading-badges">
                {#if drafts}
                  <span class="schmoodle-badge">{tn("grading.drafts", drafts)}</span>
                {/if}
                {#if each.needGrading}
                  <span class="schmoodle-badge is-accent">
                    {tn("grading.toGrade", each.needGrading)}
                  </span>
                {:else if each.submitted}
                  <span class="schmoodle-badge is-done">{t("grading.allGraded")}</span>
                {/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/snippet}
  </Loadable>
</Page>
