// The session upstream double of the storefronts' backend-free Playwright
// tiers (#2478): answers the two server-side reads the storefront shell makes
// for its auth cluster — `GET /v1/auth/session` (the principal) and
// `GET /v1/me/profile` (the Academy chip's initials, the applicant's email) —
// from the forwarded `__Host-ds_session` cookie: present ⇒ a signed-in doctor,
// absent ⇒ 401; the public specialty book `GET /v1/public/specialties`; and,
// on request, the published-experts read `GET /v1/public/experts` of the home
// and of the experts catalogue; and the reads of one expert page (031), each of
// which a spec can make fail.
//
// Every other path drops the connection, exactly what the tier's absent API
// did before this double existed (a refused connection), so a server read of
// any other endpoint keeps degrading the way it always has on this tier.
//
// Env: STOREFRONT_SESSION_DOUBLE_PORT (listen port).
import { createServer } from "node:http";

const PORT = Number(process.env.STOREFRONT_SESSION_DOUBLE_PORT ?? 3218);

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Whether the home's experts read answers the empty page (else it fails). */
let expertsEmpty = false;
/** The home reads this many experts (`HOME_EXPERTS_LIMIT`); other reads of the
 * same path are the catalogue's and the closing block's of an expert page. */
const HOME_EXPERTS_LIMIT = "7";

/**
 * 031 EARS-9, EARS-12, EARS-14 — what the catalogue's read answers. `PUT
 * /__experts-catalogue/<state>` switches it and `DELETE` drops the connection
 * again (the FAILED state). Apart from the home's switch, so that the two spec
 * files can run at once.
 */
const double = (n, name) => ({
  id: `00000000-0000-4000-8000-00000000030${n}`,
  slug: `double-expert-${n}`,
  name,
  professionalRole: "Врач-кардиолог",
  credentials: "к.м.н.",
  affiliation: "",
  photoUrl: null,
  initials: name.slice(0, 1),
  firstProject: null,
});
const PEOPLE = [double(1, "Белова Анна"), double(2, "Громов Илья")];
const CATALOGUE_PROJECT = { slug: "double-project", title: "Школа кардиолога" };
const CATALOGUE = {
  empty: { data: [], total: 0, listTotal: 0, facets: { project: [] } },
  "no-projects": {
    data: PEOPLE,
    total: 2,
    listTotal: 2,
    facets: { project: [] },
  },
  list: {
    data: [{ ...PEOPLE[0], firstProject: CATALOGUE_PROJECT }, PEOPLE[1]],
    total: 2,
    listTotal: 2,
    facets: {
      project: [
        {
          value: CATALOGUE_PROJECT.slug,
          label: CATALOGUE_PROJECT.title,
          count: 1,
        },
      ],
    },
  },
};
let catalogue = null;

/**
 * 031 EARS-8 — the expert `double-expert`: the person, one past broadcast and
 * one project. `PUT /__public-expert/fail/<read>` makes the read `expert`,
 * `broadcasts` or `projects` answer 500, and `DELETE` brings it back.
 */
const EXPERT_PATH = "/v1/public/experts/double-expert";
const expertFailures = new Set();
const EXPERT_READS = {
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

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  if (url.pathname === "/health") return json(res, 200, { status: "ok" });
  const signedIn = (req.headers.cookie ?? "").includes("__Host-ds_session=");
  if (url.pathname === "/v1/auth/session") {
    if (!signedIn) return json(res, 401, { status: 401 });
    return json(res, 200, {
      sub: "00000000-0000-4000-8000-000000000001",
      email: "doctor@example.test",
      roles: ["doctor"],
    });
  }
  if (url.pathname === "/v1/me/profile") {
    if (!signedIn) return json(res, 401, { status: 401 });
    return json(res, 200, {
      displayName: "Анна Петрова",
      email: "doctor@example.test",
      emailVerified: true,
    });
  }
  // 017 — the public Минздрав specialty book (`SpecialtyBook`), which the
  // Academy «Подать заявку» form reads server-side for its «Специальность»
  // (033 EARS-4); three entries plus the book's own «Другое» row.
  if (url.pathname === "/v1/public/specialties") {
    const entries = [
      [
        "00000000-0000-4000-8000-000000000101",
        "cardiology",
        "Кардиология",
        false,
      ],
      [
        "00000000-0000-4000-8000-000000000102",
        "neurology",
        "Неврология",
        false,
      ],
      [
        "00000000-0000-4000-8000-000000000103",
        "pediatrics",
        "Педиатрия",
        false,
      ],
      ["00000000-0000-4000-8000-000000000199", "other", "Другое", true],
    ].map(([id, code, name, isOther]) => ({ id, code, name, isOther }));
    return json(res, 200, { entries, total: entries.length });
  }
  // 029 EARS-15 — the published-experts read the Academy home makes server-side
  // (029 EARS-16). It drops the connection like any unanswered path (the
  // block's FAILED state) until a spec switches it to the empty page with
  // `PUT /__public-experts/empty`, and back with `DELETE /__public-experts/empty`.
  if (url.pathname === "/__public-experts/empty") {
    expertsEmpty = req.method === "PUT";
    return json(res, 200, { empty: expertsEmpty });
  }
  const state = /^\/__experts-catalogue\/(empty|no-projects|list)$/.exec(
    url.pathname,
  );
  if (state) {
    catalogue = req.method === "PUT" ? CATALOGUE[state[1]] : null;
    return json(res, 200, { state: catalogue ? state[1] : null });
  }
  if (url.pathname === "/v1/public/experts") {
    const home = url.searchParams.get("limit") === HOME_EXPERTS_LIMIT;
    const answer = home ? (expertsEmpty ? CATALOGUE.empty : null) : catalogue;
    if (answer) return json(res, 200, answer);
  }
  const failing =
    /^\/__public-expert\/fail\/(expert|broadcasts|projects)$/.exec(
      url.pathname,
    );
  if (failing) {
    if (req.method === "PUT") expertFailures.add(failing[1]);
    else expertFailures.delete(failing[1]);
    return json(res, 200, { failing: [...expertFailures] });
  }
  for (const [read, body] of Object.entries(EXPERT_READS)) {
    const path = read === "expert" ? EXPERT_PATH : `${EXPERT_PATH}/${read}`;
    if (url.pathname !== path) continue;
    return expertFailures.has(read)
      ? json(res, 500, { status: 500 })
      : json(res, 200, body);
  }
  req.socket.destroy();
}).listen(PORT, "127.0.0.1");
