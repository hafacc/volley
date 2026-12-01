<script lang="ts">
  import { SETTING_GROUPS, shortSetting } from "../settings";
  import type { TimeSettings } from "../types";

  let { settings }: { settings: TimeSettings } = $props();
</script>

<ul
  class="flex flex-wrap gap-1.5"
  aria-label="Chat settings"
  data-testid="settings"
>
  {#each SETTING_GROUPS as group (group.key)}
    <li
      class="rounded-full border border-line px-3 py-1 text-[0.8125rem] text-muted"
    >
      {shortSetting(group.key, settings[group.key])}
    </li>
  {/each}
</ul>
