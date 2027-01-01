// tools/deploy/ci-gate.test.mjs — unit tests for the deploy pre-flight CI
// provenance filter (Issue #2077). `node --test` (pnpm test:tools).

import test from "node:test";
import assert from "node:assert/strict";

import {
  repoWorkflowSuiteFilter,
  filterCheckRunsToRepoWorkflows,
  classifyDeployCheckRuns,
  ciVerdictProblem,
  DEPLOY_PROD_WORKFLOW_PATH,
  RELEASE_WORKFLOW_PATH,
  REGISTRY_RETENTION_WORKFLOW_PATH,
  RECOVERY_CUSTODY_WORKFLOW_PATH,
  AUTO_DEPLOY_WORKFLOW_PATH,
  PROD_OBSERVE_WORKFLOW_PATH,
  DATA_SECRET_WORKFLOW_PATH,
  ZITADEL_RESTORE_WORKFLOW_PATH,
  RELEASE_DIGEST_WORKFLOW_PATH,
  RELEASE_PUBLIC_POST_WORKFLOW_PATH,
  PNPM_AUDIT_WORKFLOW_PATH,
  NON_CI_WORKFLOW_PATHS,
  fetchDeployCiBoard,
} from "./ci-gate.mjs";

// Suite ids mirror the live board of main a0ddf421 (#2077 recon facts 2/3).
const SUITE_CI = 92749280171;
const SUITE_RELEASE = 92749280166;
const SUITE_DEPENDABOT = 92749348689;

const WORKFLOW_RUNS = [
  {
    id: 34239037573,
    name: "npm_and_yarn in /. for fast-uri - Update #1",
    path: "dynamic/dependabot/dependabot-updates",
    event: "dynamic",
    conclusion: "failure",
    check_suite_id: SUITE_DEPENDABOT,
  },
  {
    id: 34239014209,
    name: "release",
    path: ".github/workflows/release.yml",
    event: "push",
    conclusion: "success",
    check_suite_id: SUITE_RELEASE,
  },
  {
    id: 34239014210,
    name: "CI",
    path: ".github/workflows/ci.yml",
    event: "push",
    conclusion: "success",
    check_suite_id: SUITE_CI,
  },
];

function run(name, suiteId, extra = {}) {
  return {
    name,
    status: "completed",
    conclusion: "success",
    started_at: "2026-09-08T10:00:00Z",
    completed_at: "2026-09-08T10:10:00Z",
    check_suite: { id: suiteId },
    ...extra,
  };
}

const REPO_ROWS = [
  run("ci", SUITE_CI),
  run("core", SUITE_CI),
  run("guards-block", SUITE_CI),
  run("release", SUITE_RELEASE),
];

const DEPENDABOT_ROW = run("Dependabot", SUITE_DEPENDABOT, {
  conclusion: "failure",
});

// -- repoWorkflowSuiteFilter -----------------------------------------------

test("EARS-7: suites of `.github/workflows/*` runs are kept, `dynamic/*` dropped", () => {
  const { keep, dropped } = repoWorkflowSuiteFilter(WORKFLOW_RUNS);
  assert.equal(keep.has(SUITE_CI), true);
  assert.equal(keep.has(SUITE_RELEASE), true);
  assert.equal(keep.has(SUITE_DEPENDABOT), false);
  assert.equal(
    dropped.get(SUITE_DEPENDABOT),
    "dynamic/dependabot/dependabot-updates",
  );
  assert.equal(dropped.size, 1);
});

test("EARS-7.1: a check-run whose suite has no workflow run is KEPT (fail-closed)", () => {
  const rows = [...REPO_ROWS, run("mystery", 999999)];
  const { runs, dropped } = filterCheckRunsToRepoWorkflows(rows, WORKFLOW_RUNS);
  assert.equal(runs.length, rows.length);
  assert.deepEqual(dropped, []);
});

