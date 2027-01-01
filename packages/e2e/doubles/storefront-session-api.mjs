// The session upstream double of the storefronts' backend-free Playwright
// tiers (#2478): answers the two server-side reads the storefront shell makes
// for its auth cluster — `GET /v1/auth/session` (the principal) and
// `GET /v1/me/profile` (the Academy chip's initials, the applicant's email) —
// from the forwarded `__Host-ds_session` cookie: present ⇒ a signed-in doctor,
// absent ⇒ 401; the public specialty book `GET /v1/public/specialties`; and,
// on request, the published-experts read `GET /v1/public/experts` of the home
// and of the experts catalogue; and the reads of one expert page (031) and of
// two partner pages and of the partners catalogue (032), each of which a spec can
// make fail; and, on request, the list of the projects catalogue (030); and the
// reads of one live room (052).
//
// Three values of the session cookie stand for one that is not good: `ended`
// (every read answers 401), `no-role` (the session is valid, and the signed-in
// reads of partners answer 403) and `unconfirmed` (the session read itself
// answers 500). A partner read made to fail does so before it looks at the session.
//
// Every other path drops the connection, exactly what the tier's absent API
// did before this double existed (a refused connection), so a server read of
// any other endpoint keeps degrading the way it always has on this tier.
//
// Env: STOREFRONT_SESSION_DOUBLE_PORT (listen port).
import { createServer } from "node:http";

