<script lang="ts">
  import { SETTING_GROUPS } from "../settings";
  import type { TimeSettings } from "../types";

  let {
    value = $bindable(),
    disabled = false,
  }: { value: TimeSettings; disabled?: boolean } = $props();

  const uid = $props.id();
</script>

<div class="flex flex-col gap-5">
  {#each SETTING_GROUPS as group (group.key)}
    <fieldset {disabled}>
      <legend class="font-semibold">{group.name}</legend>
      <p class="mb-2 text-sm text-muted">{group.hint}</p>
      <div
        class="grid gap-1.5 rounded-2xl bg-sunk p-1.5 {group.options.length %
          3 ===
        0
          ? "grid-cols-3"
          : "grid-cols-2"}"
      >
        {#each group.options as option (option.value)}
          <label
            class="flex h-10 cursor-pointer items-center justify-center rounded-xl text-sm font-medium text-muted transition-colors hover:text-ink has-[:checked]:bg-surface has-[:checked]:text-ink has-[:checked]:shadow-[0_1px_2px_rgba(42,23,48,0.18)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-rose"
          >
            <input
              class="sr-only"
              type="radio"
              name="{uid}-{group.key}"
              value={option.value}
              checked={value[group.key] === option.value}
              onchange={() => {
                value = { ...value, [group.key]: option.value };
              }}
            >
            {option.label}
          </label>
        {/each}
      </div>
    </fieldset>
  {/each}
</div>
