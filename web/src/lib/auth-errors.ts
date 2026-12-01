import { errorCode } from "./firebase";

/** A sign-in failure in words, never the SDK's own prose. */
export function authErrorMessage(error: unknown): string {
  switch (errorCode(error)) {
    case "auth/invalid-phone-number":
    case "auth/missing-phone-number":
      return "That doesn't look like a phone number. Check the country code and the number.";
    case "auth/operation-not-allowed":
      return "volley can't text codes to that country yet.";
    case "auth/invalid-verification-code":
    case "auth/missing-verification-code":
      return "That code isn't right. Check the text and try again.";
    case "auth/code-expired":
      return "That code has expired. Ask for a new one.";
    case "auth/too-many-requests":
    case "auth/quota-exceeded":
      return "Too many attempts. Wait a while, then try again.";
    case "auth/captcha-check-failed":
    case "auth/invalid-app-credential":
    case "auth/missing-app-credential":
      return "The check that you're a person failed or timed out. Try again.";
    case "auth/network-request-failed":
    case "auth/timeout":
      return "Couldn't reach volley. Check your connection and try again.";
    case "auth/unauthorized-domain":
      return "Sign-in isn't allowed from this address.";
    case "auth/user-disabled":
      return "This account has been disabled.";
    default:
      return "Something went wrong. Try again.";
  }
}
