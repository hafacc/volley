// What search engines and link previews read. Their URLs must be absolute,
// so they name the live site rather than BASE_PATH.

/** The live site's origin, with no trailing slash. */
export const SITE_URL = "https://volley.hafa.cc";
/** The site's name. */
export const SITE_NAME = "volley";
/** The title of every page. */
export const SITE_TITLE = "volley: take turns, one message each";
/** The one-sentence description used by search results and previews. */
export const SITE_DESCRIPTION =
  "A turn-based chat for two people: one message each, back and forth. Sign in with a phone number and invite one person with a link.";
/** The title of an invite link's page and preview. */
export const INVITE_TITLE = "You're invited to chat on volley";
/** The description of an invite link's page and preview. */
export const INVITE_DESCRIPTION =
  "Take turns, one message each, just the two of you. Tap to join the chat.";
/** The words the share sheet sends along with an invite link. */
export const INVITE_SHARE = {
  title: "Chat with me on volley",
  text: "Let's take turns on volley: one message each.",
} as const;

/** The share sheet's words for an invite, naming its sender when they gave a name. */
export function inviteShare(inviterName: string): {
  title: string;
  text: string;
} {
  const name = inviterName.trim();
  if (name === "") {
    return INVITE_SHARE;
  } else {
    return {
      title: `${name} invited you to volley`,
      text: `${name} invited you to chat on volley: one message each, back and forth.`,
    };
  }
}
/** The link-preview image, 1200 by 630. */
export const OG_IMAGE = {
  url: `${SITE_URL}/og.png`,
  width: 1200,
  height: 630,
  alt: "volley: take turns, one message each",
} as const;

/** Routes that only make sense inside the app, kept out of search results. */
export const PRIVATE_ROUTES: ReadonlySet<string> = new Set([
  "/chat",
  "/join",
  "/new",
]);

const REPO_URL = "https://github.com/hafacc/volley";

/** The schema.org description of the app. */
export const SITE_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: SITE_NAME,
  url: `${SITE_URL}/`,
  description: SITE_DESCRIPTION,
  applicationCategory: "CommunicationApplication",
  operatingSystem: "Any",
  browserRequirements: "Requires JavaScript",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  sameAs: [REPO_URL],
  license: `${REPO_URL}/blob/main/LICENSE`,
} as const;
