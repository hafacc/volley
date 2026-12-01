import { expect, type Page, test } from "@playwright/test";
import {
  ageLatestMessage,
  deleteDocument,
  documentCount,
  readFields,
  textedCode,
} from "../emulators.ts";
import { freshNumber, openHome, signIn } from "../fixtures.ts";

function composer(page: Page) {
  return page.getByRole("textbox", { name: "Message" });
}

function messages(page: Page) {
  return page.getByRole("list", { name: "Messages" });
}

async function send(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(messages(page)).toContainText(text);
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

/** Create an invite from the chat list and return its URL. */
async function makeLink(
  page: Page,
  title: string,
  settings: [string, string][] = [],
): Promise<string> {
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await page.getByLabel("Who's this for?").fill(title);
  for (const [setting, option] of settings) {
    await choose(page, setting, option);
  }
  await page.getByRole("button", { name: "Create invite" }).click();
  const shareLink = page.getByRole("textbox", { name: "Invite link" });
  await expect(shareLink).toHaveValue(/\/join\/#[A-Za-z0-9]{20,}$/);
  return shareLink.inputValue();
}

async function join(page: Page, url: string, title: string): Promise<void> {
  await page.goto(url);
  await page.getByLabel("Save this chat as").fill(title);
  await page.getByRole("button", { name: "Join chat" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
}

test("two people volley from a link to the end of the chat", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  const carol = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  await signIn(carol, freshNumber());

  const url = await makeLink(alice, "Bob from work", [
    ["Message history", "1 hour"],
  ]);
  const chatId = url.split("#")[1];

  // Join it, after seeing the settings.
  await bob.goto(url);
  const offered = bob.getByRole("definition");
  await expect(offered).toHaveText(["1 hour", "5", "No limit"]);
  await join(bob, url, "Alice from work");
  await expect(
    alice.getByRole("heading", { name: "Bob from work" }),
  ).toBeVisible();
  await expect(composer(alice)).toBeEnabled();

  // A third person is shut out.
  await carol.goto(url);
  await expect(carol.getByText("This invite is taken.")).toBeVisible();

  // Alternate, with the second message in a row refused.
  await send(alice, "Hi! Pancakes or waffles?");
  await expect(composer(alice)).toBeDisabled();
  await expect(alice.getByTestId("turn")).toHaveText("Sent. Their turn.");
  await expect(messages(bob)).toContainText("Pancakes or waffles?");
  await expect(composer(bob)).toBeEnabled();
  await send(bob, "Waffles, obviously.");
  await expect(composer(bob)).toBeDisabled();
  await expect(messages(alice)).toContainText("Waffles, obviously.");
  await expect(composer(alice)).toBeEnabled();

  // A proposal pauses sending for both, even the one whose turn it is.
  await fromMenu(bob, "Change settings");
  await choose(bob, "Time to read", "1 minute");
  await bob.getByRole("button", { name: "Ask them" }).click();
  await expect(
    alice.getByRole("heading", { name: "They want to change the settings" }),
  ).toBeVisible();
  await expect(composer(alice)).toBeDisabled();
  await expect(alice.getByTestId("turn")).toHaveText(
    "Paused for a settings change",
  );
  await expect(composer(bob)).toBeDisabled();

  // Accepting applies it and frees sending.
  await alice.getByRole("button", { name: "Accept" }).click();
  for (const page of [alice, bob]) {
    await expect(page.getByTestId("settings")).toContainText(
      "1 minute to read",
    );
  }
  await expect(composer(alice)).toBeEnabled();
  await send(alice, "New rules, then.");

  // Bob opening it starts the one-minute clock, on both screens.
  await expect(messages(bob)).toContainText("New rules, then.");
  for (const page of [alice, bob]) {
    await expect(
      messages(page).locator("li", { hasText: "New rules, then." }),
    ).toContainText(/Gone in \d+s/);
  }

  // Ending leaves a bare tombstone and kills the link for both. Deleting the
  // messages is the cleanUpEnded function's, which these emulators don't run.
  await fromMenu(alice, "End chat");
  await alice.getByRole("button", { name: "End chat" }).click();
  await expect(alice.getByText("No chats yet.")).toBeVisible();
  await expect(bob.getByText("This chat has ended.")).toBeVisible();
  await expect
    .poll(async () => Object.keys(await readFields(`chats/${chatId}`)).sort())
    .toEqual(["endedAt", "status"]);
  await bob.goto("/");
  await expect(bob.getByText("No chats yet.")).toBeVisible();
  await bob.goto(url);
  await expect(bob.getByText("This invite no longer works.")).toBeVisible();
});

test("a tapped setting opens the picker, and a pending change is revised or countered", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Bob from work");
  await join(bob, url, "Alice from work");
  const pill = (page: Page, name: string) =>
    page.getByTestId("settings").getByRole("button", { name });

  await pill(alice, "Time to read: No limit").click();
  await expect(
    alice.getByRole("heading", { name: "Change the settings" }),
  ).toBeVisible();
  await expect(
    alice.getByRole("group", { name: "Time to read" }).getByRole("radio", {
      name: "No limit",
    }),
  ).toBeFocused();
  await choose(alice, "Time to read", "1 minute");
  await alice.getByRole("button", { name: "Ask them" }).click();
  await expect(
    bob.getByRole("heading", { name: "They want to change the settings" }),
  ).toBeVisible();
  await expect(
    pill(bob, "Time to read: No limit, asked to change to 1 minute"),
  ).toBeVisible();

  // Revising starts from the pending request and replaces it in place.
  await pill(alice, "Messages kept: 5").click();
  await expect(
    alice.getByRole("heading", { name: "Change your request" }),
  ).toBeVisible();
  await expect(
    alice.getByRole("group", { name: "Time to read" }).getByRole("radio", {
      name: "1 minute",
    }),
  ).toBeChecked();
  await choose(alice, "Messages kept", "3");
  await alice.getByRole("button", { name: "Update request" }).click();
  await expect(
    bob.getByRole("heading", { name: "They changed the request" }),
  ).toBeVisible();
  await expect(bob.getByRole("definition")).toHaveText([
    /5\s+3/,
    /No limit\s+1 minute/,
  ]);

  // Countering replaces it with Bob's, which Alice then answers.
  await bob.getByRole("button", { name: "Suggest something else" }).click();
  await choose(bob, "Time to read", "1 hour");
  await bob.getByRole("button", { name: "Send instead" }).click();
  await expect(
    alice.getByRole("heading", { name: "They changed the request" }),
  ).toBeVisible();
  await expect(composer(alice)).toBeDisabled();

  // Accepting a version replaced meanwhile is refused.
  await alice.context().setOffline(true);
  await bob.getByRole("button", { name: "Change", exact: true }).click();
  await choose(bob, "Time to read", "10 seconds");
  await bob.getByRole("button", { name: "Update request" }).click();
  await alice.getByRole("button", { name: "Accept" }).click();
  await alice.context().setOffline(false);
  await expect(
    alice.getByText("Their request just changed. Check it and answer again."),
  ).toBeVisible();
  await expect(alice.getByRole("definition")).toHaveText([
    /5\s+3/,
    /No limit\s+10 seconds/,
  ]);
  await alice.getByRole("button", { name: "Accept" }).click();
  for (const page of [alice, bob]) {
    await expect(page.getByTestId("settings")).toContainText("Latest 3 kept");
    await expect(page.getByTestId("settings")).toContainText(
      "10 seconds to read",
    );
  }
  await expect(composer(alice)).toBeEnabled();
});

test("the inviter names themself, writes first and edits the invite before anyone joins", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await alice.getByRole("button", { name: "Invite", exact: true }).click();
  await alice.getByLabel("Your name").fill("Sam");
  await alice.getByLabel("Who's this for?").fill("Bob from work");
  await alice.getByRole("button", { name: "Create invite" }).click();
  const shareLink = alice.getByRole("textbox", { name: "Invite link" });
  await expect(shareLink).toHaveValue(/\/join\/#[A-Za-z0-9]{20,}$/);
  const url = await shareLink.inputValue();
  const chatId = url.split("#")[1];
  await expect(alice.getByText("It says it's from Sam.")).toBeVisible();

  // Before anyone joins, a tapped setting changes the invite directly.
  await alice
    .getByTestId("settings")
    .getByRole("button", { name: "Time to read: No limit" })
    .click();
  await expect(
    alice.getByRole("heading", { name: "Edit the invite" }),
  ).toBeVisible();
  await choose(alice, "Time to read", "1 minute");
  await alice.getByRole("button", { name: "Save" }).click();
  await expect(alice.getByTestId("settings")).toContainText("1 minute to read");

  // Signed out, the invite already says who it's from.
  await bob.goto(url);
  await expect(
    bob.getByRole("heading", { name: "Sam invited you to a volley." }),
  ).toBeVisible();
  await expect(bob.getByRole("definition")).toHaveText([
    "1 week",
    "5",
    "1 minute",
  ]);
  await expect(bob.getByLabel("Phone number")).toBeVisible();

  await signIn(bob, freshNumber());
  await bob.goto(url);
  await expect(bob.getByLabel("Save this chat as")).toHaveValue("Sam");

  // A join made with settings changed since is refused.
  await bob.context().setOffline(true);
  await alice.getByRole("button", { name: "Edit invite" }).click();
  await choose(alice, "Time to read", "10 seconds");
  await alice.getByRole("button", { name: "Save" }).click();
  await expect(alice.getByTestId("settings")).toContainText(
    "10 seconds to read",
  );
  await bob.getByRole("button", { name: "Join chat" }).click();
  await bob.context().setOffline(false);
  await expect(
    bob.getByText("The settings just changed. Check them and join again."),
  ).toBeVisible();
  await expect(bob.getByRole("definition")).toHaveText([
    "1 week",
    "5",
    "10 seconds",
  ]);

  // The inviter may write first, once, and its clock starts now; the invite
  // shows it.
  await expect(alice.getByTestId("first-hint")).toContainText(
    "disappears 1 week after you send it",
  );
  await send(alice, "It's Sam. Pancakes on Sunday?");
  await expect(alice.getByTestId("turn")).toHaveText(
    "Sent. It shows on the invite.",
  );
  await expect(composer(alice)).toBeDisabled();
  await expect(bob.getByTestId("invite-message")).toHaveText(
    "It's Sam. Pancakes on Sunday?",
  );

  await bob.getByRole("button", { name: "Join chat" }).click();
  await expect(bob.getByRole("heading", { name: "Sam" })).toBeVisible();
  await expect(messages(bob)).toContainText("Pancakes on Sunday?");
  await expect(composer(bob)).toBeEnabled();
  await expect
    .poll(async () => Object.keys(await readFields(`chats/${chatId}`)))
    .not.toContain("inviterName");

  // The next invite offers the same name again.
  await alice.goto("/new/");
  await expect(alice.getByLabel("Your name")).toHaveValue("Sam");
});

test("after the first message, the inviter's settings change waits for the joiner", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Bob from work");
  await send(alice, "Lunch?");

  await alice
    .getByTestId("settings")
    .getByRole("button", { name: "Time to read: No limit" })
    .click();
  await expect(
    alice.getByText("a change is asked of them once they join"),
  ).toBeVisible();
  await choose(alice, "Time to read", "1 minute");
  await alice.getByRole("button", { name: "Save" }).click();
  await expect(
    alice.getByRole("heading", { name: "You asked to change the settings" }),
  ).toBeVisible();
  await expect(
    alice.getByText("They'll be asked to answer it once they join."),
  ).toBeVisible();
  await expect(alice.getByTestId("settings")).toContainText("No read limit");

  await bob.goto(url);
  await expect(bob.getByRole("definition")).toHaveText([
    "1 week",
    "5",
    "No limit",
  ]);
  await expect(bob.getByTestId("invite-request")).toHaveText(
    "They also want to change time to read to 1 minute. You can answer once you've joined.",
  );
  await bob.getByLabel("Save this chat as").fill("Alice");
  await bob.getByRole("button", { name: "Join chat" }).click();
  await expect(messages(bob)).toContainText("Lunch?");
  await expect(
    bob.getByRole("heading", { name: "They want to change the settings" }),
  ).toBeVisible();
  await expect(composer(bob)).toBeDisabled();
  await bob.getByRole("button", { name: "Accept" }).click();
  for (const page of [alice, bob]) {
    await expect(page.getByTestId("settings")).toContainText(
      "1 minute to read",
    );
  }
  await expect(composer(bob)).toBeEnabled();
});

test("someone else opening an invite's chat page is sent to the invite", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Bob from work");
  await bob.goto(url.replace("/join/", "/chat/"));
  await expect(bob).toHaveURL(/\/join\/#/);
  await expect(bob.getByRole("button", { name: "Join chat" })).toBeVisible();
  await expect(bob.getByRole("button", { name: "Cancel invite" })).toHaveCount(
    0,
  );
});

test("the first message leaves the invite page at its expiry", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const visitor = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  const url = await makeLink(alice, "Bob from work");
  const chatId = url.split("#")[1];
  await send(alice, "Coffee later?");

  // Sent an hour less ten seconds ago, with an hour's look-back.
  await ageLatestMessage(chatId, 1 - 10 / 3600);
  await visitor.goto(url);
  await expect(visitor.getByTestId("invite-message")).toHaveText(
    "Coffee later?",
  );
  await expect(visitor.getByTestId("invite-message-gone")).toHaveCount(0);
  await expect(visitor.getByTestId("invite-message")).toHaveCount(0, {
    timeout: 20_000,
  });
  await expect(visitor.getByTestId("invite-message-gone")).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByTestId("invite-message-gone")).toBeVisible();
  await expect(visitor.getByTestId("invite-message")).toHaveCount(0);
});

