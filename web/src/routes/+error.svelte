<script lang="ts">
  import { BASE_PATH } from "#lib/base.ts";
  import DeadEnd from "#lib/components/dead-end.svelte";
  import { page } from "$app/state";

  const missing = $derived(page.status === 404);
</script>

<DeadEnd
  heading={missing
    ? "There's nothing at this address."
    : "This page didn't load."}
>
  <a class="font-semibold text-rose" href="{BASE_PATH}/">Go to your chats</a>
</DeadEnd>