test("EARS-7.2: a flat `check_suite_id` row (the jq projection prod.mjs uses) filters too", () => {
  const flat = (name, suiteId, extra = {}) => {
    const rest = { ...run(name, suiteId, extra) };
    delete rest.check_suite;
    return { ...rest, check_suite_id: suiteId };
  };
  const v = classifyDeployCheckRuns(
    [
      flat("ci", SUITE_CI),
      flat("Dependabot", SUITE_DEPENDABOT, { conclusion: "failure" }),
    ],
    WORKFLOW_RUNS,
  );
  assert.equal(v.state, "green");
  assert.deepEqual(v.dropped, [
    "Dependabot (dynamic/dependabot/dependabot-updates)",
  ]);
});

// -- classifyDeployCheckRuns -----------------------------------------------

test("EARS-1: a failing foreign dynamic-workflow row does not red an otherwise green board", () => {
  const v = classifyDeployCheckRuns(
    [...REPO_ROWS, DEPENDABOT_ROW],
    WORKFLOW_RUNS,
  );
  assert.equal(v.state, "green");
  assert.deepEqual(v.red, []);
  assert.deepEqual(v.pending, []);
  assert.deepEqual(v.dropped, [
    "Dependabot (dynamic/dependabot/dependabot-updates)",
  ]);
  assert.equal(v.count, REPO_ROWS.length);
});

test("EARS-2: a failing repo-workflow row reds the board while the foreign row is still dropped", () => {
  const rows = [
    ...REPO_ROWS.slice(1),
    run("ci", SUITE_CI, { conclusion: "failure" }),
    DEPENDABOT_ROW,
  ];
  const v = classifyDeployCheckRuns(rows, WORKFLOW_RUNS);
  assert.equal(v.state, "red");
  assert.deepEqual(v.red, ["ci=failure"]);
  assert.deepEqual(v.dropped, [
    "Dependabot (dynamic/dependabot/dependabot-updates)",
  ]);
});

test("EARS-3: an in-progress repo-workflow row yields pending", () => {
  const rows = [
    ...REPO_ROWS.slice(1),
    run("ci", SUITE_CI, { status: "in_progress", conclusion: null }),
    DEPENDABOT_ROW,
  ];
  const v = classifyDeployCheckRuns(rows, WORKFLOW_RUNS);
  assert.equal(v.state, "pending");
  assert.deepEqual(v.pending, ["ci"]);
});

test("EARS-4: a failing check-run of unknown provenance still reds the board", () => {
  const rows = [
    ...REPO_ROWS,
    DEPENDABOT_ROW,
    run("mystery", 999999, { conclusion: "failure" }),
  ];
  const v = classifyDeployCheckRuns(rows, WORKFLOW_RUNS);
  assert.equal(v.state, "red");
  assert.deepEqual(v.red, ["mystery=failure"]);
});

test("EARS-5: no check-runs, or a board consisting only of dropped rows, is empty", () => {
  assert.equal(classifyDeployCheckRuns([], WORKFLOW_RUNS).state, "empty");
  const onlyForeign = classifyDeployCheckRuns([DEPENDABOT_ROW], WORKFLOW_RUNS);
  assert.equal(onlyForeign.state, "empty");
  assert.equal(onlyForeign.count, 0);
  assert.deepEqual(onlyForeign.dropped, [
    "Dependabot (dynamic/dependabot/dependabot-updates)",
  ]);
});

test("EARS-6: the latest run per check name wins over a superseded one", () => {
  const rows = [
    ...REPO_ROWS,
    run("ci", SUITE_CI, {
      conclusion: "cancelled",
      started_at: "2026-09-08T09:00:00Z",
      completed_at: "2026-09-08T09:05:00Z",
    }),
  ];
  const v = classifyDeployCheckRuns(rows, WORKFLOW_RUNS);
  assert.equal(v.state, "green");
  assert.deepEqual(v.red, []);
});

test("EARS-6.1: `neutral` and `skipped` stay green conclusions", () => {
  const rows = [
    run("ci", SUITE_CI, { conclusion: "neutral" }),
    run("core", SUITE_CI, { conclusion: "skipped" }),
  ];
  assert.equal(classifyDeployCheckRuns(rows, WORKFLOW_RUNS).state, "green");
});

// -- #3158: the deploy workflow's own runs are not CI ------------------------

const SUITE_DEPLOY = 92749399999;
const DEPLOY_RUN = {
  id: 34239099999,
  name: "Deploy prod",
  path: ".github/workflows/deploy-prod.yml",
  event: "workflow_dispatch",
  conclusion: null,
  check_suite_id: SUITE_DEPLOY,
};

