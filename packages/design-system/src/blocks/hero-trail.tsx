/**
 * The breadcrumb over the navy header of a page that stands in a catalogue: the
 * catalogue, then the name of the open page. One look on the canvases
 * `design-source/academy-expert.dc.html` and `academy-partner.dc.html`.
 */
export function HeroTrail({
  catalog,
  href,
  current,
}: {
  /** The name of the catalogue. */
  catalog: string;
  href: string;
  /** The name of the open page. */
  current: string;
}) {
  return (
    <nav
      aria-label="Навигация"
      className="mb-6 flex min-w-0 flex-wrap gap-2 text-caption font-bold layout:mb-8"
    >
      <a
        href={href}
        className="text-blue-200 underline underline-offset-4 transition-colors hover:text-hero-foreground focus-visible:shadow-focus focus-visible:outline-none active:opacity-60"
      >
        {catalog}
      </a>
      <span aria-hidden="true" className="text-hero-muted opacity-50">
        /
      </span>
      <span aria-current="page" className="wrap-anywhere text-hero-muted">
        {current}
      </span>
    </nav>
  );
}
