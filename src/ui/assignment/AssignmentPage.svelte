<script lang="ts">
  import { hasChanges } from "../../core/assignments/plan";
  import { situation, type Situation } from "../../core/assignments/situation";
  import {
    currentSubmission,
    type Assignment,
    type SubmissionStatus,
  } from "../../core/moodle/assignments";
  import { t, tn } from "../../i18n";
  import Loadable from "../components/Loadable.svelte";
  import Page from "../components/Page.svelte";
  import { dateTime, relative } from "../lib/format";
  import type { Navigator } from "../navigator.svelte";
  import type { App } from "../state/app.svelte";
  import FileRows from "./FileRows.svelte";
  import Rich from "./Rich.svelte";
  import { assignmentsOf, courseResource, statusResource } from "./state.svelte";
  import Statement from "./Statement.svelte";
  import SubmitSheet from "./SubmitSheet.svelte";

  const {
    app,
    nav,
    courseId,
    assignmentId,
  }: { app: App; nav: Navigator; courseId: number; assignmentId: number } = $props();

  const assignments = $derived(assignmentsOf(app));
  const editor = $derived(assignments.editor(assignmentId));
  const course = $derived(courseResource(app, courseId));
  const status = $derived(statusResource(app, assignmentId));
  const assignment = $derived(course.value?.find((entry) => entry.id === assignmentId));
  const data = $derived(assignment && status.value ? { assignment, status: status.value } : null);
  const gone = $derived(Boolean(course.value && !assignment && !course.busy));
  const page = $derived(
    `${app.account?.address ?? ""}/mod/assign/view.php?id=${assignment?.cmid ?? 0}`,
  );
  const origin = $derived({ site: app.account?.address ?? "", page });

  let accepted = $state(false);
  let restoreFocus = false;

  $effect(() => {
    void course.ensure();
    void status.ensure(0);
  });

  $effect(() => {
    const shown = editor;
    return () => {
      if (shown.message?.kind === "done") shown.message = null;
    };
  });

  function close(): void {
    restoreFocus = true;
    editor.open = false;
  }

  function regain(node: HTMLElement): void {
    if (!restoreFocus) return;
    restoreFocus = false;
    node.focus();
  }

  const stand = (entry: Assignment, found: SubmissionStatus): Situation =>
    situation(entry, found, app.account?.userId ?? 0, Math.floor(Date.now() / 1000));

  function label(at: Situation, found: SubmissionStatus): string {
    if (found.lastAttempt?.graded || found.feedback) return t("assignment.stateGraded");
    if (at.waiting && at.done) return tn("assignment.stateWaiting", at.waiting);
    if (at.done) return t(at.late ? "assignment.stateLate" : "assignment.stateSubmitted");
    if (at.state === "draft") return t("assignment.stateDraft");
    if (at.state === "reopened") return t("assignment.stateReopened");
    return t(at.blocked === "no-online" ? "assignment.stateOffline" : "assignment.none");
  }

  function why(entry: Assignment, at: Situation): string {
    switch (at.blocked) {
      case null:
      case "no-online":
        return "";
      case "timed":
        return t("assignment.blockedTimed");
      case "locked":
        return t("assignment.blockedLocked");
      case "not-open":
        return t("assignment.blockedNotOpen", { date: dateTime(entry.allowFrom) });
      case "no-group":
        return t("assignment.blockedNoGroup");
      case "closed":
        return t("assignment.blockedClosed", { date: dateTime(entry.cutoffDate) });
      case "submitted":
        return t("assignment.blockedSubmitted");
      case "refused":
        return t("assignment.blockedRefused");
    }
  }
</script>

<Page
  {nav}
  title={assignment?.name ?? t("assignment.title")}
  subtitle={assignment?.courseName ?? ""}
  sources={[course, status]}