test("3158: check-runs of the deploy workflow's own path are dropped, selected by path", () => {
  const rows = [
    ...REPO_ROWS,
    // The running release's own job (in progress) and an earlier failed attempt
    // on the same SHA: neither is a statement about the code.
    run("preflight", SUITE_DEPLOY, { status: "in_progress", conclusion: null }),
    run("deploy", SUITE_DEPLOY, { conclusion: "failure" }),
  ];
  const v = classifyDeployCheckRuns(rows, [...WORKFLOW_RUNS, DEPLOY_RUN], {
    ignoreWorkflowPaths: [DEPLOY_PROD_WORKFLOW_PATH],
  });
  assert.equal(v.state, "green");
  assert.deepEqual(v.dropped, [
    "preflight (.github/workflows/deploy-prod.yml)",
    "deploy (.github/workflows/deploy-prod.yml)",
  ]);
  assert.equal(DEPLOY_PROD_WORKFLOW_PATH, ".github/workflows/deploy-prod.yml");
});

test("3158: a check named like the deploy job but in a CI suite still counts (names never decide)", () => {
  const rows = [
    ...REPO_ROWS,
    run("deploy", SUITE_CI, { conclusion: "failure" }),
  ];
  const v = classifyDeployCheckRuns(rows, [...WORKFLOW_RUNS, DEPLOY_RUN], {
    ignoreWorkflowPaths: [DEPLOY_PROD_WORKFLOW_PATH],
  });
  assert.equal(v.state, "red");
  assert.deepEqual(v.red, ["deploy=failure"]);
});

test("3158: without the option the deploy workflow's runs still block (default unchanged)", () => {
  const rows = [
    ...REPO_ROWS,
    run("deploy", SUITE_DEPLOY, { conclusion: "failure" }),
  ];
  assert.equal(
    classifyDeployCheckRuns(rows, [...WORKFLOW_RUNS, DEPLOY_RUN]).state,
    "red",
  );
});

// -- #3684: the changesets `release` workflow is not CI ------------------------

const SUITE_RUNTIME_IMAGES = 92749280199;
const RUNTIME_IMAGES_RUN = {
  id: 34239014299,
  name: "runtime-images",
  path: ".github/workflows/runtime-images.yml",
  event: "push",
  conclusion: "failure",
  check_suite_id: SUITE_RUNTIME_IMAGES,
};

test("3684: a red changesets `release` check-run (release.yml) no longer refuses the gate, selected by path", () => {
  const rows = [
    ...REPO_ROWS.filter((r) => r.name !== "release"),
    run("release", SUITE_RELEASE, { conclusion: "failure" }),
  ];
  const v = classifyDeployCheckRuns(rows, WORKFLOW_RUNS, {
    ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
  });
  assert.equal(v.state, "green");
  assert.deepEqual(v.red, []);
  assert.deepEqual(v.dropped, ["release (.github/workflows/release.yml)"]);
  assert.equal(RELEASE_WORKFLOW_PATH, ".github/workflows/release.yml");
});

test("3684: with the non-CI paths ignored, a red `ci` (ci.yml) check-run still refuses", () => {
  const rows = [
    ...REPO_ROWS.filter((r) => r.name !== "ci"),
    run("ci", SUITE_CI, { conclusion: "failure" }),
  ];
  const v = classifyDeployCheckRuns(rows, WORKFLOW_RUNS, {
    ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
  });
  assert.equal(v.state, "red");
  assert.deepEqual(v.red, ["ci=failure"]);
});

test("3684: with the non-CI paths ignored, a red runtime-images.yml check-run still refuses", () => {
  const rows = [
    ...REPO_ROWS,
    run("build", SUITE_RUNTIME_IMAGES, { conclusion: "failure" }),
  ];
  const v = classifyDeployCheckRuns(
    rows,
    [...WORKFLOW_RUNS, RUNTIME_IMAGES_RUN],
    {
      ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
    },
  );
  assert.equal(v.state, "red");
  assert.deepEqual(v.red, ["build=failure"]);
});

