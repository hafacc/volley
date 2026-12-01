/** Whether this browser has offered to install volley as an app. */
class Install {
  /** Whether an install offer is waiting to be used. */
  available = $state(false);
}

/** This device's install offer, for the chat list's footer. */
export const install = new Install();

let offer: BeforeInstallPromptEvent | null = null;

function installed(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches;
}

function keep(event: BeforeInstallPromptEvent): void {
  event.preventDefault();
  offer = event;
  install.available = !installed();
}

/**
 * Pick up Chrome's install offer, whether `app.html` caught it before the
 * app loaded or it comes later. Only Chromium browsers ever make one; it
 * never comes once volley is installed. Returns a function that stops
 * listening.
 */
export function startInstall(): () => void {
  if (window.volleyInstallPrompt) keep(window.volleyInstallPrompt);
  const onInstalled = (): void => {
    offer = null;
    window.volleyInstallPrompt = undefined;
    install.available = false;
  };
  window.addEventListener("beforeinstallprompt", keep);
  window.addEventListener("appinstalled", onInstalled);
  return () => {
    window.removeEventListener("beforeinstallprompt", keep);
    window.removeEventListener("appinstalled", onInstalled);
  };
}

/** Show the browser's install dialog; call from a tap. */
export async function promptInstall(): Promise<void> {
  const pending = offer;
  if (pending === null) return;
  // An offer works once, whatever the answer.
  offer = null;
  window.volleyInstallPrompt = undefined;
  install.available = false;
  await pending.prompt();
  await pending.userChoice;
}
