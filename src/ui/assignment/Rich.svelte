<script lang="ts">
  import { rich, type Origin } from "../lib/rich";

  const { html, origin }: { html: string; origin: Origin } = $props();
</script>

<div class="schmoodle-rich" {@attach rich(html, origin)}></div>