const SUITE_RETENTION = 92749280211;
const RETENTION_RUN = {
  id: 34239014311,
  name: "Registry retention",
  path: ".github/workflows/registry-retention.yml",
  event: "workflow_run",
  conclusion: "failure",
  check_suite_id: SUITE_RETENTION,
};
const SUITE_STAGE = 92749280222;
const STAGE_RUN = {
  id: 34239014322,
  name: "Stage",
  path: ".github/workflows/stage.yml",
  event: "workflow_run",
  conclusion: "failure",
  check_suite_id: SUITE_STAGE,
};

test("3684: a red registry-retention.yml check-run no longer refuses the gate, selected by path", () => {
  const rows = [
    ...REPO_ROWS,
    run("prune", SUITE_RETENTION, { conclusion: "failure" }),
  ];
  const v = classifyDeployCheckRuns(rows, [...WORKFLOW_RUNS, RETENTION_RUN], {
    ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
  });
  assert.equal(v.state, "green");
  assert.deepEqual(v.dropped, [
    "release (.github/workflows/release.yml)",
    "prune (.github/workflows/registry-retention.yml)",
  ]);
  assert.equal(
    REGISTRY_RETENTION_WORKFLOW_PATH,
    ".github/workflows/registry-retention.yml",
  );
});

// Live shape of main dbb6f0e82: run 47108931795 tested a274c5165 and failed, but a
// `workflow_run` run attaches to the `main` head of its moment. The SHA's own stage run
// 47111289757 passed, attached to the later head 24e940f36.
test("4761: a stage run attached to this SHA is no verdict on it, red or running — it tested another commit", () => {
  for (const over of [
    { status: "completed", conclusion: "failure" },
    { status: "in_progress", conclusion: null },
  ]) {
    const v = classifyDeployCheckRuns(
      [
        ...REPO_ROWS,
        run("converge", SUITE_STAGE, over),
        run("suite", SUITE_STAGE, { conclusion: "skipped" }),
      ],
      [...WORKFLOW_RUNS, { ...STAGE_RUN, ...over }],
      { ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS },
    );
    assert.deepEqual([v.state, v.red, v.pending], ["green", [], []]);
    assert.ok(v.dropped.includes("converge (.github/workflows/stage.yml)"));
  }
});

test("4761: the event decides, not the path — a stage.yml run of any other event still counts", () => {
  for (const event of ["workflow_dispatch", undefined]) {
    const v = classifyDeployCheckRuns(
      [...REPO_ROWS, run("converge", SUITE_STAGE, { conclusion: "failure" })],
      [...WORKFLOW_RUNS, { ...STAGE_RUN, event }],
      { ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS },
    );
    assert.deepEqual([v.state, v.red], ["red", ["converge=failure"]]);
  }
});

test("4761: the trigger's own run on the main head, running or red, never gates the release it dispatches", () => {
  const SUITE_AUTO = 92749280299;
  for (const over of [
    { status: "in_progress", conclusion: null },
    { conclusion: "failure" },
  ]) {
    const v = classifyDeployCheckRuns(
      [...REPO_ROWS, run("auto-deploy", SUITE_AUTO, over)],
      [
        ...WORKFLOW_RUNS,
        {
          name: "Auto deploy",
          path: AUTO_DEPLOY_WORKFLOW_PATH,
          check_suite_id: SUITE_AUTO,
        },
      ],
      { ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS },
    );
    assert.equal(v.state, "green", JSON.stringify(over));
  }
});

// Live shape of run 42622224249 (#3662): the scheduled custody read of the prod
// boxes, attached to whatever main head was current (release candidate f1255d35a).
const SUITE_CUSTODY = 92749280233;
const CUSTODY_RUN = {
  id: 42622224249,
  name: "Recovery custody",
  path: ".github/workflows/recovery-custody.yml",
  event: "schedule",
  conclusion: "failure",
  check_suite_id: SUITE_CUSTODY,
};

