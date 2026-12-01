const native =
  typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

/**
 * Size a textarea to its text where the browser lacks `field-sizing:
 * content` (iOS before 26.2, Firefox); elsewhere CSS already does it.
 */
export function fitHeight(field: HTMLTextAreaElement): void {
  if (native) return;
  field.style.height = "auto";
  // scrollHeight leaves out the 1px borders of a border-box field.
  field.style.height = `${field.scrollHeight + 2}px`;
}
