<script lang="ts">
  import { optionLabel, SETTING_GROUPS, shortSetting } from "../settings";
  import type { TimeSettings } from "../types";

  // The chat's settings as a row of pills. With `onselect` each one is a
  // button that opens the picker on that setting; a setting a pending request
  // would change is outlined in rosé.
  let {
    settings,
    requested = null,
    onselect,
  }: {
    settings: TimeSettings;
    requested?: TimeSettings | null;
    onselect?: (key: keyof TimeSettings) => void;
  } = $props();
</script>

<ul
  class="flex flex-wrap gap-1.5"
  aria-label="Chat settings"
  data-testid="settings"
>
  {#each SETTING_GROUPS as group (group.key)}
    {const changing = $derived(
      requested !== null && requested[group.key] !== settings[group.key],
    )}
    {const pill = $derived(
      `rounded-full border px-3 py-1 text-[0.8125rem] ${
        changing ? "border-rose text-ink" : "border-line text-muted"
      }`,
    )}
    <li class="flex">
      {#if onselect}
        <button
          type="button"
          class="{pill} transition-colors hover:border-rose hover:text-ink focus-visible:outline-2 focus-visible:outline-rose"
          aria-label="{group.name}: {optionLabel(
            group.key,
            settings[group.key],
          )}{changing && requested
            ? `, asked to change to ${optionLabel(group.key, requested[group.key])}`
            : ""}"
          onclick={() => onselect(group.key)}
        >
          {shortSetting(group.key, settings[group.key])}
        </button>
      {:else}
        <span class={pill}>{shortSetting(group.key, settings[group.key])}</span>
      {/if}
    </li>
  {/each}
</ul>
