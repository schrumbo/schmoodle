<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";
  import { icon } from "../lib/icon";

  const { name, label, ...rest }: HTMLButtonAttributes & { name: string; label: string } = $props();
</script>

<button type="button" {...rest} class="schmoodle-labeled">
  <span aria-hidden="true" {@attach icon(name)}></span>
  {label}
</button>