import { liveRoomAnswer } from "./live-room.mjs";
import { EXPERT_READS, publicExpertAnswer } from "./public-expert.mjs";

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
 * 032 EARS-18, EARS-29…EARS-31 (#5006) — two partners: `double-partner` with a
 * project, a past event and an expert of each, and `double-partner-events` with
 * the event and its expert alone. `PUT /__public-partner/fail/<read>` makes a
 * read answer 500, and `DELETE` brings it back.
 */
const PARTNER_FAILS =
  /^\/__public-partner\/fail\/(organisation|projects|experts|events|all-experts|event-counts)$/;
const partnerFailures = new Set();
const partner = (slug, title) => ({
  slug,
  title,
  logoUrl: null,
  roles: ["Инвестор"],
  description: "Поддерживает обучение врачей.",
});
const listOf = (...data) => ({ data, total: data.length });
const PROJECT_PERSON = double(3, "Гущин Пётр");
const EVENT_PERSON = double(4, "Тайная Анна");
const PARTNER_EVENTS = {
  live: [],
  upcoming: [],
  past: listOf({
    ...EXPERT_READS.broadcasts.past.data[0],
    id: "00000000-0000-4000-8000-000000000501",
    slug: "double-partner-event",
    title: "Боль в спине: разбор случая",
    speakers: [{ name: EVENT_PERSON.name }],
    audience: "doctors",
  }),
};
const PARTNERS = {
  "double-partner": {
    organisation: partner("double-partner", "Фарма Плюс"),
    projects: listOf({
      slug: "double-project",
      title: "Школа кардиологии",
      description: null,
      coverUrl: null,
      stage: "running",
      stageNote: null,
      outputs: ["Школа"],
      investor: { slug: "double-partner", title: "Фарма Плюс", logoUrl: null },
    }),
    experts: listOf(PROJECT_PERSON),
    events: PARTNER_EVENTS,
    "all-experts": listOf(PROJECT_PERSON, EVENT_PERSON),
  },
  "double-partner-events": {
    organisation: partner("double-partner-events", "Верба Мед"),
    projects: listOf(),
    experts: listOf(),
    events: PARTNER_EVENTS,
    "all-experts": listOf(EVENT_PERSON),
  },
};

/**
 * 032 EARS-23, EARS-29, EARS-32 (#5007) — what the partners catalogue reads.
 * `PUT /__partners-catalogue/<state>` switches the list, which the search
 * narrows by name, and `DELETE` drops the connection again (the FAILED state);
 * the event numbers fail on `PUT /__public-partner/fail/event-counts`.
 */
const LISTED_PARTNERS = [
  { ...partner("double-partner", "Фарма Плюс"), projectCount: 1 },
  { ...partner("double-partner-events", "Верба Мед"), projectCount: 0 },
];
const PARTNERS_CATALOGUE = {
  empty: { data: [], total: 0, listTotal: 0, facets: { role: [] } },
  list: {
    data: LISTED_PARTNERS,
    total: 2,
    listTotal: 2,
    facets: { role: [{ value: "investor", label: "Инвестор", count: 2 }] },
  },
};
let partnersCatalogue = null;
const EVENT_COUNTS = {
  counts: LISTED_PARTNERS.map(({ slug }) => ({ slug, eventCount: 1 })),
};

/**
 * 030 EARS-10, 050 EARS-20 (#4824) — the list of the projects catalogue. `PUT
 * /__projects-catalogue/<state>` switches it, and the search narrows it by title
 * and description; `DELETE` drops the connection again (the FAILED state). The
 * reads of the home and of «Подать заявку» are never answered here, so that
 * their spec files can run at once: they ask for `onHome` or for one project.
 */
const LISTED_PROJECTS = [
  {
    ...PARTNERS["double-partner"].projects.data[0],
    description: "Разборы случаев с амбулаторного приёма.",
  },
  {
    slug: "double-project-soon",
    title: "Клуб хирургов",
    description: null,
    coverUrl: null,
    stage: "soon",
    stageNote: "идёт набор команды",
    outputs: ["Курс"],
    investor: null,
  },
];
const PROJECTS_CATALOGUE = {
  empty: {
    data: [],
    total: 0,
    listTotal: 0,
    facets: { stage: [], output: [] },
  },
  list: {
    data: LISTED_PROJECTS,
    total: 2,
    listTotal: 2,
    facets: {
      stage: [
        { value: "running", label: "Проект идёт", count: 1 },
        { value: "soon", label: "Скоро", count: 1 },
      ],
      output: [
        { value: "kurs", label: "Курс", count: 1 },
        { value: "shkola", label: "Школа", count: 1 },
      ],
    },
  },
};
let projectsCatalogue = null;

/** The answer of one read of a partner page, or `null` for any other path. */
function partnerAnswer(pathname, session) {
  if (pathname === "/v1/organisations/event-counts") {
    if (partnerFailures.has("event-counts")) return [500];
    return signedInAnswer(session, EVENT_COUNTS);
  }
  const asked =
    /^\/v1\/(public\/)?organisations\/([\w-]+)(?:\/(projects|experts|events))?$/.exec(
      pathname,
    );
  const reads = asked && PARTNERS[asked[2]];
  if (!reads) return null;
  const [, isPublic, , part] = asked;
  const read = isPublic
    ? (part ?? "organisation")
    : { events: "events", experts: "all-experts" }[part];
  if (!read || (isPublic && read === "events")) return null;
  if (partnerFailures.has(read)) return [500];
  return isPublic ? [200, reads[read]] : signedInAnswer(session, reads[read]);
}

/** A signed-in read refuses a guest, an ended session and one without the role. */
function signedInAnswer(session, body) {
  if (session === null || session === "ended") return [401];
  return session === "no-role" ? [403] : [200, body];
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  if (url.pathname === "/health") return json(res, 200, { status: "ok" });
  const session =
    /(?:^|;\s*)__Host-ds_session=([^;]*)/.exec(req.headers.cookie ?? "")?.[1] ??
    null;
  const signedIn = session !== null && session !== "ended";
  if (url.pathname === "/v1/auth/session") {
    if (session === "unconfirmed") return json(res, 500, { status: 500 });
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
  // #1652 — «Мои события» fails like any unanswered path, except for the
  // session value `my-events`: a doctor with no registrations.
  if (url.pathname === "/v1/me/events" && session === "my-events") {
    return json(res, 200, {
      tab: url.searchParams.get("tab") ?? "upcoming",
      data: [],
      counts: { upcoming: 0, recordings: 0 },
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
  // #4550 — an event that does not exist, as the API answers it.
  if (url.pathname === "/v1/public/events/no-such-event-4550") {
    return json(res, 404, { status: 404 });
  }
  const room = liveRoomAnswer(req.method, url.pathname);
  if (room) return json(res, ...room);
  const expert = publicExpertAnswer(req.method, url.pathname);
  if (expert) return json(res, ...expert);
  const partnerFailing = PARTNER_FAILS.exec(url.pathname);
  if (partnerFailing) {
    if (req.method === "PUT") partnerFailures.add(partnerFailing[1]);
    else partnerFailures.delete(partnerFailing[1]);
    return json(res, 200, { failing: [...partnerFailures] });
  }
  const partnersState = /^\/__partners-catalogue\/(empty|list)$/.exec(
    url.pathname,
  );
  if (partnersState) {
    partnersCatalogue =
      req.method === "PUT" ? PARTNERS_CATALOGUE[partnersState[1]] : null;
    return json(res, 200, {
      state: partnersCatalogue ? partnersState[1] : null,
    });
  }
  if (url.pathname === "/v1/public/organisations" && partnersCatalogue) {
    const word = (url.searchParams.get("q") ?? "").toLowerCase();
    const data = partnersCatalogue.data.filter(({ title }) =>
      title.toLowerCase().includes(word),
    );
    return json(res, 200, { ...partnersCatalogue, data, total: data.length });
  }
  const projectsState = /^\/__projects-catalogue\/(empty|list)$/.exec(
    url.pathname,
  );
  if (projectsState) {
    projectsCatalogue =
      req.method === "PUT" ? PROJECTS_CATALOGUE[projectsState[1]] : null;
    return json(res, 200, {
      state: projectsCatalogue ? projectsState[1] : null,
    });
  }
  if (
    url.pathname === "/v1/public/projects" &&
    projectsCatalogue &&
    !url.searchParams.has("onHome") &&
    url.searchParams.get("limit") !== "1"
  ) {
    const word = (url.searchParams.get("q") ?? "").toLowerCase();
    const data = projectsCatalogue.data.filter(({ title, description }) =>
      `${title} ${description ?? ""}`.toLowerCase().includes(word),
    );
    return json(res, 200, { ...projectsCatalogue, data, total: data.length });
  }
  const answer = partnerAnswer(url.pathname, session);
  if (answer) {
    return json(res, answer[0], answer[1] ?? { status: answer[0] });
  }
  req.socket.destroy();
}).listen(PORT, "127.0.0.1");
