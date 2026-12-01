<script lang="ts">
  import { usingEmulators } from "../firebase";
</script>

<!-- Says this build talks to the local emulators, whose data starts empty.
     The e2e guard looks for these exact words before driving the app. -->
{#if usingEmulators()}
  <div
    data-emulator-badge
    class="pointer-events-none fixed bottom-2 left-2 z-50 rounded-full bg-mine px-2.5 py-0.5 text-[0.6875rem] font-semibold text-on-mine opacity-70"
  >
    Emulated backend
  </div>
{/if}
