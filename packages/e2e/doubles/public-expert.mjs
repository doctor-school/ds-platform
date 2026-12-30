/**
 * 031 EARS-8 — the public reads of one expert page, shared by the doubles of
 * both storefronts (#3614): `double-expert`, one past broadcast and one project.
 * `PUT /__public-expert/fail/<read>` makes the read `expert`, `broadcasts` or
 * `projects` answer 500, and `DELETE` brings it back.
 */
const EXPERT_PATH = "/v1/public/experts/double-expert";
const expertFailures = new Set();
export const EXPERT_READS = {
  expert: {
    id: "00000000-0000-4000-8000-000000000201",
    slug: "double-expert",
    name: "Соколовская Вера Павловна",
    professionalRole: "Врач-кардиолог",
    credentials: "к.м.н.",
    affiliation: "",
    photoUrl: null,
    initials: "СВ",
    bio: "",
  },
  broadcasts: {
    live: [],
    upcoming: [],
    past: {
      data: [
        {
          id: "00000000-0000-4000-8000-000000000202",
          slug: "double-past-broadcast",
          title: "Боль в груди на амбулаторном приёме",
          school: "Doctor.School",
          startsAt: "2026-09-07T10:00:00.000Z",
          specialties: ["Кардиология"],
          speakers: [{ name: "Соколовская Вера Павловна" }],
          state: "ended",
          kind: {
            id: "00460046-0000-4000-8000-000000000002",
            slug: "efir",
            title: "Эфир",
          },
          format: "online",
          venueCity: null,
          venueTimeZone: null,
          signUpCount: null,
          recording: {
            state: "montage",
            primaryKind: "edited",
            secondaryKind: null,
            posterUrl: null,
            durationSec: 3600,
            expectedBy: null,
          },
          audience: "experts",
        },
      ],
      total: 1,
    },
  },
  projects: {
    data: [
      {
        id: "00000000-0000-4000-8000-000000000203",
        slug: "double-project",
        title: "Школа кардиолога",
        description: "",
        coverUrl: null,
        stage: "running",
        primaryPartner: null,
        role: "curator",
        outputs: ["Школа"],
      },
    ],
    pagination: { nextCursor: null, hasMore: false },
  },
};

/** The status and body of a request this double knows, else `null`. */
export function publicExpertAnswer(method, pathname) {
  const failing =
    /^\/__public-expert\/fail\/(expert|broadcasts|projects)$/.exec(pathname);
  if (failing) {
    if (method === "PUT") expertFailures.add(failing[1]);
    else expertFailures.delete(failing[1]);
    return [200, { failing: [...expertFailures] }];
  }
  for (const [read, body] of Object.entries(EXPERT_READS)) {
    const path = read === "expert" ? EXPERT_PATH : `${EXPERT_PATH}/${read}`;
    if (pathname !== path) continue;
    return expertFailures.has(read) ? [500, { status: 500 }] : [200, body];
  }
  return null;
}
