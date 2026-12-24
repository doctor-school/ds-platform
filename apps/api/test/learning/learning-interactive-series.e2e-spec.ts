import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  admin,
  bootHarness,
  buildCourse,
  call,
  doctor,
  eventId,
  publish,
  setRules,
  VIDEO_SEC,
  type BuiltCourse,
  type Harness,
  type Problem,
  type Reply,
} from "./harness.js";
import { mediaFile } from "../setup/media-files.js";

// 024 EARS-35, EARS-36, EARS-37, EARS-38, EARS-43 (V-18, #4517) — the
// interactive series over the API: the step write (server part ids, registry
// experts, the 2…4 option bounds), the part-source endpoint, the publish
// items, the option-removal refusal, the per-part facts with the clamp
// anchored per part, and the doctor's step read for the website and the app.

const INTRO_SEC = 20;
const BRANCH_SEC = 40;

interface StoredPart {
  partId: string;
  provider: string | null;
  embedRef: string | null;
  durationSec: number | null;
}
interface SeriesStep {
  id: string;
  version: number;
  payload: {
    intro: StoredPart;
    choice: { heading: string; prompt: string };
    options: (StoredPart & { expertId: string; approach: string })[];
  };
  /** EARS-42 — the series parts a doctor holds a fact on. */
  playedPartIds: string[] | null;
}
interface PartRead {
  partId: string;
  provider: string;
  embedRef: string;
  durationSec: number;
  positionSec: number;
  watchedPercent: number;
}
interface SeriesRead {
  reader: string;
  step: { state: { status: string }; completionSentence: string };
  body: {
    type: string;
    intro: PartRead;
    choice: { heading: string; prompt: string };
    options: (PartRead & {
      approach: string;
      chosen: boolean;
      expert: { id: string; name: string | null; photo: { url: string; alt: string } | null };
    })[];
    firstChosenPartId: string | null;
    done: boolean;
  };
}
interface FactReply {
  outcome: "recorded" | "duplicate" | "not-recorded";
  progress: { partId?: string; positionSec: number; watchedPercent: number } | null;
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — the interactive series (e2e)",
  () => {
    let h: Harness;

    beforeAll(async () => {
      h = await bootHarness();
    });

    afterAll(async () => {
      await h?.close();
    });

    /** A registry expert: published with a photo unless told otherwise. */
    const expert = async (
      opts: { photo?: boolean; status?: "draft" | "published" | "retired" } = {},
    ): Promise<{ id: string; name: string }> => {
      const suffix = randomUUID().slice(0, 8);
      const id = randomUUID();
      await h.pool.query(
        // A retired expert carries its `deleted_at` (012: retired iff deleted).
        `INSERT INTO experts (id, slug, family_name, given_name, status, photo_file_id, first_published_at, deleted_at)
         VALUES ($1, $2, 'Мнение', $3, $4::taxonomy_status, $5, now(), CASE WHEN $4 = 'retired' THEN now() END)`,
        [
          id,
          `series-exp-${suffix}`,
          `Эксперт ${suffix}`,
          opts.status ?? "published",
          opts.photo === false ? null : await mediaFile(h.pool, "expert_photo", `experts/${id}.webp`),
        ],
      );
      return { id, name: `Мнение Эксперт ${suffix}` };
    };

    const ok = <T>(r: Reply<T>, status = 200): T => {
      expect(r.status, JSON.stringify(r.body)).toBe(status);
      return r.body;
    };

    const createSeries = (lessonId: string, expertIds: string[]) =>
      admin<SeriesStep & Problem>(h, "POST", "/steps", {
        payload: {
          lessonId,
          type: "interactive-series",
          title: "Частичный разрыв ПКС: две тактики",
          durationMin: 3,
          payload: {
            choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
            options: expertIds.map((expertId, i) => ({
              expertId,
              approach: `Подход ${i + 1}`,
            })),
          },
        },
      });

    const getStep = async (stepId: string, lessonId: string) => {
      const lesson = await admin<{ steps: SeriesStep[] }>(h, "GET", `/lessons/${lessonId}`);
      return lesson.body.steps.find((s) => s.id === stepId)!;
    };

    const setSource = async (
      step: { id: string; version: number },
      partId: string,
      durationSec: number,
    ): Promise<Reply<SeriesStep & Problem>> =>
      admin<SeriesStep & Problem>(h, "PUT", `/steps/${step.id}/parts/${partId}/source`, {
        payload: { provider: "youtube", embedRef: "dQw4w9WgXcQ", durationSec },
        ifMatch: `W/"${step.version}"`,
      });

    const patchSeries = (
      step: SeriesStep,
      options: { partId?: string; expertId: string; approach: string }[],
    ) =>
      admin<SeriesStep & Problem>(h, "PATCH", `/steps/${step.id}`, {
        payload: {
          payload: {
            intro: { partId: step.payload.intro.partId },
            choice: step.payload.choice,
            options,
          },
        },
        ifMatch: `W/"${step.version}"`,
      });

    const keep = (step: SeriesStep) =>
      step.payload.options.map((o) => ({
        partId: o.partId,
        expertId: o.expertId,
        approach: o.approach,
      }));

    /** Put the series second in its lesson: [video, series, download, test]. */
    const placeSecond = async (c: BuiltCourse, seriesId: string) => {
      const lesson = await admin(h, "GET", `/lessons/${c.lessonId}`);
      ok(
        await admin(h, "PUT", `/lessons/${c.lessonId}/step-order`, {
          payload: { stepIds: [c.videoId, seriesId, c.downloadId, c.testId] },
          ifMatch: lesson.etag!,
        }),
      );
    };

    /** A whole series: every source set, second in its lesson; published unless told otherwise. */
    const seriesCourse = async (
      opts: { options?: number; publish?: boolean } = {},
    ): Promise<{ c: BuiltCourse; step: SeriesStep; experts: { id: string; name: string }[] }> => {
      const c = await buildCourse(h, { publish: false });
      const experts = [];
      for (let i = 0; i < (opts.options ?? 2); i += 1) experts.push(await expert());
      let step = ok(await createSeries(c.lessonId, experts.map((e) => e.id)), 201);
      step = ok(await setSource(step, step.payload.intro.partId, INTRO_SEC));
      for (const o of step.payload.options)
        step = ok(await setSource(step, o.partId, BRANCH_SEC));
      await placeSecond(c, step.id);
      if (opts.publish !== false) await publish(h, c);
      return { c, step, experts };
    };

    const stepCount = async (lessonId: string) =>
      (await admin<{ steps: unknown[] }>(h, "GET", `/lessons/${lessonId}`)).body.steps.length;

    const fact = (headers: Record<string, string>, body: Record<string, unknown>) =>
      call<FactReply & Problem>(h, "POST", "/me/learning/facts", headers, {
        eventId: eventId(),
        source: "web",
        ...body,
      });
    const choose = (headers: Record<string, string>, stepId: string, partId: string) =>
      fact(headers, { stepId, kind: "branch-chosen", data: { partId } });
    const at = (
      headers: Record<string, string>,
      stepId: string,
      positionSec: number,
      partId?: string,
    ) =>
      fact(headers, {
        stepId,
        kind: "position",
        data: { positionSec, ...(partId ? { partId } : {}) },
      });

    /** Watch the lesson's video to its end so the series (second) opens. */
    const watchVideo = async (headers: Record<string, string>, c: BuiltCourse) => {
      ok(await at(headers, c.videoId, VIDEO_SEC));
      h.advanceClock(VIDEO_SEC);
      expect(ok(await at(headers, c.videoId, VIDEO_SEC)).progress?.watchedPercent).toBe(100);
    };

    // ── The write (EARS-35) ────────────────────────────────────────────────

    it("024 EARS-35: a series with one option or with five, or naming an unknown or retired expert, is refused with a field error and nothing changes", async () => {
      const c = await buildCourse(h, { publish: false });
      const before = await stepCount(c.lessonId);
      const e = await expert();
      const many = [];
      for (let i = 0; i < 5; i += 1) many.push((await expert()).id);
      for (const ids of [[e.id], many]) {
        const r = await createSeries(c.lessonId, ids);
        expect(r.status).toBe(400);
        expect(r.body.errorCode).toBe("VALIDATION_FAILED");
        expect(r.body.errors?.map((i) => i.path)).toContain("payload.options");
      }
      const retired = await expert({ status: "retired" });
      const draft = await expert({ status: "draft" });
      for (const bad of [randomUUID(), retired.id, draft.id]) {
        const r = await createSeries(c.lessonId, [e.id, bad]);
        expect(r.status).toBe(400);
        expect(r.body.errors).toEqual([
          { path: "payload.options.1.expertId", message: expect.any(String) },
        ]);
      }
      expect(await stepCount(c.lessonId)).toBe(before);
    });

    it("024 EARS-35: the server generates every part id and a payload write keeps them and their sources; the stored payload holds no expert name, photo or media key", async () => {
      const c = await buildCourse(h, { publish: false });
      const [a, b] = [await expert(), await expert()];
      let step = ok(await createSeries(c.lessonId, [a.id, b.id]), 201);
      const ids = [step.payload.intro.partId, ...step.payload.options.map((o) => o.partId)];
      expect(new Set(ids).size).toBe(3);
      expect(step.payload.intro).toEqual({
        partId: ids[0],
        provider: null,
        embedRef: null,
        durationSec: null,
      });
      step = ok(await setSource(step, step.payload.options[0]!.partId, BRANCH_SEC));
      // A part id not of this step is a field error; a part-source call on one is 404.
      const foreign = await patchSeries(step, [
        { partId: randomUUID(), expertId: a.id, approach: "А" },
        { partId: step.payload.options[1]!.partId, expertId: b.id, approach: "Б" },
      ]);
      expect(foreign.status).toBe(400);
      expect(foreign.body.errors?.[0]?.path).toBe("payload.options.0.partId");
      expect((await setSource(step, randomUUID(), 10)).status).toBe(404);
      // The write carries no source, so a payload write never clears one.
      step = ok(
        await patchSeries(step, [
          { partId: step.payload.options[1]!.partId, expertId: b.id, approach: "Новый подход" },
          { partId: step.payload.options[0]!.partId, expertId: a.id, approach: "Подход 1" },
        ]),
      );
      expect(step.payload.options.map((o) => o.partId)).toEqual([ids[2], ids[1]]);
      expect(step.payload.options[1]).toMatchObject({
        partId: ids[1],
        provider: "youtube",
        durationSec: BRANCH_SEC,
      });
      const { rows } = await h.pool.query<{ payload: unknown }>(
        "SELECT payload FROM learning_steps WHERE id = $1",
        [step.id],
      );
      const stored = JSON.stringify(rows[0]!.payload);
      expect(stored).not.toContain(a.name);
      expect(stored).not.toContain("experts/");
      expect(stored).not.toContain("photo");
    });

    it("024 EARS-35: a series with no fact on an unpublished lesson adds and removes options freely", async () => {
      const { c, step } = await seriesCourse({ options: 3, publish: false });
      let s = ok(await patchSeries(step, keep(step).slice(0, 2)));
      expect(s.payload.options).toHaveLength(2);
      const added = await expert();
      s = ok(await patchSeries(s, [...keep(s), { expertId: added.id, approach: "Третий" }]));
      expect(s.payload.options).toHaveLength(3);
      expect(s.payload.options[2]!.provider).toBeNull();
      const read = await getStep(s.id, c.lessonId);
      expect(read.payload.options).toHaveLength(3);
      expect(read.playedPartIds).toEqual([]);
    });

    // ── Publish (EARS-36) ──────────────────────────────────────────────────

    it("024 EARS-36: publishing a series lesson is refused naming each missing item, and accepted whole", async () => {
      const c = await buildCourse(h, { publish: false });
      const withPhoto = await expert();
      const noPhoto = await expert({ photo: false });
      let step = ok(await createSeries(c.lessonId, [withPhoto.id, noPhoto.id]), 201);
      step = ok(await setSource(step, step.payload.options[0]!.partId, BRANCH_SEC));
      await placeSecond(c, step.id);
      const tryPublish = async () => {
        const lesson = await admin(h, "GET", `/lessons/${c.lessonId}`);
        return admin<Problem>(h, "POST", `/lessons/${c.lessonId}/publish`, {
          ifMatch: lesson.etag!,
        });
      };
      const refused = await tryPublish();
      expect(refused.status).toBe(409);
      expect(refused.body.errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      expect(refused.body.errors?.map((i) => i.path).sort()).toEqual([
        "steps.1.payload.intro.source",
        "steps.1.payload.options.1.expertId",
        "steps.1.payload.options.1.source",
      ]);
      step = ok(await setSource(step, step.payload.intro.partId, INTRO_SEC));
      step = ok(await setSource(step, step.payload.options[1]!.partId, BRANCH_SEC));
      // An option's expert no longer published is a missing item too.
      await h.pool.query("UPDATE experts SET status = 'draft' WHERE id = $1", [withPhoto.id]);
      const unpublished = await tryPublish();
      expect(unpublished.body.errors?.map((i) => i.path).sort()).toEqual([
        "steps.1.payload.options.0.expertId",
        "steps.1.payload.options.1.expertId",
      ]);
      await h.pool.query("UPDATE experts SET status = 'published' WHERE id = $1", [withPhoto.id]);
      await h.pool.query("UPDATE experts SET photo_file_id = $2 WHERE id = $1", [
        noPhoto.id,
        await mediaFile(h.pool, "expert_photo", `experts/${noPhoto.id}.webp`),
      ]);
      expect((await tryPublish()).status).toBe(200);
    });

    // ── Option removal (EARS-35) ───────────────────────────────────────────

    it("024 EARS-35: removing an option of a published series is 409 LEARNING_SERIES_OPTION_REMOVAL_REFUSED and adding one 409 INVALID_TRANSITION, with nothing changed; its approach, expert and branch source stay editable", async () => {
      const { c, step } = await seriesCourse({ options: 3 });
      const removed = await patchSeries(step, keep(step).slice(0, 2));
      expect(removed.status).toBe(409);
      expect(removed.body.errorCode).toBe("LEARNING_SERIES_OPTION_REMOVAL_REFUSED");
      expect(removed.body.errors).toEqual([
        { path: "payload.options", message: expect.stringContaining(step.payload.options[2]!.partId) },
      ]);
      const unchanged = await getStep(step.id, c.lessonId);
      expect(unchanged.version).toBe(step.version);
      expect(unchanged.payload.options).toHaveLength(3);
      // A live lesson never carries a half-filled option: adding one is refused.
      const added = await patchSeries(step, [...keep(step), { expertId: (await expert()).id, approach: "Четвёртый" }]);
      expect(added.status).toBe(409);
      expect(added.body.errorCode).toBe("INVALID_TRANSITION");
      expect((await getStep(step.id, c.lessonId)).payload.options).toHaveLength(3);
      // The step's own fields stay read-only on a published lesson.
      const title = await admin<Problem>(h, "PATCH", `/steps/${step.id}`, {
        payload: { title: "Другое" },
        ifMatch: `W/"${step.version}"`,
      });
      expect(title.status).toBe(409);
      expect(title.body.errorCode).toBe("INVALID_TRANSITION");
      const other = await expert();
      const options = keep(step);
      options[0] = { ...options[0]!, expertId: other.id, approach: "Изменённый подход" };
      let s = ok(await patchSeries(step, options));
      expect(s.payload.options[0]).toMatchObject({ expertId: other.id, approach: "Изменённый подход" });
      s = ok(await setSource(s, s.payload.options[0]!.partId, BRANCH_SEC + 5));
      expect(s.payload.options[0]!.durationSec).toBe(BRANCH_SEC + 5);
    });

    it("024 EARS-35/36: on a published series an option switched to an expert that is not publishable — unpublished, retired or without a photo — is refused with a field error naming that expert, nothing changed", async () => {
      const { c, step } = await seriesCourse();
      const bad = [
        await expert({ status: "draft" }),
        await expert({ status: "retired" }),
        await expert({ photo: false }),
      ];
      for (const e of bad) {
        const options = keep(step);
        options[1] = { ...options[1]!, expertId: e.id };
        const r = await patchSeries(step, options);
        expect(r.status, JSON.stringify(r.body)).toBe(400);
        expect(r.body.errorCode).toBe("VALIDATION_FAILED");
        expect(r.body.errors).toEqual([
          { path: "payload.options.1.expertId", message: expect.stringContaining(e.name) },
        ]);
      }
      const unchanged = await getStep(step.id, c.lessonId);
      expect(unchanged.version).toBe(step.version);
      expect(unchanged.payload.options.map((o) => o.expertId)).toEqual(step.payload.options.map((o) => o.expertId));
    });

    it("024 EARS-35/42: on a published series the choice heading, its prompt line and the intro's video source stay editable", async () => {
      const { step } = await seriesCourse();
      let s = ok(
        await admin<SeriesStep & Problem>(h, "PATCH", `/steps/${step.id}`, {
          payload: {
            payload: {
              intro: { partId: step.payload.intro.partId },
              choice: { heading: "Кто прав в этом случае?", prompt: "Два врача — две тактики" },
              options: keep(step),
            },
          },
          ifMatch: `W/"${step.version}"`,
        }),
      );
      expect(s.payload.choice).toEqual({ heading: "Кто прав в этом случае?", prompt: "Два врача — две тактики" });
      s = ok(await setSource(s, s.payload.intro.partId, INTRO_SEC + 7));
      expect(s.payload.intro.durationSec).toBe(INTRO_SEC + 7);
    });

    it("024 EARS-35: on an unpublished lesson an option a doctor holds a fact on is read as played and refused removal; an unplayed one is removed", async () => {
      const { c, step } = await seriesCourse({ options: 3 });
      const d = await doctor(h);
      await watchVideo(d.headers, c);
      ok(await choose(d.headers, step.id, step.payload.options[0]!.partId));
      const lesson = await admin(h, "GET", `/lessons/${c.lessonId}`);
      ok(await admin(h, "POST", `/lessons/${c.lessonId}/unpublish`, { ifMatch: lesson.etag! }));
      expect((await getStep(step.id, c.lessonId)).playedPartIds).toEqual([step.payload.options[0]!.partId]);
      const played = await patchSeries(step, keep(step).slice(1));
      expect(played.status).toBe(409);
      expect(played.body.errorCode).toBe("LEARNING_SERIES_OPTION_REMOVAL_REFUSED");
      expect(played.body.errors?.[0]?.message).toContain(step.payload.options[0]!.partId);
      expect((await getStep(step.id, c.lessonId)).payload.options).toHaveLength(3);
      const s = ok(await patchSeries(step, keep(step).slice(0, 2)));
      expect(s.payload.options.map((o) => o.partId)).toEqual(
        step.payload.options.slice(0, 2).map((o) => o.partId),
      );
    });

    // ── Facts (EARS-37, EARS-38) ───────────────────────────────────────────

    it("024 EARS-37: a foreign part, a chosen intro and a position on an unchosen branch are 422 LEARNING_SERIES_PART_INVALID with nothing stored; a locked series is 403", async () => {
      const { c, step } = await seriesCourse();
      const d = await doctor(h);
      const [b1] = step.payload.options;
      const lockedChoice = await choose(d.headers, step.id, b1!.partId);
      expect(lockedChoice.status).toBe(403);
      expect(lockedChoice.body.errorCode).toBe("LEARNING_STEP_LOCKED");
      await watchVideo(d.headers, c);
      for (const refused of [
        await choose(d.headers, step.id, randomUUID()),
        await choose(d.headers, step.id, step.payload.intro.partId),
        await at(d.headers, step.id, 5, b1!.partId),
        await at(d.headers, step.id, 5, randomUUID()),
      ]) {
        expect(refused.status).toBe(422);
        expect(refused.body.errorCode).toBe("LEARNING_SERIES_PART_INVALID");
      }
      // A series position names its part; another type's position names none.
      expect((await at(d.headers, step.id, 5)).status).toBe(400);
      expect((await at(d.headers, c.videoId, 5, b1!.partId)).status).toBe(400);
      const { rows } = await h.pool.query(
        "SELECT 1 FROM learning_facts WHERE person_id = $1 AND step_id = $2",
        [d.personId, step.id],
      );
      expect(rows).toHaveLength(0);
    });

    it("024 EARS-10/37: a choice and a position read for one doctor are refused under another's session with nothing stored, and taken under that doctor's own", async () => {
      const { c, step } = await seriesCourse();
      const [a, b] = [await doctor(h), await doctor(h)];
      for (const d of [a, b]) await watchVideo(d.headers, c);
      const { reader } = ok(
        await call<SeriesRead>(h, "GET", `/me/learning/steps/${step.id}`, a.headers),
      );
      const facts = [
        { kind: "branch-chosen", data: { partId: step.payload.options[0]!.partId } },
        { kind: "position", data: { positionSec: 5, partId: step.payload.intro.partId } },
      ];
      for (const f of facts) {
        const refused = await fact(b.headers, { stepId: step.id, reader, ...f });
        expect(refused.status, JSON.stringify(refused.body)).toBe(409);
        expect(refused.body.errorCode).toBe("LEARNING_READER_CHANGED");
      }
      const stored = await h.pool.query(
        "SELECT 1 FROM learning_facts WHERE person_id = $1 AND step_id = $2",
        [b.personId, step.id],
      );
      expect(stored.rowCount).toBe(0);
      for (const f of facts) ok(await fact(a.headers, { stepId: step.id, reader, ...f }));
    });

    it("024 EARS-37/38: a chosen branch takes positions answered with its part's progress, the clamp anchored per part, and watched to its end counts the step", async () => {
      const { c, step } = await seriesCourse();
      const d = await doctor(h);
      await watchVideo(d.headers, c);
      const [b1, b2] = step.payload.options;
      const chosen = ok(await choose(d.headers, step.id, b1!.partId));
      expect(chosen).toMatchObject({ outcome: "recorded", progress: null });
      // The first report on a part gets the slack only (30 s).
      const first = ok(await at(d.headers, step.id, BRANCH_SEC, b1!.partId));
      expect(first.progress).toEqual({ partId: b1!.partId, positionSec: 30, watchedPercent: 75 });
      h.advanceClock(5);
      // The intro's allowance is anchored on its own first report, not the branch's.
      const intro = ok(await at(d.headers, step.id, INTRO_SEC + 15, step.payload.intro.partId));
      expect(intro.progress).toMatchObject({ partId: step.payload.intro.partId, positionSec: INTRO_SEC });
      let read = ok(
        await call<SeriesRead>(h, "GET", `/me/learning/steps/${step.id}`, d.headers),
      );
      expect(read.body.done).toBe(false);
      expect(read.step.state.status).not.toBe("done");
      const end = ok(await at(d.headers, step.id, BRANCH_SEC, b1!.partId));
      expect(end.progress).toEqual({ partId: b1!.partId, positionSec: BRANCH_SEC, watchedPercent: 100 });
      ok(await choose(d.headers, step.id, b2!.partId));
      read = ok(await call<SeriesRead>(h, "GET", `/me/learning/steps/${step.id}`, d.headers));
      expect(read.body.done).toBe(true);
      expect(read.step.state.status).toBe("done");
      expect(read.step.completionSentence).toBe(
        "Шаг засчитывается, когда одно из мнений досмотрено до конца",
      );
      expect(read.body.firstChosenPartId).toBe(b1!.partId);
      expect(read.body.options.map((o) => [o.chosen, o.positionSec, o.watchedPercent])).toEqual([
        [true, BRANCH_SEC, 100],
        [true, 0, 0],
      ]);
    });

    // ── The step read (EARS-43) ────────────────────────────────────────────

    it("024 EARS-21/37: WHILE repeat is off a finished series records its other branch to the end; played again it answers «not-recorded» with the stored progress; the part checks stay", async () => {
      const { c, step } = await seriesCourse();
      const [a, b] = step.payload.options.map((o) => o.partId) as [string, string];
      ok(
        await setRules(h, "lesson", c.lessonId, {
          "repeat.allowed": false,
          "completion.lesson": { condition: "viewed", step: step.id },
        }),
      );
      const d = await doctor(h);
      const stored = async () =>
        (
          await h.pool.query("SELECT 1 FROM learning_facts WHERE person_id = $1 AND step_id = $2", [
            d.personId,
            step.id,
          ])
        ).rows.length;
      await watchVideo(d.headers, c);
      ok(await choose(d.headers, step.id, a));
      ok(await at(d.headers, step.id, 1, a));
      h.advanceClock(BRANCH_SEC);
      ok(await at(d.headers, step.id, BRANCH_SEC, a));

      // Not chosen yet: refused as on a first pass. The other opinion is one.
      const early = await at(d.headers, step.id, 5, b);
      expect(early.status).toBe(422);
      expect(early.body.errorCode).toBe("LEARNING_SERIES_PART_INVALID");
      expect(ok(await choose(d.headers, step.id, b)).outcome).toBe("recorded");
      expect(ok(await at(d.headers, step.id, 5, b))).toMatchObject({
        outcome: "recorded",
        progress: { partId: b, positionSec: 5 },
      });
      h.advanceClock(BRANCH_SEC);
      expect(ok(await at(d.headers, step.id, BRANCH_SEC, b))).toMatchObject({
        outcome: "recorded",
        progress: { partId: b, positionSec: BRANCH_SEC, watchedPercent: 100 },
      });

      const before = await stored();
      expect(ok(await choose(d.headers, step.id, b))).toEqual({
        outcome: "not-recorded",
        changed: [],
        progress: null,
      });
      expect(ok(await at(d.headers, step.id, 5, b))).toEqual({
        outcome: "not-recorded",
        changed: [],
        progress: { partId: b, positionSec: BRANCH_SEC, watchedPercent: 100 },
      });
      expect((await at(d.headers, step.id, 5, randomUUID())).status).toBe(422);
      expect(await stored()).toBe(before);
    });

    it("024 EARS-43: the step read carries every part, each option's expert from the registry with a signed photo, and the path node no part; a guest is 401", async () => {
      const { c, step, experts } = await seriesCourse();
      expect((await call(h, "GET", `/me/learning/steps/${step.id}`)).status).toBe(401);
      const d = await doctor(h);
      const locked = await call<Problem>(h, "GET", `/me/learning/steps/${step.id}`, d.headers);
      expect(locked.status).toBe(403);
      expect(locked.body.errorCode).toBe("LEARNING_STEP_LOCKED");
      await watchVideo(d.headers, c);
      // A later photo-less expert reads with a null photo; the name comes from the record.
      await h.pool.query("UPDATE experts SET photo_file_id = NULL WHERE id = $1", [experts[1]!.id]);
      const read = ok(await call<SeriesRead>(h, "GET", `/me/learning/steps/${step.id}`, d.headers));
      expect(read.body).toMatchObject({
        type: "interactive-series",
        intro: {
          partId: step.payload.intro.partId,
          provider: "youtube",
          embedRef: "dQw4w9WgXcQ",
          durationSec: INTRO_SEC,
          positionSec: 0,
          watchedPercent: 0,
        },
        choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
        firstChosenPartId: null,
        done: false,
      });
      const [o1, o2] = read.body.options;
      expect(o1).toMatchObject({
        partId: step.payload.options[0]!.partId,
        durationSec: BRANCH_SEC,
        approach: "Подход 1",
        chosen: false,
        expert: { id: experts[0]!.id, name: experts[0]!.name, photo: { alt: experts[0]!.name } },
      });
      expect(typeof o1!.expert.photo?.url).toBe("string");
      expect(o2!.expert).toEqual({ id: experts[1]!.id, name: experts[1]!.name, photo: null });
      // An editorially removed expert reads with neither name nor photo.
      await h.pool.query(
        "UPDATE experts SET status = 'retired', deleted_at = now(), content_removed_at = now(), family_name = NULL, given_name = NULL WHERE id = $1",
        [experts[1]!.id],
      );
      const removed = ok(await call<SeriesRead>(h, "GET", `/me/learning/steps/${step.id}`, d.headers));
      expect(removed.body.options[1]!.expert).toEqual({ id: experts[1]!.id, name: null, photo: null });
      const path = ok(
        await call<{ modules: { lessons: { steps: Record<string, unknown>[] }[] }[] }>(
          h,
          "GET",
          `/learning/courses/${c.courseSlug}/path`,
          d.headers,
        ),
      );
      const node = path.modules[0]!.lessons[0]!.steps.find((s) => s["id"] === step.id)!;
      expect(node).toMatchObject({ type: "interactive-series", durationMin: 3 });
      expect(Object.keys(node)).not.toContain("intro");
      expect(Object.keys(node)).not.toContain("options");
    });

    it("024 EARS-43: a retired expert reads with neither name nor photo, still neither once restored as a draft, and with both again once published", async () => {
      const { c, step, experts } = await seriesCourse();
      const d = await doctor(h);
      await watchVideo(d.headers, c);
      const [leaving, staying] = experts;
      const optionExperts = async () =>
        ok(
          await call<SeriesRead>(h, "GET", `/me/learning/steps/${step.id}`, d.headers),
        ).body.options.map((o) => ({
          id: o.expert.id,
          name: o.expert.name,
          photoAlt: o.expert.photo?.alt ?? null,
        }));
      const shown = (e: { id: string; name: string }) => ({ id: e.id, name: e.name, photoAlt: e.name });
      const hidden = { id: leaving!.id, name: null, photoAlt: null };
      expect(await optionExperts()).toEqual([shown(leaving!), shown(staying!)]);
      for (const [status, deletedAt, expected] of [
        ["retired", "now()", hidden],
        ["draft", "NULL", hidden],
        ["published", "NULL", shown(leaving!)],
      ] as const) {
        await h.pool.query(
          `UPDATE experts SET status = '${status}', deleted_at = ${deletedAt} WHERE id = $1`,
          [leaving!.id],
        );
        expect(await optionExperts(), status).toEqual([expected, shown(staying!)]);
      }
    });
  },
);
