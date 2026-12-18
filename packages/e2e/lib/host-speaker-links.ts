import type { HostId } from "../hosts.js";

export interface SpeakerPage {
  readonly speakerKey: string;
  readonly href: string;
}

interface EventBody {
  readonly speakers: readonly { readonly expertSlug: string }[];
  readonly links: {
    readonly speakerPages: readonly SpeakerPage[];
    readonly [key: string]: unknown;
  };
  readonly [key: string]: unknown;
}

/**
 * The one part of a public event body that differs by host: 020 resolves the
 * `AroundEvent` links per host, and only the Academy has expert pages (031
 * EARS-16, EARS-20). Takes the speaker links out of the body, so that every
 * other field can still be compared whole.
 */
export function splitSpeakerPages(body: unknown): {
  common: unknown;
  speakerPages: readonly SpeakerPage[];
} {
  const { links, ...rest } = body as EventBody;
  const { speakerPages, ...otherLinks } = links;
  return { common: { ...rest, links: otherLinks }, speakerPages };
}

/** The speaker links a host owes for this event body. */
export function expectedSpeakerPages(
  body: unknown,
  host: HostId,
): readonly SpeakerPage[] {
  if (host !== "academy") return [];
  return (body as EventBody).speakers.map(({ expertSlug }) => ({
    speakerKey: expertSlug,
    href: `/experts/${expertSlug}`,
  }));
}
