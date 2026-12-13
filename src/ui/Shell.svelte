<script lang="ts">
  import { t, type TextKey } from "../i18n";
  import AssignmentPage from "./assignment/AssignmentPage.svelte";
  import CoursePage from "./courses/CoursePage.svelte";
  import CoursesPage from "./courses/CoursesPage.svelte";
  import GradingPage from "./grading/GradingPage.svelte";
  import SubmissionsPage from "./grading/SubmissionsPage.svelte";
  import { teaches } from "./grading/state.svelte";
  import type { Navigator } from "./navigator.svelte";
  import ComposePage from "./news/ComposePage.svelte";
  import NewsPage from "./news/NewsPage.svelte";
  import { tabOf, type Route } from "./route";
  import SignInPage from "./signin/SignInPage.svelte";
  import type { App } from "./state/app.svelte";
  import TodayPage from "./today/TodayPage.svelte";

  const { app, nav }: { app: App; nav: Navigator } = $props();

  const route = $derived(nav.route);
  const tabs = $derived(
    (["today", "courses", "grading", "news"] as const).filter(
      (tab) => tab !== "grading" || (app.account && (teaches(app) || tabOf(route) === "grading")),
    ),
  );

  function open(tab: (typeof tabs)[number]): void {
    nav.open({ page: tab } as Route);
  }

  function keys(event: KeyboardEvent): void {
    if (event.key === "Escape" && !event.defaultPrevented && nav.back()) event.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="schmoodle" onkeydown={keys}>
  {#if app.account}
    <nav class="schmoodle-tabs">
      {#each tabs as tab (tab)}
        <button
          type="button"
          data-tab={tab}
          aria-current={tabOf(route) === tab ? "page" : undefined}
          onclick={() => open(tab)}
        >
          {t(tab satisfies TextKey)}
        </button>
      {/each}
    </nav>
    <main class="schmoodle-page">
      {#if route.page === "today"}
        <TodayPage {app} {nav} />
      {:else if route.page === "courses"}
        <CoursesPage {app} {nav} />
      {:else if route.page === "course"}
        {#key route.courseId}<CoursePage {app} {nav} courseId={route.courseId} />{/key}
      {:else if route.page === "assignment"}
        {#key route.assignmentId}
          <AssignmentPage {app} {nav} courseId={route.courseId} assignmentId={route.assignmentId} />
        {/key}
      {:else if route.page === "grading"}
        <GradingPage {app} {nav} />
      {:else if route.page === "submissions"}
        {#key route.assignmentId}
          <SubmissionsPage
            {app}
            {nav}
            courseId={route.courseId}
            assignmentId={route.assignmentId}
            userId={route.userId}
          />
        {/key}
      {:else if route.page === "news"}
        <NewsPage {app} {nav} />
      {:else if route.page === "compose"}
        <ComposePage {app} {nav} courseId={route.courseId} />
      {/if}
    </main>
  {:else}
    <SignInPage {app} />
  {/if}
</div>
