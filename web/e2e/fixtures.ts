/** Helpers the browser checks share. */

import { expect, type Page } from "@playwright/test";
import { textedCode } from "./emulators.ts";

/** A +1 number no earlier run has used, so it signs up rather than in. */
export function freshNumber(): string {
  return `+1202${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
}

/**
 * Open the home page and wait for the splash to lift. The static page already
 * holds the sign-in form, but the app replaces it while auth answers, so
 * anything typed under the splash is lost.
 */
export async function openHome(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("#splash")).toHaveCount(0);
}

/** Sign in through the phone door, reading the code the emulator would have texted. */
export async function signIn(page: Page, number: string): Promise<void> {
  await openHome(page);
  // The field takes the number without its +1.
  await page.getByLabel("Phone number").fill(number.slice(2));
  await page.getByRole("button", { name: "Text me a code" }).click();
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        code = await textedCode(number);
        return code;
      },
      { message: `a code is texted to ${number}` },
    )
    .toBeTruthy();
  // Six digits sign in on their own.
  await page.getByLabel(/Code we texted/).fill(code ?? "");
  await expect(
    page.getByRole("heading", { name: "Chats", exact: true }),
  ).toBeVisible();
}
