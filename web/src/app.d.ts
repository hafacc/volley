declare global {
  namespace App {}

  /** Chrome's offer to install the site as an app. */
  interface BeforeInstallPromptEvent extends Event {
    /** Show Chrome's install dialog; once per event. */
    prompt(): Promise<void>;
    /** What the person chose in that dialog. */
    readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
  }

  interface Window {
    /** The install offer `app.html` caught before the app loaded, if any. */
    volleyInstallPrompt?: BeforeInstallPromptEvent;
  }

  interface WindowEventMap {
    /** Chrome offers to install the site as an app. */
    beforeinstallprompt: BeforeInstallPromptEvent;
  }
}

export {};
