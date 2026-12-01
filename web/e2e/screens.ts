/**
 * Screenshots of every screen and state, in flow order, for design review.
 * Run with `bun run screens`; images and `index.json` land in `SHOTS_DIR`
 * (default `e2e/shots/`).
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join as joinPath } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { ageLatestMessage, textedCode } from "./emulators.ts";
import { freshNumber, openHome, signIn } from "./fixtures.ts";

/** Where the production build is previewed; see `screens.config.ts`. */
export const GATED_ORIGIN = "http://localhost:4520";

const shotsDir =
  process.env.SHOTS_DIR ?? joinPath(import.meta.dirname, "shots");

/** One captured screen, as `index.json` lists it. */
interface Shot {
  /** The PNG's file name. */
  file: string;
  /** A short name for the state shown. */
  step: string;
  /** One plain sentence on what the screen shows or does. */
  caption: string;
}

const shots: Shot[] = [];

async function shoot(
  page: Page,
  step: string,
  caption: string,
  scheme: "light" | "dark" = "light",
): Promise<void> {
  const file = `${String(shots.length + 1).padStart(2, "0")}-${step}.png`;
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await page.addStyleTag({
    content: "[data-emulator-badge] { display: none !important; }",
  });
  await page.waitForTimeout(400);
  // Grown to the page's height rather than `fullPage`. A chat is a fixed
  // column whose messages scroll inside it, so it grows by what they hide.
  const height = await page.evaluate(() => {
    const list = document.querySelector("[data-testid=conversation]");
    const hidden = list === null ? 0 : list.scrollHeight - list.clientHeight;
    return document.documentElement.scrollHeight + hidden;
  });
  await page.setViewportSize({ width: 390, height: Math.max(844, height) });
  await page.waitForTimeout(200);
  await page.screenshot({ path: joinPath(shotsDir, file) });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  shots.push({ file, step, caption });
}

async function person(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    colorScheme: "light",
  });
  return context.newPage();
}

function composer(page: Page) {
  return page.getByRole("textbox", { name: "Message" });
}

async function send(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("list", { name: "Messages" })).toContainText(
    text,
  );
}

