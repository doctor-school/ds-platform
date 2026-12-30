// The image-run lookup (#5127): a `main` commit's images are recorded by the images part
// of its Main candidate run; a hotfix, a PR head and a `main` commit from before that
// workflow have a runtime-images.yml run of their own.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CANDIDATE_WORKFLOW,
  IMAGES_WORKFLOW,
  PROD_MANIFEST_POLICY,
  RECORDED_IMAGE_NAMES,
  RegistryError,
  imagesPart,
  resolveRecordedImages,
} from "./registry.mjs";

const SHA = "a".repeat(40);
const CANDIDATE_URL = "https://github.com/o/r/actions/runs/70";
const IMAGES_URL = "https://github.com/o/r/actions/runs/7";
const candidate = (over = {}) => ({
  databaseId: 70,
  status: "completed",
  conclusion: "success",
  event: "push",
  url: CANDIDATE_URL,
  ...over,
});
const imagesRun = (over = {}) => ({
  ...candidate(),
  databaseId: 7,
  url: IMAGES_URL,
  ...over,
});
const job = (name, conclusion = "success", over = {}) => ({
  name,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
  run_attempt: 1,
  ...over,
});
const BUILT = [
  job("images / plan"),
  job("images / build (api)"),
  job("images / verify (api)"),
  job("images / images"),
];
const MANIFEST = {
  sha: SHA,
  ref: "main",
  images: Object.fromEntries(
    RECORDED_IMAGE_NAMES.map((n) => [
      n,
      `ds-platform.registry.twcstorage.ru/${n}@sha256:${"0".repeat(64)}`,
    ]),
  ),
};

/** Resolves through a fake `gh`: the runs of both workflows and the jobs by run id. */
async function resolve({
  candidates = [],
  jobs = {},
  images = [],
  policy = PROD_MANIFEST_POLICY,
}) {
  const calls = [];
  const resolved = await resolveRecordedImages({
    ...policy,
    sha: SHA,
    tmpDir: "/tmp/x",
    readText: async () => JSON.stringify(MANIFEST),
    gh: async (argv) => {
      calls.push(argv.join(" "));
      if (argv[1] === "list") {
        const list = argv[3] === CANDIDATE_WORKFLOW ? candidates : images;
        return JSON.stringify(list);
      }
      if (argv[0] === "api") {
        const id = argv.at(-3).match(/runs\/(\d+)\/jobs/)[1];
        if (!jobs[id]) throw new Error("HTTP 502");
        return jobs[id].map((j) => JSON.stringify(j)).join("\n");
      }
      return "";
    },
  });
  return { run: resolved.run.databaseId, calls };
}

test("5127: recorded images count while CI or the stage of that run is red or still running", async () => {
  for (const [over, rest] of [
    [{}, []],
    [{ conclusion: "failure" }, [job("ci / core", "failure")]],
    [{ conclusion: "failure" }, [job("stage / suite", "failure")]],
    [{ conclusion: "cancelled" }, [job("ci / core", "cancelled")]],
    [{ status: "in_progress", conclusion: "" }, [job("ci / core", null)]],
  ]) {
    const { run, calls } = await resolve({
      candidates: [candidate(over)],
      jobs: { 70: [...BUILT, ...rest] },
    });
    assert.equal(run, 70, JSON.stringify(over));
    assert.ok(calls.at(-1).startsWith(`run download 70 -n images-${SHA} `));
  }
});

test("5127: a main commit from before that workflow, a hotfix and a dispatch resolve through runtime-images.yml", async () => {
  for (const event of ["push", "workflow_dispatch"])
    assert.equal((await resolve({ images: [imagesRun({ event })] })).run, 7);
  // A commit replaced while its run waited, whose images were then built by hand.
  const { run } = await resolve({
    candidates: [candidate({ conclusion: "cancelled" })],
    jobs: { 70: [] },
    images: [imagesRun({ event: "workflow_dispatch" })],
  });
  assert.equal(run, 7);
});

test("5127: fail closed — the images part is running, failed or never ran", async () => {
  const live = { status: "in_progress", conclusion: "" };
  for (const [over, jobs, expected] of [
    [{ status: "pending", conclusion: "" }, [], /pending; retry/],
    [live, [], /in_progress; retry/],
    // Between two jobs of the part every listed one is complete.
    [live, BUILT.slice(0, 2), /in_progress; retry/],
    // A red CI beside a build under way is no verdict on the images.
    [
      live,
      [
        job("ci / core", "failure"),
        BUILT[0],
        job("images / build (api)", null),
      ],
      /in_progress; retry/,
    ],
    [
      live,
      [
        BUILT[0],
        job("images / build (api)", "failure"),
        job("images / images", "skipped"),
      ],
      /concluded failure: no images recorded/,
    ],
    [
      { conclusion: "cancelled" },
      [BUILT[0], job("images / images", "cancelled")],
      /concluded cancelled: no images recorded/,
    ],
    [{ conclusion: "cancelled" }, [], /concluded cancelled: no images/],
    // Never read as recorded: a run that ended green with no images part.
    [{ conclusion: "success" }, [job("ci / ci")], /no images recorded/],
  ])
    await assert.rejects(
      resolve({ candidates: [candidate(over)], jobs: { 70: jobs } }),
      (err) =>
        err instanceof RegistryError &&
        err.message.includes(CANDIDATE_URL) &&
        expected.test(err.message),
      JSON.stringify([over, jobs.length]),
    );
});