test("the creator can cancel a link nobody has opened", async ({ browser }) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Someone");
  await alice.getByRole("button", { name: "Cancel invite" }).click();
  await expect(alice.getByText("No chats yet.")).toBeVisible();
  await bob.goto(url);
  await expect(bob.getByText("This invite no longer works.")).toBeVisible();
});

test("an opened message disappears after its time to view and is deleted", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Quick one", [
    ["Time to read", "10 seconds"],
  ]);
  const chatId = url.split("#")[1];
  await join(bob, url, "Quick one");
  await send(bob, "Blink and you miss it");
  await expect(messages(alice)).toContainText(/Gone in \d+s/);
  await expect(messages(alice)).not.toContainText("Blink and you miss it", {
    timeout: 20_000,
  });
  await expect(messages(bob)).not.toContainText("Blink and you miss it");
  await expect(messages(alice)).toContainText("Nothing left to read");
  await expect
    .poll(() => documentCount(`chats/${chatId}/messages`), { timeout: 20_000 })
    .toBe(0);
});

test("max volleys keeps only the latest messages and deletes the rest", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Short memory", [["Messages kept", "1"]]);
  const chatId = url.split("#")[1];
  await join(bob, url, "Short memory");
  await send(alice, "First serve");
  await expect(
    messages(bob).locator("li", { hasText: "First serve" }),
  ).toContainText("Goes when the next message is sent");
  await send(bob, "Return");
  for (const page of [alice, bob]) {
    await expect(messages(page)).toContainText("Return");
    await expect(messages(page)).not.toContainText("First serve");
  }
  await expect.poll(() => documentCount(`chats/${chatId}/messages`)).toBe(1);
});