test("3662: a red scheduled recovery-custody.yml check-run does not refuse the gate, selected by path", () => {
  const rows = [
    ...REPO_ROWS,
    run("custody", SUITE_CUSTODY, { conclusion: "failure" }),
  ];
  const v = classifyDeployCheckRuns(rows, [...WORKFLOW_RUNS, CUSTODY_RUN], {
    ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
  });
  assert.equal(v.state, "green");
  assert.deepEqual(v.red, []);
  assert.deepEqual(v.dropped, [
    "release (.github/workflows/release.yml)",
    "custody (.github/workflows/recovery-custody.yml)",
  ]);
  assert.equal(
    RECOVERY_CUSTODY_WORKFLOW_PATH,
    ".github/workflows/recovery-custody.yml",
  );
});

test("4761: a red or running prod read, box operation, release announcement or audit does not gate the release", () => {
  for (const [path, file] of [
    [PROD_OBSERVE_WORKFLOW_PATH, "prod-observe.yml"],
    [DATA_SECRET_WORKFLOW_PATH, "data-secret.yml"],
    [ZITADEL_RESTORE_WORKFLOW_PATH, "zitadel-restore.yml"],
    [RELEASE_DIGEST_WORKFLOW_PATH, "release-digest.yml"],
    [RELEASE_PUBLIC_POST_WORKFLOW_PATH, "release-public-post.yml"],
    [PNPM_AUDIT_WORKFLOW_PATH, "pnpm-audit.yml"],
  ]) {
    assert.equal(path, `.github/workflows/${file}`);
    for (const over of [
      { status: "in_progress", conclusion: null },
      { status: "completed", conclusion: "failure" },
    ]) {
      const v = classifyDeployCheckRuns(
        [...REPO_ROWS, run("op", 5, over)],
        [...WORKFLOW_RUNS, { name: file, path, check_suite_id: 5, ...over }],
        { ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS },
      );
      assert.equal(v.state, "green", `${file} ${JSON.stringify(over)}`);
    }
  }
});

// Live shape of main 35bd72d8f (2026-12-14): its CI run was cancelled while it waited
// in the concurrency group, so it has no check-run at all and the rest of the board is
// green. dded5eb24: the re-run of such a run waits, with no check-run either.
{
  const ci = (over) => ({
    id: 10,
    name: "CI",
    path: ".github/workflows/ci.yml",
    event: "push",
    check_suite_id: 900,
    ...over,
  });
  const images = {
    id: 9,
    name: "Runtime images",
    path: ".github/workflows/runtime-images.yml",
    event: "push",
    status: "completed",
    conclusion: "success",
    check_suite_id: 901,
  };
  const rows = [run("images", 901)];
  const verdict = (checks, ...runs) => {
    const v = classifyDeployCheckRuns(checks, [images, ...runs], {
      ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
    });
    return [v.state, ...v.red, ...v.pending];
  };
  const cancelled = { status: "completed", conclusion: "cancelled" };

  test("4761: a gating run cancelled before any job started is red, not absent", () => {
    assert.deepEqual(verdict(rows, ci(cancelled)), ["red", "CI=cancelled"]);
  });

  test("4761: a gating run that has not ended is pending, whatever its check-runs say", () => {
    for (const status of ["pending", "queued", "in_progress"]) {
      const r = ci({ status, conclusion: null });
      assert.deepEqual(verdict(rows, r), ["pending", "CI"], status);
      // Between two jobs every listed check-run is complete.
      assert.deepEqual(verdict([...rows, run("changes", 900)], r), [
        "pending",
        "CI",
      ]);
    }
  });

  test("4761: a later run of the same workflow on the SHA answers for the cancelled one", () => {
    assert.deepEqual(
      verdict(
        [...rows, run("core", 902)],
        ci(cancelled),
        ci({
          id: 11,
          event: "workflow_dispatch",
          check_suite_id: 902,
          status: "completed",
          conclusion: "success",
        }),
      ),
      ["green"],
    );
  });

  test("4761: a displaced stage run of another SHA, attached to this main head, is no verdict on it", () => {
    for (const over of [cancelled, { status: "pending", conclusion: null }])
      assert.deepEqual(
        verdict(
          rows,
          ci({
            name: "Stage main x",
            path: ".github/workflows/stage.yml",
            event: "workflow_run",
            ...over,
          }),
        ),
        ["green"],
      );
  });
}

