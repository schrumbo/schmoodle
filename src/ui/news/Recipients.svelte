<script lang="ts">
  import type { Participant } from "../../core/moodle/news";
  import type { Audience, Draft } from "../../core/news/draft";
  import { SvelteSet } from "svelte/reactivity";
  import { t, tn } from "../../i18n";
  import { listNav } from "../lib/list-nav";
  import type { Resource } from "../state/resource.svelte";
  import { recipientsOf } from "./state.svelte";

  const {
    draft,
    people,
    edit,
  }: {
    draft: Draft;
    people: Resource<Participant[]>;
    edit: (change: Partial<Draft>) => void;
  } = $props();

  const id = $props.id();
  const SHOWN = 100;
  const AUDIENCES: readonly Audience[] = ["all", "students", "pick"];

  let query = $state("");
  const everyone = $derived(people.value ?? []);
  const sorted = $derived([...everyone].sort((a, b) => a.name.localeCompare(b.name)));
  const matching = $derived(
    sorted.filter((each) =>
      each.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    ),
  );
  const chosen = $derived(recipientsOf(draft, everyone).length);
  const picked = $derived(new SvelteSet(draft.picked));

  const count = (audience: Audience) =>
    audience === "all"
      ? everyone.length
      : audience === "students"
        ? everyone.filter((each) => each.student).length
        : everyone.filter((each) => picked.has(each.id)).length;

  function toggle(person: number, on: boolean): void {
    const next = new SvelteSet(picked);
    if (on) next.add(person);
    else next.delete(person);
    edit({ picked: [...next] });
  }
</script>

<div class="schmoodle-compose-field">
  <span id="{id}-to">{t("news.to")}</span>
  {#if people.value === null}
    {#if people.error}
      <p class="schmoodle-compose-warning" role="alert">
        {t("news.peopleFailed")}
        {people.error}
        <button type="button" class="schmoodle-link" onclick={() => void people.refresh()}>
          {t("retry")}
        </button>
      </p>
    {:else}
      <small role="status">{t("loading")}</small>
    {/if}
  {:else}
    <div class="schmoodle-segments" role="radiogroup" aria-labelledby="{id}-to">
      {#each AUDIENCES as audience (audience)}
        <label>
          <input
            type="radio"
            name="{id}-audience"
            value={audience}
            checked={draft.audience === audience}
            onchange={() => edit({ audience })}
          />
          <span>{t(`news.to.${audience}`)} <small>{count(audience)}</small></span>
        </label>
      {/each}
    </div>
    <small role="status">{tn("news.people", chosen)}</small>

    {#if draft.audience === "pick"}
      <div class="schmoodle-compose-pick">
        <input
          type="search"
          placeholder={t("news.search")}
          aria-label={t("news.search")}
          bind:value={query}
          onkeydown={(event) => {
            if (event.key !== "Escape" || !query) return;
            event.preventDefault();
            query = "";
          }}
        />
        <div class="schmoodle-compose-under">
          <button
            type="button"
            class="schmoodle-link"
            onclick={() =>
              edit({ picked: [...new SvelteSet([...picked, ...matching.map((p) => p.id)])] })}
          >
            {t("news.selectAll")}
          </button>
          <button type="button" class="schmoodle-link" onclick={() => edit({ picked: [] })}>
            {t("news.selectNone")}
          </button>
        </div>
        {#if matching.length}
          <ul class="schmoodle-rows schmoodle-compose-people" {@attach listNav}>
            {#each matching.slice(0, SHOWN) as person (person.id)}
              <li>
                <label class="schmoodle-row">
                  <input
                    type="checkbox"
                    data-row
                    value={person.id}
                    checked={picked.has(person.id)}
                    onchange={(event) => toggle(person.id, event.currentTarget.checked)}
                  />
                  <span class="schmoodle-row-text">{person.name}</span>
                </label>
              </li>
            {/each}
          </ul>
          {#if matching.length > SHOWN}
            <small>{SHOWN} / {matching.length}</small>
          {/if}
        {:else}
          <small>{t("news.noMatch")}</small>
        {/if}
      </div>
    {/if}
  {/if}
</div>