/** Pick an item from the chat screen's options menu. */
async function fromMenu(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "Chat options" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

async function choose(page: Page, setting: string, option: string) {
  await page
    .getByRole("group", { name: setting })
    .getByText(option, { exact: true })
    .click();
}

async function makeLink(
  page: Page,
  title: string,
  settings: [string, string][] = [],
): Promise<string> {
  await page.goto("/new/");
  await page.getByLabel("Who's this for?").fill(title);
  for (const [setting, option] of settings) {
    await choose(page, setting, option);
  }
  await page.getByRole("button", { name: "Create invite" }).click();
  const shareLink = page.getByRole("textbox", { name: "Invite link" });
  await expect(shareLink).toHaveValue(/\/join\/#/);
  return shareLink.inputValue();
}

async function join(page: Page, url: string, title: string): Promise<void> {
  await page.goto(url);
  await page.getByLabel("Save this chat as").fill(title);
  await page.getByRole("button", { name: "Join chat" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
}

test("capture every screen", async ({ browser }) => {
  test.setTimeout(420_000);
  mkdirSync(shotsDir, { recursive: true });
  const alice = await person(browser);
  const bob = await person(browser);
  const carol = await person(browser);

  const aliceNumber = freshNumber();
  await openHome(alice);
  const typed = aliceNumber.slice(2);
  await alice
    .getByLabel("Phone number")
    .fill(`(${typed.slice(0, 3)}) ${typed.slice(3, 6)}-${typed.slice(6)}`);
  await shoot(
    alice,
    "signin-phone",
    "The welcome screen shows a sample back-and-forth and asks only for a phone number, after a country code box that starts at +1.",
  );
  await shoot(
    alice,
    "signin-phone-dark",
    "The welcome screen in the dark theme.",
    "dark",
  );
  await alice.getByRole("button", { name: "Text me a code" }).click();
  await expect.poll(() => textedCode(aliceNumber)).toBeTruthy();
  const aliceCode = (await textedCode(aliceNumber)) ?? "";
  await alice.getByLabel(/Code we texted/).fill(aliceCode.slice(0, 3));
  await shoot(
    alice,
    "signin-code",
    "After the text is sent, the screen asks for the six-digit code, which signs in once it's whole; Paste fills it from the clipboard.",
  );
  await alice.getByLabel(/Code we texted/).fill(aliceCode);
  await expect(alice.getByText("No chats yet.")).toBeVisible();
  await shoot(
    alice,
    "chats-empty",
    "A new account's chat list is empty and offers to make a link.",
  );

  await signIn(bob, freshNumber());
  await signIn(carol, freshNumber());

  await alice.goto("/new/");
  await alice.getByLabel("Your name").fill("Alex");
  await alice.getByLabel("Who's this for?").fill("Sam from work");
  await shoot(
    alice,
    "new-link",
    "Creating an invite: the name it shows as its sender (optional), a private name for the chat, and the three settings, starting at one week, five messages kept and no read timer.",
  );
  await alice.getByRole("button", { name: "Create invite" }).click();
  const shareLink = alice.getByRole("textbox", { name: "Invite link" });
  await expect(shareLink).toHaveValue(/\/join\/#/);
  const url = await shareLink.inputValue();
  await shoot(
    alice,
    "link-waiting",
    "The invite is created; the creator copies its link to send, or cancels it while nobody has opened it.",
  );

  await bob.goto(url);
  await bob.getByLabel("Save this chat as").fill("Alex from work");
  await shoot(
    bob,
    "join-open",
    "The person who opens the invite sees who sent it and the chat's settings, and saves it under their own private name (the sender's, to start) before joining.",
  );
  await bob.getByRole("button", { name: "Join chat" }).click();
  await expect(
    bob.getByRole("heading", { name: "Alex from work" }),
  ).toBeVisible();

  await carol.goto(url);
  await expect(carol.getByText("This invite is taken.")).toBeVisible();
  await shoot(
    carol,
    "join-taken",
    "A third person opening the same invite is told it's taken.",
  );

  await expect(composer(alice)).toBeEnabled();
  await shoot(
    alice,
    "chat-empty",
    "A fresh chat: nobody has written yet, and either person can go first.",
  );

  await send(alice, "I heard you bake. What's the best loaf you've made?");
  await bob
    .getByRole("list", { name: "Messages" })
    .getByText("best loaf")
    .waitFor();
  await send(
    bob,
    "A rye with caraway. It took three tries and one smoke alarm.",
  );
  await alice
    .getByRole("list", { name: "Messages" })
    .getByText("smoke alarm")
    .waitFor();
  await send(alice, "Worth it. What set off the alarm, the bread or you?");
  await shoot(
    alice,
    "chat-waiting",
    "Right after sending, the composer locks and the turn mark stands on their side until they reply.",
  );
  await bob
    .getByRole("list", { name: "Messages" })
    .getByText("Worth it.")
    .waitFor();
  await composer(bob).fill("Honestly, both.");
  await shoot(
    bob,
    "chat-your-turn",
    "On the other person's phone it's now their turn: the rosé bar stands on their side and the composer is open.",
  );
  await shoot(
    bob,
    "chat-your-turn-dark",
    "The same turn, in the dark theme.",
    "dark",
  );
  await composer(bob).fill("");

  await fromMenu(bob, "Change settings");
  await choose(bob, "Time to read", "1 minute");
  await bob.getByRole("button", { name: "Ask them" }).scrollIntoViewIfNeeded();
  await shoot(
    bob,
    "change-settings",
    "Either person can ask to change the settings; this picks a one-minute read timer.",
  );
  await bob.getByRole("button", { name: "Ask them" }).click();
  await expect(bob.getByText("You asked to change the settings")).toBeVisible();
  await shoot(
    bob,
    "proposal-from-you",
    "While your settings change waits for an answer, nobody can send and you can withdraw it.",
  );
  await expect(
    alice.getByText("They want to change the settings"),
  ).toBeVisible();
  await shoot(
    alice,
    "proposal-from-them",
    "The other person sees what would change and accepts or declines; sending is paused meanwhile.",
  );
  await shoot(
    alice,
    "proposal-from-them-dark",
    "A settings change to answer, in the dark theme.",
    "dark",
  );
  await alice.getByRole("button", { name: "Accept" }).click();
  await expect(bob.getByTestId("settings")).toContainText("1 minute to read");
  await expect(composer(bob)).toBeEnabled();
  await send(bob, "Honestly, both. Your turn: worst kitchen disaster?");
  await expect(
    alice.getByRole("list", { name: "Messages" }).locator("li", {
      hasText: "worst kitchen disaster",
    }),
  ).toContainText(/Gone in/);
  await alice.waitForTimeout(3000);
  await shoot(
    alice,
    "chat-countdown",
    "Once opened, a message under the new one-minute timer counts down and then disappears.",
  );

  const rileyUrl = await makeLink(alice, "Riley, art class", [
    ["Time to read", "10 seconds"],
  ]);
  await join(bob, rileyUrl, "Jamie, art walk");
  await send(bob, "Ten seconds to read this, so: board games on Saturday?");
  await alice.goto(rileyUrl);
  await expect(alice.getByRole("list", { name: "Messages" })).toContainText(
    "Nothing left to read",
    { timeout: 25_000 },
  );
  await shoot(
    alice,
    "chat-expired",
    "After its ten seconds to read, the message is gone; the chat says so and it's still your turn.",
  );

  const juneUrl = await makeLink(alice, "June, climbing gym");
  await join(bob, juneUrl, "Climbing person");
  await fromMenu(bob, "Change settings");
  await choose(bob, "Messages kept", "1");
  await bob.getByRole("button", { name: "Ask them" }).click();
  await expect(bob.getByText("You asked to change the settings")).toBeVisible();
  await makeLink(alice, "Jordan from the party");

  // Three chats where it's Alice's turn on a message she hasn't opened: one
  // with time left, one that never leaves history, and one she missed.
  const waitingOn: [string, string, string][] = [
    ["Casey, next door", "Forever", "Casey"],
    ["Taylor, book club", "1 hour", "Taylor"],
    ["Morgan from soccer", "1 hour", "Morgan"],
  ];
  const waitingUrls: string[] = [];
  for (const [title, history, bobTitle] of waitingOn) {
    const waitingUrl = await makeLink(alice, title, [
      ["Message history", history],
    ]);
    waitingUrls.push(waitingUrl);
    await alice.goto("/");
    await join(bob, waitingUrl, bobTitle);
    await send(bob, "Hi! Free for a walk this week?");
  }
  const morganUrl = waitingUrls[2] ?? "";
  await ageLatestMessage(morganUrl.split("#")[1] ?? "", 2);

  // One Alice has read, a day from leaving history, and two where she sent
  // last and it's their turn.
  const quinnUrl = await makeLink(alice, "Quinn from work", [
    ["Message history", "1 day"],
  ]);
  await alice.goto("/");
  await join(bob, quinnUrl, "Quinn");
  await send(bob, "Did you finish the book?");
  await alice.goto(`/chat/${quinnUrl.slice(quinnUrl.indexOf("#"))}`);
  await alice
    .getByRole("list", { name: "Messages" })
    .getByText("finish the book")
    .waitFor();
  for (const [title, bobTitle, text] of [
    ["Avery, choir", "Avery", "Same time next week?"],
    ["Drew from the party", "Drew", "That song is still stuck in my head."],
  ]) {
    const theirUrl = await makeLink(alice, title ?? "");
    await join(bob, theirUrl, bobTitle ?? "");
    await expect(composer(alice)).toBeEnabled();
    await send(alice, text ?? "");
  }

  await alice.goto("/");
  await expect(alice.getByRole("list", { name: "Chats" })).toContainText(
    "Jordan from the party",
  );
  // Sam's and Riley's opened messages are on short read timers; wait them
  // out so the list shows them as read with nothing left to disappear.
  await expect
    .poll(
      async () => {
        await alice.reload();
        const list = alice.getByRole("list", { name: "Chats" });
        await expect(list).toContainText("Jordan from the party");
        return (await list.innerText()).match(/gone in/g)?.length ?? 0;
      },
      { timeout: 90_000, intervals: [5_000] },
    )
    .toBe(2);
  await shoot(
    alice,
    "chats",
    "The chat list puts your turn first (a settings change to answer counts): unread before read, each soonest to disappear first, then newest. Then their turn, newest sent first, then invites not opened yet.",
  );
  await shoot(alice, "chats-dark", "The chat list in the dark theme.", "dark");

  await alice.getByRole("link", { name: /Morgan from soccer/ }).click();
  await expect(alice.getByTestId("missed")).toBeVisible();
  await shoot(
    alice,
    "chat-missed-yours",
    "A message that disappeared before you opened it leaves a note where it was, and it's still your turn.",
  );
  await bob.goto(`/chat/${morganUrl.slice(morganUrl.indexOf("#"))}`);
  await expect(bob.getByTestId("missed")).toBeVisible();
  await shoot(
    bob,
    "chat-missed-theirs",
    "The sender sees the same note: their message disappeared before the other person saw it.",
  );

  await alice.goto(url);
  await fromMenu(alice, "End chat");
  await shoot(
    alice,
    "chat-end-confirm",
    "Ending asks once, because it deletes every message for both people.",
  );
  await alice.getByRole("button", { name: "End chat" }).click();
  await expect(alice.getByText("Riley, art class")).toBeVisible();
  await bob.goto(url);
  await expect(bob.getByText("This invite no longer works.")).toBeVisible();
  await shoot(
    bob,
    "join-dead",
    "The invite of an ended chat no longer works, for either person.",
  );
  await bob.goto(`/chat/${url.slice(url.indexOf("#"))}`);
  await expect(bob.getByText("This chat has ended.")).toBeVisible();
  await shoot(
    bob,
    "chat-ended",
    "The other person sees the chat has ended and its messages are deleted.",
  );
  await shoot(
    bob,
    "chat-ended-dark",
    "An ended chat in the dark theme.",
    "dark",
  );

  // The rules refuse a message over 2000 characters; the field's own limit is
  // lifted to get one there.
  const taylorUrl = waitingUrls[1] ?? "";
  await alice.goto(`/chat/${taylorUrl.slice(taylorUrl.indexOf("#"))}`);
  await expect(composer(alice)).toBeEnabled();
  await composer(alice).evaluate((field) => field.removeAttribute("maxlength"));
  await composer(alice).fill(`Sure! ${"a".repeat(2000)}`);
  await alice.getByRole("button", { name: "Send" }).click();
  await expect(alice.getByTestId("toast")).toBeVisible();
  await composer(alice).fill("Sure, Thursday works.");
  await shoot(
    alice,
    "chat-error",
    "A refused send floats an error above the composer, which can be dismissed and goes by itself, without moving the chat.",
  );

  const toast = alice.getByTestId("toast");
  if (await toast.isVisible()) {
    await toast.getByRole("button", { name: "Dismiss" }).click();
  }
  await alice.getByRole("button", { name: "Chat options" }).click();
  await expect(alice.getByRole("menu")).toBeVisible();
  await shoot(
    alice,
    "chat-menu",
    "The ⋯ button beside the chat's name opens its options: rename, change settings, and end chat.",
  );
  await alice.keyboard.press("Escape");

  await alice.goto("/");
  await expect(alice.getByTestId("notify-banner")).toBeVisible();
  await shoot(
    alice,
    "chats-notify",
    "The chat list offers notifications for when it's your turn; the banner can be dismissed, leaving a switch at the foot of the list.",
  );
  await shoot(
    alice,
    "chats-notify-dark",
    "The notifications banner in the dark theme.",
    "dark",
  );

  const iphone = await (
    await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
    })
  ).newPage();
  await signIn(iphone, freshNumber());
  await expect(iphone.getByTestId("notify-banner")).toContainText(
    "Add volley to your Home Screen",
  );
  await iphone
    .getByTestId("notify-banner")
    .getByRole("button", { name: "How" })
    .click();
  await shoot(
    iphone,
    "chats-notify-ios",
    "On an iPhone in a Safari tab, where pushes can't arrive, the row asks to add volley to the Home Screen first; How opens the steps.",
  );

  // With the app's scripts held back, the first paint stays put: just the
  // splash.
  const firstPaint = await person(browser);
  await firstPaint.route(/\.js(\?|$)/, (route) => route.abort());
  await firstPaint.goto(`${GATED_ORIGIN}/`);
  await expect(firstPaint.locator("#splash")).toBeVisible();
  await firstPaint.evaluate(() => document.fonts.ready);
  await shoot(
    firstPaint,
    "splash",
    "The splash shown from the first paint until the first real screen is ready.",
  );
  await shoot(
    firstPaint,
    "splash-dark",
    "The same splash in dark mode.",
    "dark",
  );

  writeFileSync(
    joinPath(shotsDir, "index.json"),
    `${JSON.stringify(shots, null, 2)}\n`,
  );
});