>
  {#if gone}
    <div class="schmoodle-empty"><p>{t("assignment.gone")}</p></div>
  {:else}
    <Loadable source={{ value: data, busy: course.busy || status.busy }}>
      {#snippet children(found)}
        {@const entry = found.assignment}
        {@const state = found.status}
        {@const at = stand(entry, state)}
        {@const current = currentSubmission(entry, state)}
        {@const grader = state.gradingSummary}
        {#if editor.open && !grader}
          <SubmitSheet
            {app}
            assignment={entry}
            status={state}
            {editor}
            editable={at.canEdit}
            {origin}
            {close}
          />
        {:else}
          <div class="schmoodle-summary">
            <div class="schmoodle-summary-state">
              {#if grader}
                <strong>{t("assignment.teacher")}</strong>
                <span class="schmoodle-muted">
                  {t("assignment.teacherCounts", {
                    submitted: grader.submitted,
                    participants: grader.participants,
                    needGrading: grader.needGrading,
                  })}
                </span>
              {:else}
                <span
                  class="schmoodle-badge"
                  class:is-done={at.done || state.feedback}
                  class:is-late={!at.done &&
                    !state.feedback &&
                    at.due &&
                    at.due * 1000 < Date.now()}
                >
                  {label(at, state)}
                </span>
                {#if at.submittedAt}
                  <span class="schmoodle-muted">
                    {state.feedback
                      ? t("assignment.submittedOn", { date: dateTime(at.submittedAt) })
                      : dateTime(at.submittedAt)}
                  </span>
                {/if}
              {/if}
            </div>
            <div>
              {#if at.due}
                <strong>{t(at.extended ? "assignment.dueExtended" : "assignment.due")}</strong>
                {dateTime(at.due)}
                <span class="schmoodle-muted">· {relative(at.due)}</span>
              {:else}
                <span class="schmoodle-muted">{t("assignment.noDue")}</span>
              {/if}
            </div>
            {#if !grader}
              {#if why(entry, at)}<p>{why(entry, at)}</p>{/if}
              {#if at.canEdit && !at.done && at.due && at.due * 1000 < Date.now()}
                <p class="schmoodle-warning">{t("assignment.late")}</p>
              {/if}
              {#if hasChanges(editor.draft)}
                <p class="schmoodle-warning">{t("assignment.unsent")}</p>
              {/if}
              {#if at.canSubmit}
                <p class="schmoodle-muted">{t("assignment.submitHint")}</p>
                {#if entry.requiresStatement}
                  <Statement html={entry.statement} {origin} bind:accepted />
                {/if}
              {/if}
            {/if}
            <div class="schmoodle-toolbar">
              {#if grader}
                <button
                  type="button"
                  class="mod-cta"
                  data-row
                  onclick={() => nav.open({ page: "submissions", courseId, assignmentId })}
                >
                  {t("assignment.openSubmissions")}
                </button>
              {:else}
                {#if at.canSubmit}
                  <button
                    type="button"
                    class="mod-cta"
                    data-action="submit"
                    aria-busy={editor.busy}
                    disabled={editor.busy || (entry.requiresStatement && !accepted)}
                    onclick={() => editor.submit(entry, state, accepted)}
                  >
                    {t("assignment.submit")}
                  </button>
                {/if}
                {#if at.canEdit}
                  <button
                    type="button"
                    data-row
                    data-action="edit"
                    class:mod-cta={!at.canSubmit && (!at.done || hasChanges(editor.draft))}
                    disabled={editor.busy}
                    {@attach regain}
                    onclick={() => (editor.open = true)}
                  >
                    {#if hasChanges(editor.draft)}
                      {t("assignment.resume")}
                    {:else}
                      {t(
                        current?.files.length || current?.text
                          ? "assignment.edit"
                          : "assignment.add",
                      )}
                    {/if}
                  </button>
                {/if}
              {/if}
              <a class="schmoodle-link" href={page}>{t("openInMoodle")}</a>
            </div>
            <p
              class={editor.message?.kind === "failed" ? "schmoodle-problems" : "schmoodle-success"}
              role="status"
            >
              {editor.busy ? t("assignment.stepSave") : (editor.message?.text ?? "")}
            </p>
          </div>

          {#if !grader && state.feedback}
            {@const feedback = state.feedback}
            <h3>{t("assignment.feedback")}</h3>
            {#if feedback.gradeText}<p class="schmoodle-grade">{feedback.gradeText}</p>{/if}
            {#if feedback.gradedAt}
              <small>{t("assignment.gradedOn", { date: dateTime(feedback.gradedAt) })}</small>
            {/if}
            {#if feedback.comments}<Rich html={feedback.comments.value} {origin} />{/if}
            {#if feedback.files.length}
              <FileRows
                files={feedback.files}
                saving={assignments.saving}
                keep={(file) => assignments.keep(entry, file)}
              />
            {/if}
          {/if}

          {#if !grader && current && (current.files.length || current.text)}
            <h3>{t(entry.teamSubmission ? "assignment.yoursTeam" : "assignment.yours")}</h3>
            {#if current.files.length}
              <FileRows
                files={current.files}
                saving={assignments.saving}
                keep={(file) => assignments.keep(entry, file)}
              />
            {/if}
            {#if current.text}
              <div class="schmoodle-quote"><Rich html={current.text.value} {origin} /></div>
            {/if}
            {#if at.canRemove}
              <button
                type="button"
                class="schmoodle-link"
                data-action="remove"
                disabled={editor.busy}
                onclick={() => editor.remove(entry, state)}
              >
                {t("assignment.remove")}
              </button>
            {/if}
          {/if}

          {#if entry.intro || entry.activity || entry.attachments.length}
            <h3>{t("assignment.task")}</h3>
            {#if entry.intro}<Rich html={entry.intro} {origin} />{/if}
            {#if entry.activity}<Rich html={entry.activity} {origin} />{/if}
            {#if entry.attachments.length}
              <FileRows
                files={entry.attachments}
                saving={assignments.saving}
                keep={(file) => assignments.keep(entry, file)}
              />
            {/if}
          {/if}

          <dl class="schmoodle-facts">
            {#if entry.allowFrom * 1000 > Date.now()}
              <dt>{t("assignment.opens")}</dt>
              <dd>{dateTime(entry.allowFrom)}</dd>
            {/if}
            {#if entry.cutoffDate}
              <dt>{t("assignment.cutoff")}</dt>
              <dd>{dateTime(entry.cutoffDate)}</dd>
            {/if}
            {#if entry.maxAttempts !== 1 && state.lastAttempt?.submission && !grader}
              <dt>{t("assignment.attempt")}</dt>
              <dd>
                {#if entry.maxAttempts > 0}
                  {t("assignment.attemptOf", {
                    attempt: state.lastAttempt.submission.attempt + 1,
                    max: entry.maxAttempts,
                  })}
                {:else}
                  {state.lastAttempt.submission.attempt + 1}
                {/if}
              </dd>
            {/if}
            {#if entry.teamSubmission}
              <dt>{t("assignment.team")}</dt>
              <dd>{t("assignment.teamNote")}</dd>
            {/if}
            <dt>{t("assignment.graded")}</dt>
            <dd>
              {#if entry.grade.kind === "points"}
                {t("assignment.gradePoints", { max: entry.grade.max })}
              {:else}
                {t(entry.grade.kind === "scale" ? "assignment.gradeScale" : "assignment.gradeNone")}
              {/if}
            </dd>
          </dl>

          {#if !grader && state.previous.length}
            <details>
              <summary>{tn("assignment.previous", state.previous.length)}</summary>
              {#each state.previous as old (old.attempt)}
                <h3>{t("assignment.previousItem", { attempt: old.attempt + 1 })}</h3>
                {#if old.submission?.files.length}
                  <FileRows
                    files={old.submission.files}
                    saving={assignments.saving}
                    keep={(file) => assignments.keep(entry, file)}
                  />
                {/if}
                {#if old.submission?.text}
                  <Rich html={old.submission.text.value} {origin} />
                {/if}
              {/each}
            </details>
          {/if}
        {/if}
      {/snippet}
    </Loadable>
  {/if}
</Page>