// #5127, #5178: images, CI, the two originals and the stage suite of a `main` commit are one
// run, which waits in a group of one waiting run.
{
  const SUITE = 930;
  const candidate = (over) => ({
    id: 20,
    name: "Main candidate",
    path: ".github/workflows/main-candidate.yml",
    event: "push",
    check_suite_id: SUITE,
    status: "completed",
    conclusion: "success",
    ...over,
  });
  // The other gating workflows of the commit ran and are green.
  const other = {
    id: 19,
    name: "PostgreSQL artifact",
    path: ".github/workflows/postgres-artifact.yml",
    event: "push",
    status: "completed",
    conclusion: "success",
    check_suite_id: 931,
  };
  const rows = [run("artifact", 931)];
  const green = [
    run("images / images", SUITE),
    run("ci / ci", SUITE),
    run("public-feed-entry / public-feed-entry (3751)", SUITE),
    run("material-pages / material-pages", SUITE),
    run("stage / suite", SUITE),
    run("stage / slot-gate", SUITE, { conclusion: "skipped" }),
  ];
  const verdict = (checks, over) => {
    const v = classifyDeployCheckRuns(checks, [other, candidate(over)], {
      ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
    });
    return [v.state, ...v.red, ...v.pending];
  };
  const cancelled = { conclusion: "cancelled" };

  test("5127: a commit replaced while its run waited never reads as green", () => {
    assert.deepEqual(verdict(rows, cancelled), [
      "red",
      "Main candidate=cancelled",
    ]);
  });

  test("5127: the stage jobs attach to the commit they tested and count for it", () => {
    assert.deepEqual(verdict([...rows, ...green], {}), ["green"]);
    const red = [
      ...green.filter((r) => r.name !== "stage / suite"),
      run("stage / suite", SUITE, { conclusion: "failure" }),
    ];
    assert.deepEqual(verdict([...rows, ...red], { conclusion: "failure" }), [
      "red",
      "stage / suite=failure",
    ]);
  });

  test("5178: a red or running original inside the candidate run holds the release", () => {
    const originals = green.filter((r) => /^(?:public|material)-/.test(r.name));
    assert.equal(originals.length, 2);
    for (const { name } of originals) {
      const board = (over) => [
        ...rows,
        ...green.filter((r) => r.name !== name),
        run(name, SUITE, over),
      ];
      const failed = board({ conclusion: "failure" });
      assert.deepEqual(verdict(failed, { conclusion: "failure" }), [
        "red",
        `${name}=failure`,
      ]);
      assert.deepEqual(
        verdict(board({ status: "in_progress", conclusion: null }), {
          status: "in_progress",
          conclusion: null,
        }),
        ["pending", "Main candidate", name],
      );
      // A green run dispatched by hand on the same commit answers for nothing in it.
      const file = name.split(" / ")[0];
      const byHand = {
        id: 21,
        name: file,
        path: `.github/workflows/${file}.yml`,
        event: "workflow_dispatch",
        status: "completed",
        conclusion: "success",
        check_suite_id: 932,
      };
      const v = classifyDeployCheckRuns(
        [...failed, run(name.split(" / ")[1], 932)],
        [other, candidate({ conclusion: "failure" }), byHand],
        { ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS },
      );
      assert.deepEqual([v.state, v.red], ["red", [`${name}=failure`]]);
    }
  });

  test("5178: the gate waits for no run of its own of the originals", () => {
    const v = classifyDeployCheckRuns(green, [candidate()], {
      ignoreWorkflowPaths: NON_CI_WORKFLOW_PATHS,
    });
    assert.deepEqual([v.state, v.red, v.pending], ["green", [], []]);
  });

  test("5178: a candidate whose image failed is red, though its CI and originals were skipped", () => {
    const skipped = ["ci", "public-feed-entry", "material-pages", "stage"].map(
      (name) => run(name, SUITE, { conclusion: "skipped" }),
    );
    assert.deepEqual(
      verdict(
        [
          ...rows,
          run("images / build (login)", SUITE, { conclusion: "failure" }),
          ...skipped,
        ],
        { conclusion: "failure" },
      ),
      ["red", "images / build (login)=failure"],
    );
  });

  test("5127: green stage, CI still running: pending until the whole run ends", () => {
    assert.deepEqual(
      verdict([...rows, ...green], { status: "in_progress", conclusion: null }),
      ["pending", "Main candidate"],
    );
  });

  test("5127/3264: a re-run displaced while it waited is red, though the first attempt's successes are still listed", () => {
    // The failed job of attempt 1 has left the listing; the 3264 board of merge-gate.
    for (const conclusion of ["cancelled", "startup_failure"])
      assert.deepEqual(
        verdict([...rows, ...green.slice(0, 1)], { conclusion }),
        ["red", `Main candidate=${conclusion}`],
      );
    // A red check-run already names the cause: the run adds no line of its own.
    assert.deepEqual(
      verdict(
        [...rows, run("ci / core", SUITE, { conclusion: "failure" })],
        cancelled,
      ),
      ["red", "ci / core=failure"],
    );
  });
}

