<script lang="ts">
  import type { ConfirmationResult } from "firebase/auth";
  import { confirmPhoneCode, PhoneVerifier, sendPhoneCode } from "../auth";
  import { authErrorMessage } from "../auth-errors";
  import { configured } from "../firebase";
  import { soften } from "../motion";
  import { formatPhone, PHONE_DIGITS, phoneNumber } from "../settings";
  import Button from "./button.svelte";

  // Phone is the only door: a number, then the texted code. Nothing else about
  // the person is asked or stored.
  let phone = $state("");
  const phoneDigits = $derived(phone.replace(/\D/g, "").length);
  let code = $state("");
  let pending = $state.raw<ConfirmationResult | null>(null);
  let busy = $state(false);
  let failure = $state("");
  let verifierHost: HTMLDivElement | undefined = $state();
  let verifier: PhoneVerifier | null = null;

  const live = configured();

  /**
   * Reformat the number field as it's typed, keeping the caret after the same
   * digit. A backspace that only took out a space or bracket takes the digit
   * before it instead, or the formatting would put it straight back.
   */
  function takePhone(event: Event & { currentTarget: HTMLInputElement }): void {
    const field = event.currentTarget;
    const caret = field.selectionStart ?? field.value.length;
    let digits = field.value.replace(/\D/g, "");
    let digitsBefore = field.value.slice(0, caret).replace(/\D/g, "").length;
    const removedOnlyFormatting =
      event instanceof InputEvent &&
      event.inputType === "deleteContentBackward" &&
      digits === phone.replace(/\D/g, "");
    if (removedOnlyFormatting && digitsBefore > 0) {
      digits = digits.slice(0, digitsBefore - 1) + digits.slice(digitsBefore);
      digitsBefore -= 1;
    }
    phone = formatPhone(digits);
    field.value = phone;
    let position = 0;
    for (let seen = 0; seen < digitsBefore; position += 1) {
      if (/\d/.test(phone[position])) seen += 1;
    }
    field.setSelectionRange(position, position);
  }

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
      pending = await sendPhoneCode(phoneNumber(phone), verifier);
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
          <span
            class="flex h-12 w-[4.5rem] shrink-0 items-center justify-center rounded-2xl border border-line bg-sunk text-[1.0625rem] text-muted"
            >+1</span
          >
          <input
            id="phone-number"
            class="h-12 min-w-0 flex-1 rounded-2xl border border-line bg-sunk px-4 text-[1.0625rem] text-ink placeholder:text-faint focus:border-rose focus:outline-none disabled:opacity-50"
            type="tel"
            inputmode="tel"
            autocomplete="tel-national"
            placeholder="(555) 123-4567"
            value={phone}
            oninput={takePhone}
            disabled={!live || busy}
            required
          >
        </div>
        {#if phoneDigits > PHONE_DIGITS}
          <p class="text-sm font-medium text-danger" role="alert">
            That's more than {PHONE_DIGITS} digits. Leave out the 1 at the
            start.
          </p>
        {:else if failure}
          <p class="text-sm font-medium text-danger" role="alert">{failure}</p>
        {:else}
          <span class="text-sm text-muted">
            US and Canadian numbers only. We text you a code. Your number is
            never shown to anyone you chat with.
          </span>
        {/if}
      </div>
      <Button
        type="submit"
        wide
        disabled={!live || busy || phoneDigits !== PHONE_DIGITS}
      >
        {busy ? "Sending code…" : "Text me a code"}
      </Button>
    </form>
  {:else}
    <form class="flex flex-col gap-4" onsubmit={verify} in:soften>
      <label class="flex flex-col gap-1.5">
        <span class="font-semibold"
          >Code we texted to +1 {formatPhone(phone)}</span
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
