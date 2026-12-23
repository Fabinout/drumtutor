/** Touche de clavier affichée dans une petite case (texte machine en monospace). */
export function KeyCap({ label }: { label: string }) {
  return (
    <kbd class="inline-block rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1 font-mono text-[11px] leading-4 text-[var(--color-text)]">
      {label}
    </kbd>
  );
}
