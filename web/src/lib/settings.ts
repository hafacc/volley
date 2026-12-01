import type { TimeSettings } from "./types";

/** One choice for a setting. */
export interface SettingOption {
  /** The value: seconds for the time settings, a count for max volleys; 0 means no limit. */
  value: number;
  /** What the picker shows. */
  label: string;
}

/** Look-back choices. The rules accept exactly these values. */
export const LOOK_BACK_OPTIONS: readonly SettingOption[] = [
  { value: 3600, label: "1 hour" },
  { value: 86400, label: "1 day" },
  { value: 604800, label: "1 week" },
  { value: 0, label: "Forever" },
];

/** Time-to-view choices. The rules accept exactly these values. */
export const VIEW_OPTIONS: readonly SettingOption[] = [
  { value: 10, label: "10 seconds" },
  { value: 60, label: "1 minute" },
  { value: 3600, label: "1 hour" },
  { value: 0, label: "No limit" },
];

/** Max-volleys choices: how many of the latest messages are kept. The rules accept exactly these. */
export const MAX_VOLLEY_OPTIONS: readonly SettingOption[] = [
  { value: 1, label: "1" },
  { value: 3, label: "3" },
  { value: 5, label: "5" },
  { value: 10, label: "10" },
  { value: 25, label: "25" },
  { value: 0, label: "All" },
];

/** The three settings in picker order, with the words the app uses for each. */
export const SETTING_GROUPS: readonly {
  key: keyof TimeSettings;
  name: string;
  hint: string;
  options: readonly SettingOption[];
}[] = [
  {
    key: "lookBackSeconds",
    name: "Message history",
    hint: "How long a message lasts after it's sent.",
    options: LOOK_BACK_OPTIONS,
  },
  {
    key: "maxVolleys",
    name: "Messages kept",
    hint: "Older messages disappear once this many newer ones exist.",
    options: MAX_VOLLEY_OPTIONS,
  },
  {
    key: "viewSeconds",
    name: "Time to read",
    hint: "Once they open a message, how long it stays.",
    options: VIEW_OPTIONS,
  },
];

/** A short phrase for one setting's value, as the chat header's pills show it. */
export function shortSetting(key: keyof TimeSettings, value: number): string {
  if (key === "lookBackSeconds") {
    return value === 0
      ? "History forever"
      : `${labelFor(LOOK_BACK_OPTIONS, value)} history`;
  } else if (key === "viewSeconds") {
    return value === 0
      ? "No read limit"
      : `${labelFor(VIEW_OPTIONS, value)} to read`;
  } else if (value === 0) {
    return "All messages kept";
  } else if (value === 1) {
    return "Latest message only";
  } else {
    return `Latest ${value} kept`;
  }
}

/** The picker's label for one setting's value. */
export function optionLabel(key: keyof TimeSettings, value: number): string {
  const group = SETTING_GROUPS.find((entry) => entry.key === key);
  return group ? labelFor(group.options, value) : String(value);
}

/** Settings a new chat starts from. */
export const DEFAULT_SETTINGS: TimeSettings = {
  lookBackSeconds: 604800,
  viewSeconds: 0,
  maxVolleys: 5,
};

function labelFor(options: readonly SettingOption[], seconds: number): string {
  return (
    options.find((option) => option.value === seconds)?.label ??
    `${seconds} seconds`
  );
}

/** Describe a chat's look-back in words. */
export function describeLookBack(seconds: number): string {
  if (seconds === 0) {
    return "Messages stay in history forever";
  } else {
    return `Messages leave history after ${labelFor(LOOK_BACK_OPTIONS, seconds)}`;
  }
}

/** Describe a chat's time to view in words. */
export function describeView(seconds: number): string {
  if (seconds === 0) {
    return "no read limit";
  } else {
    return `${labelFor(VIEW_OPTIONS, seconds)} to read once opened`;
  }
}

/** Describe the max-volleys setting in words. */
export function describeMaxVolleys(count: number): string {
  if (count === 0) {
    return "every message is kept";
  } else if (count === 1) {
    return "only the latest message is kept";
  } else {
    return `only the latest ${count} messages are kept`;
  }
}

/** Describe all three settings in one line. */
export function describeSettings(settings: TimeSettings): string {
  return `${describeLookBack(settings.lookBackSeconds)}; ${describeView(settings.viewSeconds)}; ${describeMaxVolleys(settings.maxVolleys)}.`;
}

/** Whether two sets of settings are the same. */
export function sameSettings(left: TimeSettings, right: TimeSettings): boolean {
  return (
    left.lookBackSeconds === right.lookBackSeconds &&
    left.viewSeconds === right.viewSeconds &&
    left.maxVolleys === right.maxVolleys
  );
}

/** Format a number of seconds left as a short countdown, like `9s` or `4m 05s`. */
export function countdown(secondsLeft: number): string {
  const whole = Math.max(0, Math.ceil(secondsLeft));
  if (whole < 60) {
    return `${whole}s`;
  } else if (whole < 3600) {
    const minutes = Math.floor(whole / 60);
    const seconds = whole % 60;
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  } else if (whole < 86400) {
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor((whole % 3600) / 60);
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  } else {
    return `${Math.floor(whole / 86400)}d`;
  }
}

/** Time left in its largest whole unit, for a line that updates rarely, e.g. "3h". */
export function roughCountdown(secondsLeft: number): string {
  const whole = Math.max(0, Math.ceil(secondsLeft));
  if (whole >= 86400) {
    return `${Math.floor(whole / 86400)}d`;
  } else if (whole >= 3600) {
    return `${Math.floor(whole / 3600)}h`;
  } else {
    const minutes = Math.max(1, Math.ceil(whole / 60));
    return minutes === 60 ? "1h" : `${minutes}m`;
  }
}

/** Digits in a +1 (US or Canadian) number, after the country code. */
export const PHONE_DIGITS = 10;

/** The E.164 form of a +1 number typed in any usual format. */
export function phoneNumber(typed: string): string {
  return `+1${typed.replace(/\D/g, "")}`;
}

/**
 * Format a +1 number as it is typed: `(202) 555-0123`. More digits than a
 * number has come back bare, since they can't be placed.
 */
export function formatPhone(typed: string): string {
  const digits = typed.replace(/\D/g, "");
  const area = digits.slice(0, 3);
  const exchange = digits.slice(3, 6);
  const line = digits.slice(6);
  if (digits.length > PHONE_DIGITS || digits.length <= 3) {
    return digits;
  } else if (digits.length <= 6) {
    return `(${area}) ${exchange}`;
  } else {
    return `(${area}) ${exchange}-${line}`;
  }
}
