<script lang="ts">
  import { buckets, type TodoItem } from "../../core/assignments/overview";
  import type { ActionEvent } from "../../core/moodle/calendar";
  import { t, tn } from "../../i18n";
  import { assignmentsOf, overviewResource } from "../assignment/state.svelte";
  import Loadable from "../components/Loadable.svelte";
  import Page from "../components/Page.svelte";
  import { dateTime, relative } from "../lib/format";
  import { icon } from "../lib/icon";
  import { listNav } from "../lib/list-nav";
  import type { Navigator } from "../navigator.svelte";
  import type { App } from "../state/app.svelte";

  const { app, nav }: { app: App; nav: Navigator } = $props();

  const overview = $derived(overviewResource(app));

  $effect(() => {
    assignmentsOf(app);
    void overview.ensure();
  });

  function open(item: TodoItem): void {
    nav.open({ page: "assignment", courseId: item.courseId, assignmentId: item.id });
  }

  function note(item: TodoItem, now: number): string {
    if (item.blocked === "not-open") return t("today.opens", { date: dateTime(item.allowFrom) });
    if (item.blocked === "no-group") return t("today.noGroup");
    if (item.draft && !item.done && item.due >= now) return t("today.draft");
    return "";
  }

  const feedback = (item: TodoItem) => (item.hasComments ? t("today.feedback") : "");

  const ours = (event: ActionEvent) => event.url.startsWith(`${app.account?.address ?? ""}/`);
</script>

{#snippet rows(items: readonly TodoItem[], name: string, now: number, graded = false)}
  <ul class="schmoodle-rows" data-list={name}>
    {#each items as item (item.id)}
      <li>
        <button type="button" class="schmoodle-row" data-row onclick={() => open(item)}>
          <span
            class="schmoodle-row-icon"
            {@attach icon(graded ? "check-circle" : item.draft ? "file-pen" : "circle")}
          ></span>
          <span class="schmoodle-row-text">
            {item.name}
            <small>
              {[item.courseName, graded ? feedback(item) : note(item, now)]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </span>
          <span class="schmoodle-row-meta">
            {#if graded}
              {item.gradeText}
            {:else if item.due}
              {relative(item.due)}
              <span class="schmoodle-exact">{dateTime(item.due)}</span>
            {:else}
              {t("today.noDue")}
            {/if}
          </span>
        </button>
      </li>
    {/each}
  </ul>
{/snippet}

<Page {nav} title={t("today")} sources={[overview]}>
  <Loadable source={overview}>
    {#snippet children(found)}
      {@const now = Math.floor(Date.now() / 1000)}
      {@const lists = buckets(found.items, now)}
      {@const next = lists.next}
      {@const without = (items: readonly TodoItem[]) => items.filter((item) => item !== next)}
      {@const events = found.events.filter((event) => event.time >= now)}
      <div {@attach listNav}>
        {#if next}
          <section class="schmoodle-next">
            <div class="schmoodle-next-text">
              <small class:schmoodle-warning={next.due > 0 && next.due < now}>
                {t(next.due && next.due < now ? "today.nextOverdue" : "today.next")}
              </small>
              <strong>{next.name}</strong>
              <span class="schmoodle-muted">{next.courseName}</span>
              <span>
                {next.due ? `${relative(next.due)} · ${dateTime(next.due)}` : t("today.noDue")}
              </span>
              {#if next.draft}<small>{t("today.draft")}</small>{/if}
            </div>
            <button type="button" class="mod-cta" data-row onclick={() => open(next)}>
              {t("open")}
            </button>
          </section>
        {:else if !lists.overdue.length && !lists.soon.length && !lists.later.length}
          <div class="schmoodle-empty">
            <span class="schmoodle-row-icon" {@attach icon("circle-check")}></span>
            <p>{t("today.clear")}</p>
            {#if lists.handedIn}<p>{tn("today.handedIn", lists.handedIn)}</p>{/if}
            {#if found.grades}
              <p>{t("today.teaching")}</p>
              <button type="button" data-row onclick={() => nav.open({ page: "grading" })}>
                {t("today.goGrading")}
              </button>
            {:else}
              <button type="button" data-row onclick={() => nav.open({ page: "courses" })}>
                {t("today.goCourses")}
              </button>
            {/if}
          </div>
        {/if}

        {#if without(lists.overdue).length}
          <h3>{t("today.overdue")}</h3>
          {@render rows(without(lists.overdue), "overdue", now)}
        {/if}
        {#if without(lists.soon).length}
          <h3>{t("today.soon")}</h3>
          {@render rows(without(lists.soon), "soon", now)}
        {/if}
        {#if without(lists.later).length}
          <h3>{t("today.later")}</h3>
          {@render rows(without(lists.later), "later", now)}
        {/if}

        {#if events.length}
          <h3>{t("today.calendar")}</h3>
          <ul class="schmoodle-rows" data-list="calendar">
            {#each events as event (event.id)}
              <li>
                {#if ours(event)}
                  <a class="schmoodle-row" data-row href={event.url}>
                    <span class="schmoodle-row-icon" {@attach icon("calendar")}></span>
                    <span class="schmoodle-row-text">
                      {event.activityName}
                      <small>{event.courseName}</small>
                    </span>
                    <span class="schmoodle-row-meta">
                      {relative(event.time)}
                      <span class="schmoodle-exact">{dateTime(event.time)}</span>
                    </span>
                    <span class="schmoodle-row-icon" {@attach icon("external-link")}></span>
                  </a>
                {:else}
                  <div class="schmoodle-row">
                    <span class="schmoodle-row-icon" {@attach icon("calendar")}></span>
                    <span class="schmoodle-row-text">
                      {event.activityName}
                      <small>{event.courseName}</small>
                    </span>
                    <span class="schmoodle-row-meta">{relative(event.time)}</span>
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        {#if lists.graded.length}
          <h3>{t("today.graded")}</h3>
          {@render rows(lists.graded, "graded", now, true)}
        {/if}

        {#if lists.closed.length}
          <details>
            <summary>{tn("today.closed", lists.closed.length)}</summary>
            {@render rows(lists.closed, "closed", now)}
          </details>
        {/if}

        {#if (next || lists.overdue.length) && lists.handedIn}
          <p class="schmoodle-done">{tn("today.handedIn", lists.handedIn)}</p>
        {/if}
        {#if found.unchecked}
          <p class="schmoodle-done">{tn("today.unchecked", found.unchecked)}</p>
        {/if}
      </div>
    {/snippet}
  </Loadable>
</Page>
