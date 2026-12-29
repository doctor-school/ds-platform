/** The canvas's section heading of the school screen: the title and the rule to its right. */
export function SectionHeading({ id, children }: { id: string; children: string }) {
  return (
    <div className="mb-6 flex items-baseline gap-4">
      <h2
        id={id}
        className="m-0 text-2xl font-extrabold leading-display tracking-tight sm:text-3xl sm:whitespace-nowrap"
      >
        {children}
      </h2>
      <span
        aria-hidden="true"
        className="min-w-10 flex-1 -translate-y-1.5 border-t-2 border-foreground"
      />
    </div>
  );
}