test("3662: the non-CI workflow set is exactly the release, its announcements, bookkeeping, box reads, operations and audit", () => {
  assert.deepEqual(
    [...NON_CI_WORKFLOW_PATHS].sort(),
    [
      DEPLOY_PROD_WORKFLOW_PATH,
      RELEASE_WORKFLOW_PATH,
      REGISTRY_RETENTION_WORKFLOW_PATH,
      RECOVERY_CUSTODY_WORKFLOW_PATH,
      AUTO_DEPLOY_WORKFLOW_PATH,
      PROD_OBSERVE_WORKFLOW_PATH,
      DATA_SECRET_WORKFLOW_PATH,
      ZITADEL_RESTORE_WORKFLOW_PATH,
      RELEASE_DIGEST_WORKFLOW_PATH,
      RELEASE_PUBLIC_POST_WORKFLOW_PATH,
      PNPM_AUDIT_WORKFLOW_PATH,
    ].sort(),
  );
  assert.equal(Object.isFrozen(NON_CI_WORKFLOW_PATHS), true);
});

test("3158: fetchDeployCiBoard reads both boards through the injected gh and parses the lines", () => {
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, ...args].join(" "));
    if (args[2].includes("/check-runs"))
      return `${JSON.stringify({ name: "ci", status: "completed", conclusion: "success", check_suite_id: 1 })}
`;
    return `${JSON.stringify({ name: "CI", path: ".github/workflows/ci.yml", check_suite_id: 1 })}
`;
  };
  const board = fetchDeployCiBoard({
    sha: "a".repeat(40),
    repo: "o/r",
    run: exec,
  });
  assert.equal(board.checkRuns.length, 1);
  assert.equal(board.workflowRuns[0].path, ".github/workflows/ci.yml");
  assert.match(
    calls[0],
    /^gh api --paginate repos\/o\/r\/commits\/a{40}\/check-runs/,
  );
  assert.match(
    calls[1],
    /^gh api --paginate repos\/o\/r\/actions\/runs\?head_sha=a{40}/,
  );
  // What tells a run that never started from one that passed.
  assert.match(
    calls[1],
    /\{id,name,path,event,status,conclusion,check_suite_id\}/,
  );
});

test("3158: fetchDeployCiBoard fails closed when the provenance query fails", () => {
  const exec = (cmd, args) => {
    if (args[2].includes("/check-runs")) return "";
    throw new Error("HTTP 502");
  };
  assert.throws(
    () => fetchDeployCiBoard({ sha: "a".repeat(40), repo: "o/r", run: exec }),
    /workflow runs .*provenance unknown.*HTTP 502/,
  );
});

test("3158: ciVerdictProblem names the refusal per state, null when green", () => {
  const sha = "b".repeat(40);
  assert.equal(ciVerdictProblem({ state: "green", count: 3 }, sha), null);
  assert.match(
    ciVerdictProblem({ state: "empty" }, sha),
    /no repo-owned CI check-runs/,
  );
  assert.match(
    ciVerdictProblem({ state: "pending", pending: ["ci"] }, sha),
    /CI still running for bbbbbbbbbbbb: ci/,
  );
  assert.match(
    ciVerdictProblem({ state: "red", red: ["ci=failure"] }, sha),
    /CI is RED for bbbbbbbbbbbb: ci=failure/,
  );
});
