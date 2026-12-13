<script lang="ts">
  import { untrack } from "svelte";
  import { countWords, typeAllowed, typeList } from "../../core/assignments/checks";
  import { fileKey, hasChanges, problemsOf, type DraftText } from "../../core/assignments/plan";
  import {
    currentSubmission,
    type Assignment,
    type SubmissionStatus,
  } from "../../core/moodle/assignments";
  import { t, tn } from "../../i18n";
  import IconButton from "../components/IconButton.svelte";
  import { fileSize } from "../lib/format";
  import { icon } from "../lib/icon";
  import type { App } from "../state/app.svelte";
  import { describeProblem } from "./problems";
  import type { Origin } from "../lib/rich";
  import Rich from "./Rich.svelte";
  import type { Editor } from "./state.svelte";
  import Statement from "./Statement.svelte";

  const {
    app,
    assignment,
    status,
    editor,
    editable,
    origin,
    close,
  }: {
    app: App;
    assignment: Assignment;
    status: SubmissionStatus;
    editor: Editor;
    editable: boolean;
    origin: Origin;
    close: () => void;
  } = $props();

  let accepted = $state(false);
  let previewOpen = $state(false);
  let preview = $state("");

  const current = $derived(currentSubmission(assignment, status));
  const plan = $derived(editor.plan(assignment, status));
  const problems = $derived(problemsOf(assignment, plan));
  const shown = $derived(problems.filter((problem) => problem.kind !== "unchanged"));
  const stored = $derived(current?.text?.value ?? "");
  const text = $derived(editor.draft.text);
  const writing = $derived(text.mode === "write" || (text.mode === "keep" && !stored));
  const markdown = $derived(text.mode === "write" ? text.markdown : "");
  const needsStatement = $derived(assignment.requiresStatement && !assignment.submissionDrafts);
  const note = $derived.by(() => {
    const found = app.host.activeNote();
    const rules = assignment.files;
    if (!found || !rules || editor.draft.added.some((file) => file.path === found.path))
      return null;
    return typeAllowed(found.name, rules.types) ? found : null;
  });
  const limits = $derived.by(() => {
    const rules = assignment.files;
    if (!rules) return "";
    return [
      rules.maxFiles > 0 ? tn("assignment.limitCount", rules.maxFiles) : "",
      rules.maxBytes > 0 ? t("assignment.limitSize", { size: fileSize(rules.maxBytes) }) : "",
      rules.types.length ? t("assignment.limitTypes", { types: typeList(rules.types) }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  });
  const progress = $derived.by(() => {
    const step = editor.step;
    if (!step) return "";
    switch (step.kind) {
      case "check":
        return t("assignment.stepCheck");
      case "download":
        return t("assignment.stepDownload", {
          name: step.name,
          index: step.index,
          total: step.total,
        });
      case "upload":
        return tn("assignment.stepUpload", step.total);
      case "save":
        return t("assignment.stepSave");
      case "verify":
        return t("assignment.stepVerify");
    }
  });
  const hasEmbeds = $derived(/!\[\[|!\[[^\]]*\]\((?!https?:)/.test(markdown));

  const chosen = $derived(editor.draft.added.map((file) => file.path).join("\n"));

  $effect(() => {
    if (!editor.loaded || !chosen) return;
    untrack(() => editor.measure()).catch((error: unknown) => app.report(error));
  });

  $effect(() => {
    if (!previewOpen || text.mode !== "write") return;
    const wanted = text;
    void app.host.markdownToHtml(wanted.markdown, wanted.source).then((html) => {
      if (editor.draft.text === wanted) preview = html;
    });
  });

  function setText(next: DraftText): void {
    editor.change({ ...editor.draft, text: next });
  }

  function type(value: string): void {
    const source = text.mode === "write" ? text.source : "";
    setText(value || stored ? { mode: "write", markdown: value, source } : { mode: "keep" });
  }

  async function addFile(): Promise<void> {
    const types = assignment.files?.types ?? [];
    const taken = new Set(editor.draft.added.map((file) => file.path));
    const file = await app.host.pickFile((path) => !taken.has(path) && typeAllowed(path, types));
    if (file) editor.add(assignment, status, file.path, file.size);
  }

  async function insertNote(): Promise<void> {
    const file = await app.host.pickFile((path) => path.endsWith(".md"));
    if (!file) return;
    const content = new TextDecoder()
      .decode(await app.host.vault.read(file.path))
      .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
      .trim();
    const before = editor.draft.text.mode === "write" ? editor.draft.text.markdown.trimEnd() : "";
    setText({
      mode: "write",
      markdown: before ? `${before}\n\n${content}` : content,
      source: file.path,
    });
  }

  function toggleRemoved(key: string, takeOut: boolean): void {
    const removed = editor.draft.removed.filter((other) => other !== key);
    editor.change({ ...editor.draft, removed: takeOut ? [...removed, key] : removed });
  }

  function drop(path: string): void {
    const added = editor.draft.added.filter((file) => file.path !== path);
    const restore = assignment.files?.maxFiles === 1 && !added.length;
    editor.change({
      ...editor.draft,
      added,
      removed: restore ? [] : editor.draft.removed,
    });
  }

  async function discard(): Promise<void> {
    const yes = await app.host.confirm({
      title: t("assignment.askDiscard"),
      lines: [t("assignment.askDiscardLine")],
      confirm: t("assignment.discard"),
      destructive: true,
    });
    if (!yes) return;
    editor.discard();
    close();
  }

  function keys(event: KeyboardEvent): void {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    if (!editor.busy) close();
  }

  function focus(node: HTMLElement): void {
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "nearest" });
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="schmoodle-sheet" aria-labelledby="schmoodle-sheet-title" onkeydown={keys}>
  <h3 id="schmoodle-sheet-title" tabindex="-1" {@attach focus}>{t("assignment.sheet")}</h3>

  {#if assignment.files}
    <div class="schmoodle-sheet-part">
      <div class="schmoodle-sheet-label">
        <strong>{t("assignment.files")}</strong>
        <small>{limits}</small>
      </div>
      <ul class="schmoodle-files">
        {#each plan.kept as file (fileKey(file))}
          <li>
            <span class="schmoodle-row-icon" {@attach icon("file")}></span>
            <span class="schmoodle-row-text">{file.name}</span>
            <span class="schmoodle-row-meta">{fileSize(file.size)}</span>
            <span class="schmoodle-badge">{t("assignment.badgeKept")}</span>
            <IconButton
              name="x"
              label={t("assignment.takeOut", { name: file.name })}
              disabled={editor.busy}
              onclick={() => toggleRemoved(fileKey(file), true)}
            />
          </li>
        {/each}
        {#each plan.added as file (file.path)}
          <li>
            <span class="schmoodle-row-icon" {@attach icon("file-plus")}></span>
            <span class="schmoodle-row-text">
              {file.moodleName || file.name}
              {#if file.path !== file.moodleName}<small>{file.path}</small>{/if}
            </span>
            {#if file.size !== null}
              <span class="schmoodle-row-meta">{fileSize(file.size)}</span>
              <span class="schmoodle-badge is-done">
                {t(file.replaces ? "assignment.badgeReplaces" : "assignment.badgeNew")}
              </span>
            {:else}
              <span class="schmoodle-badge is-late">{t("assignment.badgeMissing")}</span>
            {/if}
            <IconButton
              name="x"
              label={t("assignment.takeOut", { name: file.name })}
              disabled={editor.busy}
              onclick={() => drop(file.path)}
            />
          </li>
        {/each}
        {#each plan.removed.filter((old) => !plan.added.some((file) => file.moodleName === old.name)) as file (fileKey(file))}
          <li class="is-removed">
            <span class="schmoodle-row-icon" {@attach icon("file-x")}></span>
            <span class="schmoodle-row-text"><s>{file.name}</s></span>
            <span class="schmoodle-badge is-late">{t("assignment.badgeRemoved")}</span>
            <IconButton
              name="undo-2"
              label={t("assignment.putBack", { name: file.name })}
              disabled={editor.busy}
              onclick={() => toggleRemoved(fileKey(file), false)}
            />
          </li>
        {/each}
        {#if !plan.kept.length && !plan.added.length}
          <li class="schmoodle-files-none">{t("assignment.noFiles")}</li>
        {/if}
      </ul>
      <div class="schmoodle-toolbar">
        {#if note}
          <button
            type="button"
            disabled={editor.busy}
            onclick={() => note && editor.add(assignment, status, note.path, note.size)}
          >
            {t("assignment.addNote", { name: note.name })}
          </button>
        {/if}
        <button type="button" data-action="add-file" disabled={editor.busy} onclick={addFile}>
          {t("assignment.addFile")}
        </button>
      </div>
    </div>
  {/if}

  {#if assignment.onlineText}
    <div class="schmoodle-sheet-part">
      <div class="schmoodle-sheet-label">
        <strong>{t("assignment.text")}</strong>
        <small>
          {#if assignment.onlineText.wordLimit}
            {t("assignment.wordsOf", {
              count: plan.words,
              limit: assignment.onlineText.wordLimit,
            })}
          {:else}
            {tn("assignment.words", writing ? countWords(markdown) : plan.words)}
          {/if}
        </small>
      </div>
      {#if writing}
        <textarea
          rows="8"
          aria-label={t("assignment.textLabel")}
          placeholder={t("assignment.textPlaceholder")}
          value={markdown}
          readonly={editor.busy || !editor.loaded}
          oninput={(event) => type(event.currentTarget.value)}></textarea>
        {#if stored && text.mode === "write"}
          <small class="schmoodle-warning">{t("assignment.askTextReplaces")}</small>
        {/if}
        {#if current?.textFiles.length}
          <small class="schmoodle-warning">{t("assignment.textPictures")}</small>
        {/if}
        {#if hasEmbeds}<small class="schmoodle-warning">{t("assignment.textEmbeds")}</small>{/if}
        <div class="schmoodle-toolbar">
          <button type="button" data-action="from-note" disabled={editor.busy} onclick={insertNote}>
            {t("assignment.fromNote")}
          </button>
          {#if stored}
            <button type="button" disabled={editor.busy} onclick={() => setText({ mode: "keep" })}>
              {t("assignment.textRestore")}
            </button>
          {/if}
        </div>
        {#if markdown}
          <details bind:open={previewOpen}>
            <summary>{t("assignment.preview")}</summary>
            <Rich html={preview} {origin} />
          </details>
        {/if}
      {:else if text.mode === "remove"}
        <p class="schmoodle-muted">{t("assignment.textRemoved")}</p>
        <div class="schmoodle-toolbar">
          <button type="button" disabled={editor.busy} onclick={() => setText({ mode: "keep" })}>
            {t("assignment.textRestore")}
          </button>
        </div>
      {:else}
        <div class="schmoodle-quote"><Rich html={stored} {origin} /></div>
        <small>{t("assignment.textKept")}</small>
        <div class="schmoodle-toolbar">
          <button
            type="button"
            disabled={editor.busy}
            onclick={() =>
              setText({ mode: "write", markdown: app.host.htmlToMarkdown(stored), source: "" })}
          >
            {t("assignment.textEdit")}
          </button>
          <button type="button" disabled={editor.busy} onclick={() => setText({ mode: "remove" })}>
            {t("assignment.textRemove")}
          </button>
        </div>
      {/if}
    </div>
  {/if}

  {#if needsStatement}
    <Statement html={assignment.statement} {origin} bind:accepted />
  {/if}

  {#if shown.length}
    <ul class="schmoodle-problems" role="alert">
      {#each shown as problem, index (index)}
        <li>{describeProblem(assignment, problem)}</li>
      {/each}
    </ul>
  {/if}
  {#if editor.message?.kind === "failed"}
    <p class="schmoodle-problems" role="alert">{editor.message.text}</p>
  {/if}
  {#if needsStatement && !accepted && !problems.length}
    <small>{t("assignment.acceptFirst")}</small>
  {/if}

  <div class="schmoodle-toolbar">
    <button
      type="button"
      class="mod-cta"
      data-action="upload"
      aria-busy={editor.busy}
      disabled={editor.busy ||
        !editor.loaded ||
        !editable ||
        problems.length > 0 ||
        (needsStatement && !accepted)}
      onclick={() => editor.upload(assignment, status)}
    >
      {t(assignment.submissionDrafts ? "assignment.saveDraft" : "assignment.upload")}
    </button>
    <button type="button" disabled={editor.busy} onclick={close}>{t("assignment.close")}</button>
    {#if hasChanges(editor.draft)}
      <button type="button" disabled={editor.busy} onclick={discard}>
        {t("assignment.discard")}
      </button>
    {/if}
  </div>
  <p class="schmoodle-muted" role="status">{progress}</p>
  {#if hasChanges(editor.draft)}<small>{t("assignment.kept")}</small>{/if}
</section>
