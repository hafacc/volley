<script lang="ts">
  import type { ConfirmationResult } from "firebase/auth";
  import { confirmPhoneCode, PhoneVerifier, sendPhoneCode } from "../auth";
  import { authErrorMessage } from "../auth-errors";
  import { configured } from "../firebase";
  import { phoneNumber } from "../settings";
  import Button from "./button.svelte";

  // Phone is the only door: a number, then the texted code. Nothing else about
  // the person is asked or stored.
  let countryCode = $state("+1");
  let phone = $state("");
  let code = $state("");
  let pending = $state.raw<ConfirmationResult | null>(null);
  let busy = $state(false);
  let failure = $state("");
  let verifierHost: HTMLDivElement | undefined = $state();
  let verifier: PhoneVerifier | null = null;

  const live = configured();

  // One verifier per form, cleared when the form goes away so a later visit
  // renders its own.
  $effect(() => {
    if (!verifierHost || !live) return;
    const made = new PhoneVerifier(verifierHost);
    verifier = made;
    return () => {
      made.clear();
      verifier = null;
    };
  });

  async function sendCode(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!verifier) return;
    busy = true;
    failure = "";
    try {
      pending = await sendPhoneCode(phoneNumber(countryCode, phone), verifier);
    } catch (error) {
      console.warn("send code", error);
      failure = authErrorMessage(error);
    } finally {
      busy = false;
    }
  }

  const CODE_LENGTH = 6;
  // Clipboard reads need a secure context and a browser that offers them.
  const canPaste =
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.readText === "function";

  /** Keep only digits, at most a code's worth, and sign in once it's whole. */
  function takeCode(raw: string): void {
    code = raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
    if (code.length === CODE_LENGTH) void confirmCode();
  }

  async function pasteCode(): Promise<void> {
    try {
      takeCode(await navigator.clipboard.readText());
    } catch {
      // Refused or empty: the field is still there to type into.
    }
  }

  async function verify(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    await confirmCode();
  }

  async function confirmCode(): Promise<void> {
    // `busy` also stops the auto-submit and a tap on Sign in both going.
    if (!pending || busy) return;
    busy = true;
    failure = "";
    try {
      await confirmPhoneCode(pending, code);
    } catch (error) {
      console.warn("verify code", error);
      failure = authErrorMessage(error);
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex flex-col gap-4">
  {#if pending === null}
    <form class="flex flex-col gap-4" onsubmit={sendCode}>
      <div class="flex flex-col gap-1.5">
        <label class="font-semibold" for="phone-number">Phone number</label>
        <div class="flex gap-2">
          <input
            class="h-12 w-[4.5rem] shrink-0 rounded-2xl border border-line bg-sunk px-3 text-center text-[1.0625rem] text-ink focus:border-rose focus:outline-none disabled:opacity-50"
            aria-label="Country code"
            type="tel"
            autocomplete="tel-country-code"
            maxlength="5"
            bind:value={countryCode}
            disabled={!live || busy}
            required
          >
          <input
            id="phone-number"
            class="h-12 min-w-0 flex-1 rounded-2xl border border-line bg-sunk px-4 text-[1.0625rem] text-ink placeholder:text-faint focus:border-rose focus:outline-none disabled:opacity-50"
            type="tel"
            autocomplete="tel-national"
            placeholder="(555) 123-4567"
            bind:value={phone}
            disabled={!live || busy}
            required
          >
        </div>
        {#if failure}
          <p class="text-sm font-medium text-danger" role="alert">{failure}</p>
        {:else}
          <span class="text-sm text-muted">
            We text you a code. Your number is never shown to anyone you chat
            with.
          </span>
        {/if}
      </div>
      <Button
        type="submit"
        wide
        disabled={!live ||
          busy ||
          phone.replace(/\D/g, "") === "" ||
          countryCode.replace(/\D/g, "") === ""}
      >
        {busy ? "Sending code…" : "Text me a code"}
      </Button>
    </form>
  {:else}
    <form class="flex flex-col gap-4" onsubmit={verify}>
      <label class="flex flex-col gap-1.5">
        <span class="font-semibold"
          >Code we texted to {phoneNumber(countryCode, phone)}</span
        >
        <div class="flex gap-2">
          <input
            class="h-14 min-w-0 flex-1 rounded-2xl border border-line bg-sunk px-4 text-center font-display text-[1.75rem] tracking-[0.4em] text-ink focus:border-rose focus:outline-none"
            inputmode="numeric"
            autocomplete="one-time-code"
            value={code}
            oninput={(event) => {
              takeCode(event.currentTarget.value);
              event.currentTarget.value = code;
            }}
            disabled={busy}
            required
          >
          {#if canPaste}
            <Button
              variant="quiet"
              class="h-14 shrink-0 px-4"
              disabled={busy}
              onclick={pasteCode}
            >
              Paste
            </Button>
          {/if}
        </div>
        {#if failure}
          <p class="text-sm font-medium text-danger" role="alert">{failure}</p>
        {/if}
      </label>
      <Button type="submit" wide disabled={busy || code.length < CODE_LENGTH}>
        {busy ? "Signing in…" : "Sign in"}
      </Button>
      <Button
        variant="quiet"
        wide
        onclick={() => {
          pending = null;
          code = "";
          failure = "";
        }}
      >
        Use a different number
      </Button>
    </form>
  {/if}
  <div bind:this={verifierHost}></div>
</div>
