<script lang="ts">
  import { Platform } from "obsidian";
  import { untrack } from "svelte";
  import { formatGrade, parseGrade } from "../../core/grading/grade";
  import { draftKey } from "../../core/grading/drafts";
  import { currentSubmission } from "../../core/moodle/assignments";
  import type { Participant, Standing } from "../../core/moodle/grading";
  import { LOCALE, t } from "../../i18n";
  import Rich from "../assignment/Rich.svelte";
  import Loadable from "../components/Loadable.svelte";
  import { dateTime, fileSize } from "../lib/format";
  import { icon } from "../lib/icon";
  import type { App } from "../state/app.svelte";
  import {
    gradingState,
    membersOf,
    participantData,
    type AssignmentData,
    type ParticipantData,
  } from "./state.svelte";

  const { app, data, participant }: { app: App; data: AssignmentData; participant: Participant } =
    $props();

  const id = $props.id();
  const grading = $derived(gradingState(app));
  const resource = $derived(participantData(app, data, participant.id));
  $effect(() => {
    const source = resource;
    untrack(() => void source.ensure(0));
  });

  const assignment = $derived(data.assignment);
  const members = $derived(membersOf(data, participant.id));
  const draft = $derived(grading.draftOf(data, participant.id));
  const key = $derived(draft ? draftKey(assignment.id, draft.userId, draft.team) : "");
  const problem = $derived(key ? grading.problems[key] : undefined);
  const method = $derived(grading.method(data));
  const page = $derived(
    `${app.account?.address ?? ""}/mod/assign/view.php?id=${assignment.cmid}` +
      (participant.blindId ? "&action=grading" : `&action=grader&userid=${participant.id}`),
  );
  const origin = $derived({ site: app.account?.address ?? "", page });

  const nameOf = (userId: number) =>
    data.participants.find((each) => each.id === userId)?.name ?? String(userId);
  const words = (grade: number | null) => formatGrade(grade, assignment.grade, data.scale, LOCALE);
  const typed = (grade: number | null) =>
    grade === null
      ? ""
      : new Intl.NumberFormat(LOCALE, {
          maximumFractionDigits: 5,
          useGrouping: false,
        }).format(grade);

  /** The grade is locked, or everything is; the key names the reason. */
  function locks(standings: ParticipantData["standings"]) {
    const team = draft?.team ?? members.length > 1;
    const affected = (team ? members : [participant.id]).flatMap(
      (userId) => standings[userId] ?? [],
    );
    const graded = affected.some((each) => each.grade !== null);
    if (assignment.markingWorkflow) return { grade: "workflow", all: "workflow" } as const;
    if (method === "advanced") {
      return graded
        ? ({ grade: "advancedGraded", all: "advancedGraded" } as const)
        : ({ grade: "advanced", all: null } as const);
    }
    if (method === "unknown" && graded && !grading.isVerified(assignment.id)) {
      return { grade: "unverified", all: "unverified" } as const;
    }
    if (assignment.grade.kind === "scale" && !data.scale.length) {
      return { grade: "noScale", all: null } as const;
    }
    return { grade: null, all: null } as const;
  }

  function invalid(): boolean {
    return Boolean(
      draft?.grade !== null &&
      draft !== undefined &&
      !parseGrade(draft.grade ?? "", assignment.grade, data.scale.length).ok,
    );
  }

  function stale(standing: Standing | undefined): boolean {
    const base = draft?.bases[participant.id];
    if (!base || !standing) return false;
    return (
      base.modified !== standing.modified || base.submissionModified !== standing.submissionModified
    );
  }

  function focus(node: HTMLElement): void {
    if (!grading.focusGrade) return;
    grading.focusGrade = false;
    node.focus();
    if (node instanceof HTMLInputElement) node.select();
  }
</script>