test("a member renames their private title from the chat's menu", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Sam");
  await join(bob, url, "Alex");

  // The menu closes on Escape, handing focus back to its button.
  const options = alice.getByRole("button", { name: "Chat options" });
  await options.click();
  await expect(alice.getByRole("menuitem", { name: "Rename" })).toBeFocused();
  await alice.keyboard.press("Escape");
  await expect(alice.getByRole("menu")).toHaveCount(0);
  await expect(options).toBeFocused();
  await fromMenu(alice, "Rename");
  await alice.getByLabel("Name for this chat").fill("Sam, the baker");
  await alice.getByRole("button", { name: "Save" }).click();
  await expect(
    alice.getByRole("heading", { name: "Sam, the baker" }),
  ).toBeVisible();

  // The list shows the new name.
  await alice.goto("/");
  await expect(alice.getByRole("list", { name: "Chats" })).toContainText(
    "Sam, the baker",
  );

  // Titles are private: Bob's stays his own.
  await bob.goto("/");
  await expect(bob.getByRole("list", { name: "Chats" })).toContainText("Alex");
  await expect(bob.getByRole("list", { name: "Chats" })).not.toContainText(
    "baker",
  );
});

test("a message that expires unopened is marked missed on both sides", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());

  const url = await makeLink(alice, "Bob from work", [
    ["Message history", "1 hour"],
  ]);
  const chatId = url.split("#")[1];
  await join(bob, url, "Alice from work");
  await bob.goto("/");
  await send(alice, "Did you finish the chapter?");

  // Bob hasn't opened it, so his list says how long he has.
  const row = bob.getByRole("link", { name: /Alice from work/ });
  await expect(row).toContainText(/Your turn · Unread · gone in (1h|59m)/);

  const messageId = await ageLatestMessage(chatId, 2);
  await expect(row).toContainText("Your turn · Missed a message");
  await expect(alice.getByTestId("missed")).toHaveText(
    "Your message expired before they saw it",
  );
  await expect(messages(alice)).not.toContainText(
    "Did you finish the chapter?",
  );

  // It stays marked after the message itself is deleted, here as TTL would.
  await deleteDocument(`chats/${chatId}/messages/${messageId}`);
  await row.click();
  await expect(bob.getByTestId("missed")).toHaveText(
    "A message expired before you saw it",
  );
  await expect(messages(bob)).not.toContainText("Did you finish the chapter?");

  // A reply goes after the marker, and the marker stays.
  await send(bob, "Sorry, missed that. Not yet!");
  await alice.reload();
  await expect(messages(alice).getByRole("listitem")).toHaveText([
    "Your message expired before they saw it",
    /Sorry, missed that\. Not yet!/,
  ]);
});

