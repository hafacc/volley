<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";

  /** How a button looks: rosé for the main action, ink, quiet text, or destructive. */
  type ButtonVariant = "primary" | "ink" | "quiet" | "danger";

  const VARIANTS: Record<ButtonVariant, string> = {
    primary: "bg-rose text-on-rose hover:bg-rose-ink",
    ink: "bg-mine text-on-mine hover:opacity-90",
    quiet: "text-muted hover:text-ink hover:bg-sunk",
    danger: "text-danger hover:bg-rose-soft",
  };

  let {
    variant = "primary",
    wide = false,
    class: className = "",
    type = "button",
    children,
    ...rest
  }: Omit<HTMLButtonAttributes, "class"> & {
    variant?: ButtonVariant;
    wide?: boolean;
    class?: string;
  } = $props();
</script>

<button
  {type}
  class="inline-flex h-12 items-center justify-center gap-2 rounded-full px-6 text-[0.9375rem] font-semibold transition-colors active:translate-y-px disabled:pointer-events-none disabled:opacity-40 {wide
    ? "w-full"
    : ""} {VARIANTS[variant]} {className}"
  {...rest}
>
  {@render children?.()}
</button>