test("5127: unread jobs refuse; they never pass for recorded images or for an older run", async () => {
  await assert.rejects(
    resolve({ candidates: [candidate()], jobs: {}, images: [imagesRun()] }),
    /HTTP 502/,
  );
});

test("5127: a job of CI or of the stage never stands for the images", () => {
  for (const name of ["ci / images", "images", "stage / images / images"])
    assert.notEqual(imagesPart(candidate(), [job(name)]).conclusion, "success");
});

test("5178: on main the build jobs record the images; the skipped record job is no failure", () => {
  const verdictOf = (...jobs) => {
    const { status, conclusion } = imagesPart(
      candidate({ status: "in_progress", conclusion: "" }),
      jobs,
    );
    return [status, conclusion];
  };
  const skipped = [
    job("images / verify", "skipped"),
    job("images / images", "skipped"),
  ];
  const built = ["api", "portal"].map((image) =>
    job(`images / build (${image})`),
  );
  assert.deepEqual(verdictOf(BUILT[0], ...built, ...skipped), [
    "completed",
    "success",
  ]);
  assert.deepEqual(
    verdictOf(
      BUILT[0],
      built[0],
      job("images / build (portal)", "failure"),
      ...skipped,
    ),
    ["completed", "failure"],
  );
  // Nothing was built: a skipped record alone records nothing.
  assert.notEqual(verdictOf(BUILT[0], ...skipped)[1], "success");
});

test("5178: a commit whose images were not needed has none, and images dispatched for it by hand are found", async () => {
  // GitHub lists a skipped matrix job once, with or without its values.
  for (const name of [
    "images / build",
    "images / build (${{ matrix.image }})",
  ]) {
    const jobs = {
      70: [
        job("images / plan"),
        job(name, "skipped"),
        job("images / verify", "skipped"),
        job("images / images", "skipped"),
        job("stage", "skipped"),
        job("ci / core"),
      ],
    };
    for (const over of [{}, { status: "in_progress", conclusion: null }]) {
      const part = imagesPart(candidate(over), jobs[70]);
      assert.equal(part.status, "completed");
      assert.equal(part.conclusion, "without images, none were needed");
    }
    await assert.rejects(
      resolve({ candidates: [candidate()], jobs }),
      /concluded without images, none were needed: no images recorded/,
    );
    const { run } = await resolve({
      candidates: [candidate()],
      jobs,
      images: [imagesRun({ event: "workflow_dispatch" })],
    });
    assert.equal(run, 7);
  }
});

test("5127: a re-run is judged by its newest attempt that reached the images", () => {
  const second = (name, conclusion) =>
    job(name, conclusion, { run_attempt: 2 });
  const part = (over, ...jobs) => {
    const p = imagesPart(candidate(over), jobs);
    return [p.status, p.conclusion];
  };
  // Displaced while it waited: the attempt has no job, the first one's record stands.
  assert.deepEqual(part({ conclusion: "cancelled" }, ...BUILT), [
    "completed",
    "success",
  ]);
  // A later attempt that rebuilt them and failed is the newer word.
  assert.deepEqual(part({}, ...BUILT, second("images / images", "failure")), [
    "completed",
    "failure",
  ]);
  assert.deepEqual(
    part(
      { status: "in_progress", conclusion: "" },
      ...BUILT,
      second("images / plan", "success"),
    ),
    ["in_progress", ""],
  );
});

test("5127: a PR head never needs a Main candidate run; both lists are of the exact SHA", async () => {
  const { run, calls } = await resolve({
    images: [imagesRun({ event: "pull_request" })],
    policy: {
      acceptRefs: ["pr/7", "main"],
      consumer: "slot pr-7",
      mainOnly: false,
      purpose: "stage",
    },
  });
  assert.equal(run, 7);
  const lists = calls.filter((c) => c.startsWith("run list"));
  assert.deepEqual(
    lists.map((c) => c.split(" ").slice(2, 6).join(" ")),
    [CANDIDATE_WORKFLOW, IMAGES_WORKFLOW].map(
      (w) => `--workflow ${w} --commit ${SHA}`,
    ),
  );
});