test("a refused send shows an error without moving the chat", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Bob from work");
  await join(bob, url, "Alice from work");
  await send(alice, "First!");
  await expect(messages(bob)).toContainText("First!");

  // The rules refuse a message over 2000 characters; the field's own limit is
  // lifted to get one there.
  await composer(bob).evaluate((field) => field.removeAttribute("maxlength"));
  await composer(bob).fill("a".repeat(2001));
  const composerBox = bob.getByTestId("composer");
  const before = await composerBox.boundingBox();
  const lastMessage = messages(bob).getByRole("listitem").last();
  const messageBefore = await lastMessage.boundingBox();
  await bob.getByRole("button", { name: "Send" }).click();
  await expect(bob.getByTestId("toast")).toContainText("wasn't sent");
  expect(await composerBox.boundingBox()).toEqual(before);
  expect(await lastMessage.boundingBox()).toEqual(messageBefore);

  await bob.getByRole("button", { name: "Dismiss" }).click();
  await expect(bob.getByTestId("toast")).toHaveCount(0);
  expect(await composerBox.boundingBox()).toEqual(before);
});

test("a failed sign-in says why under the field, and a retry works", async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  await openHome(page);
  await page.getByLabel("Phone number").fill(freshNumber().slice(2));
  const send = page.getByRole("button", { name: "Text me a code" });

  // The Auth emulator's send-code endpoint, answering as the real one does.
  const sendCode = /identitytoolkit.*sendVerificationCode/;
  const refuse = async (message: string) => {
    await page.unroute(sendCode);
    await page.route(sendCode, (route) =>
      route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: 400, message } }),
      }),
    );
    await send.click();
  };

  await refuse(
    "OPERATION_NOT_ALLOWED : SMS unable to be sent until this region enabled",
  );
  await expect(page.getByRole("alert")).toContainText(
    "can't text codes to that country",
  );
  await refuse("INVALID_PHONE_NUMBER");
  await expect(page.getByRole("alert")).toContainText(
    "doesn't look like a phone number",
  );
  await refuse("TOO_MANY_ATTEMPTS_TRY_LATER");
  await expect(page.getByRole("alert")).toContainText("Too many attempts");

  await page.unroute(sendCode);
  await page.route(sendCode, (route) => route.abort());
  await send.click();
  await expect(page.getByRole("alert")).toContainText("Check your connection");

  await page.unroute(sendCode);
  await send.click();
  await expect(page.getByLabel(/Code we texted/)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the code field keeps six digits, pastes, and signs in once whole", async ({
  browser,
}) => {
  const context = await browser.newContext();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  const number = freshNumber();
  await openHome(page);
  await page.getByLabel("Phone number").fill(number.slice(2));
  await page.getByRole("button", { name: "Text me a code" }).click();
  await expect.poll(() => textedCode(number)).toBeTruthy();
  const code = (await textedCode(number)) ?? "";

  const field = page.getByLabel(/Code we texted/);
  await field.fill("1a-2 b3");
  await expect(field).toHaveValue("123");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeDisabled();

  // A whole text pasted keeps just its digits.
  await page.evaluate(
    (text) => navigator.clipboard.writeText(text),
    `Your volley code is ${code.slice(0, 3)} ${code.slice(3)}.`,
  );
  await page.getByRole("button", { name: "Paste" }).click();
  await expect(
    page.getByRole("heading", { name: "Chats", exact: true }),
  ).toBeVisible();
});