<article class="schmoodle-grader">
  <header class="schmoodle-grader-head">
    <h3>{participant.name}</h3>
    <a class="schmoodle-grader-moodle" href={page}>{t("openInMoodle")}</a>
  </header>
  {#if resource.error}
    <div class="schmoodle-banner" role="alert">
      <span>{resource.error}</span>
      <button type="button" onclick={() => void resource.refresh()}>{t("retry")}</button>
    </div>
  {/if}
  <Loadable source={resource}>
    {#snippet children(shown)}
      {@const submission = currentSubmission(assignment, shown.view)}
      {@const standing = shown.standings[participant.id]}
      {@const lock = locks(shown.standings)}
      <section aria-labelledby="{id}-submission">
        <span id="{id}-submission" class="schmoodle-sr">{t("grading.submission")}</span>
        {#if submission && submission.state !== "new"}
          <small>
            {t("grading.handedInAt", { date: dateTime(submission.modified) })}
            {#if assignment.dueDate && submission.modified > assignment.dueDate}
              <span class="schmoodle-badge is-late">{t("grading.late")}</span>
            {/if}
          </small>
          {#if submission.state === "draft"}
            <small>{t("grading.unsubmitted")}</small>
          {/if}
          {#if submission.text}
            <div class="schmoodle-grader-text">
              <Rich html={submission.text.value} {origin} />
            </div>
          {/if}
          {#if submission.files.length}
            <ul class="schmoodle-rows">
              {#each submission.files as file (file.path + file.name)}
                <li>
                  <button
                    type="button"
                    class="schmoodle-row"
                    title={t("grading.openFile", { name: file.name })}
                    onclick={() => void grading.openFile(data, participant, file)}
                  >
                    <span class="schmoodle-row-icon" {@attach icon("file-down")}></span>
                    <span class="schmoodle-row-text">{file.name}</span>
                    <span class="schmoodle-row-meta">{fileSize(file.size)}</span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        {:else}
          <p class="schmoodle-grader-none">{t("grading.nothingHandedIn")}</p>
        {/if}
      </section>

      {#if grading.ready}
        <form class="schmoodle-grader-form" onsubmit={(event) => event.preventDefault()}>
          {#if lock.grade}
            <p class="schmoodle-grader-note">{t(`grading.lock.${lock.grade}`)}</p>
          {/if}
          {#if assignment.grade.kind !== "none"}
            <div class="schmoodle-grader-field">
              <label for="{id}-grade">{t("grading.grade")}</label>
              <div class="schmoodle-grader-grade">
                {#if assignment.grade.kind === "scale"}
                  <select
                    id="{id}-grade"
                    class="dropdown"
                    disabled={lock.grade !== null}
                    value={draft?.grade ?? typed(standing?.grade ?? null)}
                    onchange={(event) => {
                      const value = event.currentTarget.value;
                      grading.edit(data, participant.id, shown.standings, {
                        grade: value === typed(standing?.grade ?? null) ? null : value,
                      });
                    }}
                    {@attach focus}
                  >
                    <option value="">{t("grading.noGrade")}</option>
                    {#each data.scale as step, at (at)}
                      <option value={String(at + 1)}>{step}</option>
                    {/each}
                  </select>
                {:else}
                  <input
                    id="{id}-grade"
                    type="text"
                    inputmode="decimal"
                    autocomplete="off"
                    disabled={lock.grade !== null}
                    aria-invalid={invalid()}
                    value={draft?.grade ?? typed(standing?.grade ?? null)}
                    oninput={(event) => {
                      const value = event.currentTarget.value;
                      grading.edit(data, participant.id, shown.standings, {
                        grade: value === typed(standing?.grade ?? null) ? null : value,
                      });
                    }}
                    {@attach focus}
                  />
                  <span>{t("grading.outOf", { max: typed(assignment.grade.max) })}</span>
                {/if}
                {#if draft && draft.grade !== null && standing && standing.grade !== null}
                  <small>{t("grading.current", { grade: words(standing.grade) })}</small>
                {/if}
              </div>
              {#if invalid()}
                <small class="schmoodle-grader-error" role="alert">
                  {assignment.grade.kind === "points"
                    ? t("grading.problem.points", { max: typed(assignment.grade.max) })
                    : t("grading.badGrade")}
                </small>
              {/if}
            </div>
          {/if}

          {#if data.comments}
            {@const files = standing?.comment.includes("@@PLUGINFILE@@") ?? false}
            {@const original = app.host.htmlToMarkdown(standing?.comment ?? "")}
            <div class="schmoodle-grader-field">
              <label for="{id}-comment">{t("grading.comment")}</label>
              <textarea
                id="{id}-comment"
                rows="6"
                disabled={lock.all !== null || files}
                aria-describedby="{id}-hint"
                value={draft?.comment ?? original}
                oninput={(event) => {
                  const value = event.currentTarget.value;
                  grading.edit(data, participant.id, shown.standings, {
                    comment: value === original ? null : value,
                  });
                }}></textarea>
              <small id="{id}-hint">
                {t(files ? "grading.commentFiles" : "grading.commentHint")}
              </small>
            </div>
          {/if}

          {#if members.length > 1}
            <label class="schmoodle-grader-team">
              <input
                type="checkbox"
                checked={draft?.team ?? true}
                disabled={!draft}
                onchange={(event) =>
                  grading.edit(data, participant.id, shown.standings, {
                    team: event.currentTarget.checked,
                  })}
              />
              <span>{t("grading.team", { names: members.map(nameOf).join(", ") })}</span>
            </label>
          {/if}

          {#if problem?.kind === "message"}
            <p class="schmoodle-grader-error" role="alert">{problem.text}</p>
          {:else if problem?.kind === "conflict" && draft}
            <div class="schmoodle-grader-conflict" role="alert">
              <strong>{t("grading.conflict.title")}</strong>
              <dl>
                <dt>{t("grading.conflict.mine")}</dt>
                <dd>
                  {draft.grade ?? t("grading.conflict.unchanged")}
                  <span>{draft.comment ?? ""}</span>
                </dd>
                {#each Object.entries(problem.standings) as [userId, theirs] (userId)}
                  {@const base = draft.bases[userId]}
                  <dt>{t("grading.conflict.theirs", { name: nameOf(Number(userId)) })}</dt>
                  <dd>
                    {words(theirs.grade) || t("grading.noGrade")}
                    <span>{app.host.htmlToMarkdown(theirs.comment)}</span>
                    {#if base && base.submissionModified !== theirs.submissionModified}
                      <em>{t("grading.conflict.resubmitted")}</em>
                    {/if}
                  </dd>
                {/each}
              </dl>
              <div class="schmoodle-grader-actions">
                <button type="button" onclick={() => grading.forget(key)}>
                  {t("grading.conflict.useTheirs")}
                </button>
                <button type="button" class="mod-cta" onclick={() => void grading.keepMine(key)}>
                  {t("grading.conflict.keepMine")}
                </button>
              </div>
            </div>
          {:else if stale(standing)}
            <p class="schmoodle-grader-note">{t("grading.stale")}</p>
          {/if}

          {#if draft}
            <div class="schmoodle-grader-actions">
              <small role="status">{t("grading.draftSaved")}</small>
              <button type="button" class="schmoodle-link" onclick={() => grading.forget(key)}>
                {t("grading.discard")}
              </button>
              <button
                type="button"
                class="mod-cta schmoodle-grader-publish"
                disabled={invalid() || grading.publishing !== null}
                onclick={() => void grading.publish([key])}
              >
                {t("grading.publish")}
              </button>
            </div>
          {/if}
          <small class="schmoodle-grader-keys">
            {t("grading.keys", { mod: Platform.isMacOS ? "⌘" : "Ctrl" })}
          </small>
        </form>
      {/if}
    {/snippet}
  </Loadable>
</article>
