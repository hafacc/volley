import { describe, expect, it } from "bun:test";
import { FirebaseError } from "firebase/app";
import { authErrorMessage } from "../src/lib/auth-errors";

const failure = (code: string) => new FirebaseError(code, "SDK prose");

describe("authErrorMessage", () => {
  it.each([
    ["auth/operation-not-allowed", "can't text codes to that country"],
    ["auth/invalid-phone-number", "doesn't look like a phone number"],
    ["auth/too-many-requests", "Too many attempts"],
    ["auth/captcha-check-failed", "check that you're a person"],
    ["auth/invalid-app-credential", "check that you're a person"],
    ["auth/network-request-failed", "Check your connection"],
    ["auth/invalid-verification-code", "That code isn't right"],
    ["auth/code-expired", "expired"],
  ])("explains %s", (code, words) => {
    expect(authErrorMessage(failure(code))).toContain(words);
  });

  it("never shows the SDK's own text", () => {
    expect(authErrorMessage(failure("auth/internal-error"))).toBe(
      "Something went wrong. Try again.",
    );
    expect(authErrorMessage(new Error("boom"))).toBe(
      "Something went wrong. Try again.",
    );
  });
});
