<script lang="ts">
  import Button from "#lib/components/button.svelte";
  import Field from "#lib/components/field.svelte";
  import NotConfigured from "#lib/components/not-configured.svelte";
  import SettingsPicker from "#lib/components/settings-picker.svelte";
  import Sheet from "#lib/components/sheet.svelte";
  import SignIn from "#lib/components/sign-in.svelte";
  import { configured, db } from "#lib/firebase.ts";
  import { chatPath } from "#lib/links.ts";
  import { unfold } from "#lib/motion.ts";
  import { session } from "#lib/session.svelte.ts";
  import { DEFAULT_SETTINGS } from "#lib/settings.ts";
  import type { TimeSettings } from "#lib/types.ts";
  import { createChat, newChatId } from "#lib/writes.ts";
  import { goto } from "$app/navigation";

  let title = $state("");
  let settings = $state<TimeSettings>({ ...DEFAULT_SETTINGS });
  let busy = $state(false);
  let failure = $state("");

  async function create(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const uid = session.user?.uid;
    if (!uid) return;
    busy = true;
    failure = "";
    try {
      const chatId = newChatId(db());
      await createChat(db(), uid, chatId, title.trim(), settings);
      await goto(chatPath(chatId));
    } catch (error) {
      console.error("create chat", error);
      failure =
        "The invite wasn't created. Check your connection and try again.";
      busy = false;
    }
  }
</script>

{#if !configured()}
  <NotConfigured />
{/if}
<div class="flex flex-col gap-1 pt-2">
  <h1 class="font-display text-[2rem] leading-none">Invite someone to chat</h1>
  <p class="text-muted">The first person to open it joins you.</p>
</div>
{#if session.ready && !session.user && configured()}
  <Sheet><SignIn /></Sheet>
{/if}
<Sheet>
  <form class="flex flex-col gap-6" onsubmit={create}>
    <Field
      label="Your name for this chat"
      placeholder="Sam from work"
      maxlength={80}
      bind:value={title}
      required
    />
    <SettingsPicker bind:value={settings} />
    <Button
      type="submit"
      wide
      disabled={!session.user || busy || title.trim() === ""}
    >
      Create invite
    </Button>
    {#if failure}
      <p class="text-sm font-medium text-danger" role="alert" transition:unfold>
        {failure}
      </p>
    {/if}
  </form>
</Sheet>
