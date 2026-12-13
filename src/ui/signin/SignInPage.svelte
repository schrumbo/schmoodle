<script lang="ts">
  import { launchPage, loginPage } from "../../core/moodle/site";
  import { t } from "../../i18n";
  import type { App } from "../state/app.svelte";

  const { app }: { app: App } = $props();
  const signIn = $derived(app.signIn);
  const id = $props.id();

  let password = $state("");
  let key = $state("");
  type Method = "password" | "browser" | "paste";
  let chosen = $state<Method | null>(null);

  const preferred = $derived<Method>(
    signIn.found?.login === "key" ? (signIn.browser ? "browser" : "paste") : "password",
  );
  const method = $derived(chosen ?? preferred);
  const ready = $derived(
    method === "password"
      ? Boolean(signIn.username.trim() && password)
      : method === "paste"
        ? Boolean(key.trim())
        : true,
  );
  const school = $derived<Method>(signIn.browser ? "browser" : "paste");

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (!signIn.found) void signIn.find();
    else if (method === "password") void signIn.withPassword(password);
    else if (method === "paste") void signIn.withKey(key);
    else void signIn.inBrowser();
  }

  function back(): void {
    password = "";
    key = "";
    chosen = null;
    signIn.back();
  }

  function choose(next: Method | null): void {
    signIn.cancel();
    chosen = next;
    signIn.error = "";
  }

  function escape(event: KeyboardEvent): void {
    if (event.key !== "Escape" || (!signIn.busy && !signIn.found)) return;
    event.preventDefault();
    if (signIn.busy) signIn.cancel();
    else if (chosen && chosen !== preferred) choose(null);
    else back();
  }

  function focus(node: HTMLInputElement): void {
    node.focus();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form
  class="schmoodle-card"
  onsubmit={submit}
  onkeydown={escape}
  oninput={() => (signIn.error = "")}
>
  <h2>{t("heading")}</h2>

  {#if !signIn.found}
    <div class="schmoodle-field">
      <label for="{id}-address">{t("address")}</label>
      <input
        id="{id}-address"
        type="text"
        inputmode="url"
        autocapitalize="off"
        spellcheck="false"
        aria-describedby="{id}-address-help"
        bind:value={signIn.address}
        {@attach focus}
      />
      <small id="{id}-address-help">{t("addressHelp")}</small>
    </div>
  {:else}
    <p class="schmoodle-site">
      <strong>{signIn.found.siteName}</strong>
      <small>{signIn.found.site.address}</small>
      <button type="button" class="schmoodle-link" disabled={signIn.busy} onclick={back}>
        {t("changeAddress")}
      </button>
    </p>

    {#if method === "password"}
      <div class="schmoodle-field">
        <label for="{id}-username">{t("username")}</label>
        <input
          id="{id}-username"
          type="text"
          autocomplete="username"
          autocapitalize="off"
          spellcheck="false"
          bind:value={signIn.username}
          {@attach focus}
        />
      </div>
      <div class="schmoodle-field">
        <label for="{id}-password">{t("password")}</label>
        <input
          id="{id}-password"
          type="password"
          autocomplete="current-password"
          aria-describedby="{id}-password-help"
          bind:value={password}
        />
        <small id="{id}-password-help">{t("passwordNote")}</small>
      </div>
    {:else if method === "browser"}
      <p id="{id}-browser-help">{t("browserHelp")}</p>
    {:else}
      <ol class="schmoodle-steps" id="{id}-paste-help">
        <li>
          <a href={launchPage(signIn.found.site, signIn.passport, true)}>{t("openSignIn")}</a>
        </li>
        {#if signIn.found.login === "password"}
          <li>
            <a href={loginPage(signIn.found.site)}>{t("logInThere")}</a>
          </li>
        {/if}
        <li>{t("copyLink")}</li>
        <li>{t("pasteBelow")}</li>
      </ol>
      <div class="schmoodle-field">
        <label for="{id}-key">{t("linkOrKey")}</label>
        <input
          id="{id}-key"
          type="password"
          autocomplete="off"
          aria-describedby="{id}-paste-help"
          bind:value={key}
          {@attach focus}
        />
      </div>
    {/if}
  {/if}

  <p class="schmoodle-error" role="alert">{signIn.error}</p>

  <button
    type="submit"
    aria-busy={signIn.busy}
    class="mod-cta"
    disabled={signIn.busy || (signIn.found ? !ready : !signIn.address.trim())}
  >
    {#if !signIn.found}
      {t("continue")}
    {:else}
      {method === "browser" ? t("schoolSignIn") : t("signIn")}
    {/if}
  </button>

  <p class="schmoodle-status" role="status">
    {signIn.busy ? (method === "browser" && signIn.found ? t("waiting") : t("working")) : ""}
  </p>

  {#if signIn.busy}
    <button type="button" onclick={() => signIn.cancel()}>{t("cancel")}</button>
  {/if}

  {#if signIn.found}
    {#if method === "password"}
      <button type="button" class="schmoodle-link" onclick={() => choose(school)}>
        {t("useSchool")}
      </button>
    {:else}
      {#if method === "browser"}
        <button type="button" class="schmoodle-link" onclick={() => choose("paste")}>
          {t("useLink")}
        </button>
      {:else if signIn.browser}
        <button type="button" class="schmoodle-link" onclick={() => choose("browser")}>
          {t("useWindow")}
        </button>
      {/if}
      <button type="button" class="schmoodle-link" onclick={() => choose("password")}>
        {t("usePassword")}
      </button>
    {/if}
  {/if}
</form>