test("Enter breaks the line and Cmd/Ctrl+Enter sends", async ({ browser }) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Bob from work");
  await join(bob, url, "Alice from work");

  // An empty box sends nothing.
  await composer(alice).press("ControlOrMeta+Enter");
  await expect(messages(alice)).toContainText("No messages yet");

  await composer(alice).pressSequentially("Line one");
  await composer(alice).press("Enter");
  await composer(alice).pressSequentially("line two");
  await composer(alice).press("Shift+Enter");
  await expect(composer(alice)).toHaveValue("Line one\nline two\n");
  await expect(messages(alice)).toContainText("No messages yet");
  await composer(alice).press("ControlOrMeta+Enter");
  await expect(messages(alice)).toContainText("line two");
  await expect(composer(alice)).toHaveValue("");
  await expect(messages(bob)).toContainText("line two");
});

test("switching chats by link shows nothing of the one before", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const first = await makeLink(alice, "Bob, first");
  await join(bob, first, "Alice, first");
  await send(alice, "Only in the first chat");
  await alice.goto("/");
  const second = await makeLink(alice, "Bob, second");
  await join(bob, second, "Alice, second");
  const firstId = first.split("#")[1] ?? "";
  const secondId = second.split("#")[1] ?? "";

  // The same page, only the hash changing, as a notification tap does.
  await bob.evaluate((id) => {
    window.location.hash = id;
  }, firstId);
  await expect(
    bob.getByRole("heading", { name: "Alice, first" }),
  ).toBeVisible();
  await expect(messages(bob)).toContainText("Only in the first chat");

  await bob.evaluate((id) => {
    window.location.hash = id;
  }, secondId);
  await expect(
    bob.getByRole("heading", { name: "Alice, second" }),
  ).toBeVisible();
  await expect(messages(bob)).toContainText("No messages yet");
  await expect(messages(bob)).not.toContainText("Only in the first chat");
  await bob.waitForTimeout(1_000);
  expect(await documentCount(`chats/${secondId}/messages`)).toBe(0);
  expect((await readFields(`chats/${secondId}`)).seen).toEqual({
    nullValue: null,
  });
});

test("the number field formats as it's typed and backspaces through it", async ({
  page,
}) => {
  await openHome(page);
  const field = page.getByLabel("Phone number");
  await field.pressSequentially("2025550123");
  await expect(field).toHaveValue("(202) 555-0123");

  // Backspacing over the dash takes the digit before it.
  await field.press("End");
  for (let index = 0; index < 4; index += 1) await field.press("ArrowLeft");
  await field.press("Backspace");
  await expect(field).toHaveValue("(202) 550-123");
  await field.pressSequentially("9");
  await expect(field).toHaveValue("(202) 559-0123");

  // An eleventh digit is refused in words, and sending waits for ten.
  const send = page.getByRole("button", { name: "Text me a code" });
  await expect(send).toBeEnabled();
  await field.press("End");
  await field.pressSequentially("4");
  await expect(field).toHaveValue("20255901234");
  await expect(page.getByRole("alert")).toContainText("more than 10 digits");
  await expect(send).toBeDisabled();
  await field.fill("202555");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(send).toBeDisabled();
});

test("the composer grows to five lines and the newest message stays in view", async ({
  browser,
}) => {
  const small = { viewport: { width: 390, height: 560 } };
  const alice = await (await browser.newContext(small)).newPage();
  const bob = await (await browser.newContext(small)).newPage();
  await signIn(alice, freshNumber());
  await signIn(bob, freshNumber());
  const url = await makeLink(alice, "Bob from work");
  await join(bob, url, "Alice from work");

  const height = (page: Page) =>
    composer(page).evaluate((field) => field.getBoundingClientRect().height);
  expect(await height(alice)).toBe(48);
  await composer(alice).fill("one\ntwo\nthree");
  await expect.poll(() => height(alice)).toBe(92);
  await composer(alice).fill("1\n2\n3\n4\n5\n6\n7\n8");
  await expect.poll(() => height(alice)).toBe(136);
  await composer(alice).fill("");
  await expect.poll(() => height(alice)).toBe(48);

  const distanceFromBottom = (page: Page) =>
    page
      .getByTestId("conversation")
      .evaluate(
        (list) => list.scrollHeight - list.scrollTop - list.clientHeight,
      );
  const long = (label: string) =>
    `${label}\n${"Some words to fill a line. ".repeat(6)}`;
  // Each reply waits until the message it answers has arrived: before the
  // first message either may send, so an enabled composer alone would race.
  for (let round = 1; round <= 3; round++) {
    await send(alice, long(`From Alice ${round}`));
    await expect(messages(bob)).toContainText(`From Alice ${round}`);
    await send(bob, long(`From Bob ${round}`));
    await expect(messages(alice)).toContainText(`From Bob ${round}`);
  }
  await expect.poll(() => distanceFromBottom(alice)).toBeLessThan(2);
  await expect.poll(() => distanceFromBottom(bob)).toBeLessThan(2);

  // Scrolled up to read, an arrival doesn't pull the reader down; a send
  // always shows the sender's own message.
  for (const page of [alice, bob]) {
    await page.getByTestId("conversation").hover();
    await page.mouse.wheel(0, -2000);
    await expect.poll(() => distanceFromBottom(page)).toBeGreaterThan(100);
  }
  await send(alice, "Read this later");
  await expect.poll(() => distanceFromBottom(alice)).toBeLessThan(2);
  await expect(messages(bob)).toContainText("Read this later");
  await bob.waitForTimeout(300);
  expect(await distanceFromBottom(bob)).toBeGreaterThan(100);
});
