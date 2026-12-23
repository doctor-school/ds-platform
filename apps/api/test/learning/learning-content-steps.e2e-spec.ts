import { randomUUID } from "node:crypto";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  FakeObjectStorage,
  OBJECT_STORAGE,
  type PutObjectInput,
  type StoredObject,
} from "../../src/storage/index.js";
import { MediaCleanupService } from "../../src/taxonomy/media/media-cleanup.service.js";
import { UploadReconcileService } from "../../src/taxonomy/media/upload-reconcile.service.js";
import { adminHeaders } from "../setup/admin-session.js";
import {
  admin,
  bootHarness,
  buildCourse,
  call,
  DEVICE,
  doctor,
  eventId,
  multipartFile,
  publish,
  setRules,
  staffSession,
  type BuiltCourse,
  type Harness,
  type Problem,
  type Reply,
} from "./harness.js";

// 024 EARS-2, EARS-10, EARS-28, EARS-31 (#4013) — the microlearning and
// clinical-case steps over the API: the staff writes with their server ids, the
// card illustration, the facts each step takes and refuses, and the earned
// completion an edit keeps.

const MB = 1024 * 1024;
const PNG = Buffer.from("\x89PNG\r\n\x1a\n card illustration", "latin1");

/** The in-memory store, remembering every key it was asked to hold. */
class CountingStorage extends FakeObjectStorage {
  readonly keys: string[] = [];
  override put(input: PutObjectInput): Promise<StoredObject> {
    this.keys.push(input.key);
    return super.put(input);
  }
}

interface Card {
  cardId: string;
  title: string;
  text: string;
  image: { alt: string } | null;
}
interface Stage {
  stageId: string;
  text: string;
  question: {
    prompt: string;
    options: { optionId: string; label: string }[];
  } | null;
}
interface StepAdmin<P = Record<string, unknown>> {
  id: string;
  version: number;
  payload: P;
}
type Cards = StepAdmin<{ cards: Card[] }>;
type Case = StepAdmin<{ stages: Stage[] }>;

interface StepRead<B = Record<string, unknown>> {
  reader: string;
  step: { state: { status: string }; completionSentence: string };
  body: B;
  nextStepId: string | null;
}
type CardsBody = {
  cards: {
    cardId: string;
    image: { url: string; alt: string } | null;
    viewed: boolean;
  }[];
};
type CaseBody = {
  stages: {
    stageId: string;
    question: { answerOptionId: string | null } | null;
  }[];
  ended: boolean;
};
interface FactReply {
  outcome: "recorded" | "duplicate" | "not-recorded";
  progress: { positionSec: number; watchedPercent: number } | null;
}
interface PathRead {
  modules: {
    lessons: {
      steps: {
        id: string;
        cardCount?: number;
        state: { status: string };
      }[];
    }[];
  }[];
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — the card and case steps (e2e)",
  () => {
    let h: Harness;
    const storage = new CountingStorage();

    beforeAll(async () => {
      h = await bootHarness((b) =>
        b.overrideProvider(OBJECT_STORAGE).useValue(storage),
      );
    });

    afterAll(async () => {
      await h?.close();
    });

    beforeEach(() => {
      storage.keys.length = 0;
    });

    const ok = <T>(r: Reply<T>, status = 200): T => {
      expect(r.status, JSON.stringify(r.body)).toBe(status);
      return r.body;
    };
    const refused = (r: Reply<Problem>, path: string, status = 400) => {
      expect(r.status, JSON.stringify(r.body)).toBe(status);
      expect(r.body.errors?.map((e) => e.path)).toEqual([path]);
    };

    const create = <T = StepAdmin>(
      lessonId: string,
      type: string,
      payload: unknown,
    ) =>
      admin<T & Problem>(h, "POST", "/steps", {
        payload: {
          lessonId,
          type,
          title: `Шаг ${type}`,
          durationMin: 5,
          payload,
        },
      });
    const patch = <T = StepAdmin>(
      step: { id: string; version: number },
      payload: Record<string, unknown>,
    ) =>
      admin<T & Problem>(h, "PATCH", `/steps/${step.id}`, {
        payload,
        ifMatch: `W/"${step.version}"`,
      });

    const newCards = (n: number) => ({
      cards: Array.from({ length: n }, (_, i) => ({
        title: `Карточка ${i + 1}`,
        text: `Текст ${i + 1}`,
      })),
    });
    /** Two question stages and the closing text. */
    const newCase = () => ({
      stages: [
        ...[1, 2].map((n) => ({
          text: `Этап ${n}`,
          question: {
            prompt: `Ваши действия ${n}?`,
            options: [{ label: "МРТ" }, { label: "Наблюдение" }],
          },
        })),
        { text: "Разбор" },
      ],
    });
    /** A stored case as the payload write takes it back. */
    const caseInput = (step: Case) => structuredClone(step.payload.stages);
    const cardInput = (step: Cards) =>
      step.payload.cards.map(({ cardId, title, text }) => ({
        cardId,
        title,
        text,
      }));

    const uploadImage = (
      step: { id: string; version: number },
      cardId: string,
      opts: { alt?: string; contentType?: string; body?: Buffer } = {},
    ) =>
      admin<Cards & Problem>(
        h,
        "PUT",
        `/steps/${step.id}/cards/${cardId}/image`,
        {
          raw: multipartFile({
            field: "file",
            filename: "card.png",
            contentType: opts.contentType ?? "image/png",
            body: opts.body ?? PNG,
            fields: { alt: opts.alt ?? "Схема сустава" },
          }),
          ifMatch: `W/"${step.version}"`,
        },
      );

    const order = async (c: BuiltCourse, stepIds: string[]) => {
      const lesson = await admin(h, "GET", `/lessons/${c.lessonId}`);
      ok(
        await admin(h, "PUT", `/lessons/${c.lessonId}/step-order`, {
          payload: { stepIds },
          ifMatch: lesson.etag!,
        }),
      );
    };
    /** Put the given step first (open to a doctor at once) and publish. */
    const goLive = async (c: BuiltCourse, ...first: string[]) => {
      await order(c, [...first, c.videoId, c.downloadId, c.testId]);
      await publish(h, c);
    };
    const lessonCommand = async (
      c: BuiltCourse,
      command: "publish" | "unpublish",
    ) => {
      const lesson = await admin(h, "GET", `/lessons/${c.lessonId}`);
      return admin<Problem>(h, "POST", `/lessons/${c.lessonId}/${command}`, {
        ifMatch: lesson.etag!,
      });
    };
    const adminStep = async <T = StepAdmin>(
      c: BuiltCourse,
      id: string,
    ): Promise<T> => {
      const lesson = await admin<{ steps: StepAdmin[] }>(
        h,
        "GET",
        `/lessons/${c.lessonId}`,
      );
      return lesson.body.steps.find((s) => s.id === id)! as T;
    };

    const fact = (
      d: { headers: Record<string, string> },
      stepId: string,
      kind: string,
      data: Record<string, unknown> = {},
      reader?: string,
    ) =>
      call<FactReply & Problem>(h, "POST", "/me/learning/facts", d.headers, {
        reader,
        eventId: eventId(),
        source: "web",
        stepId,
        kind,
        data,
      });
    const read = async <B>(
      d: { headers: Record<string, string> },
      stepId: string,
    ) =>
      ok(
        await call<StepRead<B>>(
          h,
          "GET",
          `/me/learning/steps/${stepId}`,
          d.headers,
        ),
      );
    const factKinds = async (personId: string): Promise<string[]> =>
      (
        await h.pool.query<{ kind: string }>(
          "SELECT kind FROM learning_facts WHERE person_id = $1 ORDER BY id",
          [personId],
        )
      ).rows.map((r) => r.kind);

    // ── The staff write (EARS-2, EARS-28) ──────────────────────────────────

    it("024 EARS-2: the server gives every card, stage and option its id, a write keeps the ids it names, and a foreign id is a field error with nothing changed", async () => {
      const c = await buildCourse(h, { publish: false });
      let cards = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(2)),
        201,
      );
      const [a, b] = cards.payload.cards;
      expect(a).toEqual({
        cardId: expect.any(String),
        title: "Карточка 1",
        text: "Текст 1",
        image: null,
      });
      refused(
        await patch(cards, {
          payload: {
            cards: [{ cardId: randomUUID(), title: "Чужая", text: "Текст" }],
          },
        }),
        "payload.cards.0.cardId",
      );
      cards = ok(
        await patch<Cards>(cards, {
          payload: {
            cards: [
              ...cardInput(cards).reverse(),
              { title: "Новая", text: "Текст" },
            ],
          },
        }),
      );
      expect(cards.payload.cards.map((x) => x.cardId)).toEqual([
        b!.cardId,
        a!.cardId,
        expect.any(String),
      ]);

      let step = ok(
        await create<Case>(c.lessonId, "clinical-case", newCase()),
        201,
      );
      expect(step.payload.stages[2]!.question).toBeNull();
      const foreignStage = caseInput(step);
      foreignStage[2]!.stageId = randomUUID();
      refused(
        await patch(step, { payload: { stages: foreignStage } }),
        "payload.stages.2.stageId",
      );
      // An option belongs to its own stage: another stage's id is foreign too.
      const foreignOption = caseInput(step);
      foreignOption[0]!.question!.options[1]!.optionId =
        step.payload.stages[1]!.question!.options[0]!.optionId;
      refused(
        await patch(step, { payload: { stages: foreignOption } }),
        "payload.stages.0.question.options.1.optionId",
      );
      expect(await adminStep<Case>(c, step.id)).toEqual(step);
      const edited = caseInput(step);
      edited[0]!.text = "Новый текст";
      const before = step.payload.stages.map((s) => s.stageId);
      step = ok(await patch<Case>(step, { payload: { stages: edited } }));
      expect(step.payload.stages.map((s) => s.stageId)).toEqual(before);
      expect(step.payload.stages[0]!.text).toBe("Новый текст");
    });

    it("024 EARS-2: no card, 31 cards, no stage, 21 stages, one option, seven options and an object key sent by the client are refused", async () => {
      const c = await buildCourse(h, { publish: false });
      const stage = (options: number) => ({
        text: "Этап",
        question: {
          prompt: "Что дальше?",
          options: Array.from({ length: options }, (_, i) => ({
            label: `Вариант ${i}`,
          })),
        },
      });
      const stages = (n: number) =>
        Array.from({ length: n }, () => ({ text: "Этап" }));
      const before = (
        await admin<{ steps: unknown[] }>(h, "GET", `/lessons/${c.lessonId}`)
      ).body.steps.length;
      for (const [type, payload] of [
        ["microlearning", newCards(0)],
        ["microlearning", newCards(31)],
        [
          "microlearning",
          {
            cards: [
              {
                title: "К",
                text: "Т",
                image: { ref: "learning/x.png", alt: "А" },
              },
            ],
          },
        ],
        ["clinical-case", { stages: [] }],
        ["clinical-case", { stages: stages(21) }],
        ["clinical-case", { stages: [stage(1)] }],
        ["clinical-case", { stages: [stage(7)] }],
      ] as const) {
        const r = await create(c.lessonId, type, payload);
        expect(r.status, `${type} ${JSON.stringify(r.body)}`).toBe(400);
        expect(r.body.errorCode).toBe("VALIDATION_FAILED");
      }
      expect(
        (await admin<{ steps: unknown[] }>(h, "GET", `/lessons/${c.lessonId}`))
          .body.steps,
      ).toHaveLength(before);
      // The upper bounds themselves are accepted.
      ok(await create(c.lessonId, "microlearning", newCards(30)), 201);
      ok(
        await create(c.lessonId, "clinical-case", { stages: stages(20) }),
        201,
      );
    });

    // ── The card illustration (EARS-2, EARS-28) ────────────────────────────

    it("024 EARS-28: a card illustration with no session, without the staff permission, for an unknown step or for an unknown card is refused before its body is read", async () => {
      const c = await buildCourse(h, { publish: false });
      const step = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(1)),
        201,
      );
      const { cardId } = step.payload.cards[0]!;
      const rulesOnly = await staffSession(h, ["learning_rules_editor"]);
      const server = h.app.getHttpServer();
      if (!server.listening) await h.app.listen(0, "127.0.0.1");
      const { port } = server.address() as AddressInfo;
      /**
       * Sends the headers of a 4 MB upload and never a body byte: an answer
       * proves the refusal did not wait for the body; null = the server is
       * still waiting for it.
       */
      const headersOnly = (
        stepId: string,
        card: string,
        headers: Record<string, string>,
      ): Promise<number | null> =>
        new Promise((resolve, reject) => {
          const req = request({
            host: "127.0.0.1",
            port,
            method: "PUT",
            path: `/v1/admin/learning/steps/${stepId}/cards/${card}/image`,
            headers: {
              ...DEVICE,
              "content-type": "multipart/form-data; boundary=x",
              "content-length": String(4 * MB),
              "idempotency-key": randomUUID(),
              "if-match": `W/"${step.version}"`,
              ...headers,
            },
          });
          const timer = setTimeout(() => {
            resolve(null);
            req.destroy();
          }, 3_000);
          req.on("response", (res) => {
            clearTimeout(timer);
            resolve(res.statusCode!);
            req.destroy();
          });
          req.on("error", (e) => {
            clearTimeout(timer);
            reject(e);
          });
          req.flushHeaders();
        });
      const staff = adminHeaders(h.adminSid);
      expect(await headersOnly(step.id, cardId, {})).toBe(401);
      expect(await headersOnly(step.id, cardId, adminHeaders(rulesOnly))).toBe(
        403,
      );
      expect(await headersOnly(randomUUID(), cardId, staff)).toBe(404);
      expect(await headersOnly(step.id, randomUUID(), staff)).toBe(404);
      // The control: an upload that may go on does wait for its body.
      expect(await headersOnly(step.id, cardId, staff)).toBeNull();
    });

    it.each([
      ["of a wrong type", { contentType: "image/gif" }],
      ["over 5 MB", { body: Buffer.alloc(5 * MB + 1) }],
      ["over the shared 25 MB upload cap", { body: Buffer.alloc(25 * MB + 1) }],
    ])(
      "024 EARS-28: a card illustration %s is MEDIA_INVALID on the field file with nothing stored",
      async (_case, upload) => {
        const c = await buildCourse(h, { publish: false });
        const step = ok(
          await create<Cards>(c.lessonId, "microlearning", newCards(1)),
          201,
        );
        storage.keys.length = 0;
        const reply = await uploadImage(
          step,
          step.payload.cards[0]!.cardId,
          upload,
        );
        refused(reply, "file");
        expect(reply.body.errorCode).toBe("MEDIA_INVALID");
        expect(storage.keys).toEqual([]);
        const after = await adminStep<Cards>(c, step.id);
        expect(after.version).toBe(step.version);
        expect(after.payload.cards[0]!.image).toBeNull();
      },
    );

    it("024 EARS-28: a download step's file over its 25 MB limit is MEDIA_INVALID on the field file with nothing stored", async () => {
      const c = await buildCourse(h, { publish: false });
      const step = await adminStep(c, c.downloadId);
      storage.keys.length = 0;
      const reply = await admin<Problem>(h, "PUT", `/steps/${step.id}/media`, {
        raw: multipartFile({
          field: "file",
          filename: "memo.pdf",
          contentType: "application/pdf",
          body: Buffer.alloc(25 * MB + 1),
        }),
        ifMatch: `W/"${step.version}"`,
      });
      refused(reply, "file");
      expect(reply.body.errorCode).toBe("MEDIA_INVALID");
      expect(storage.keys).toEqual([]);
      expect(await adminStep(c, step.id)).toEqual(step);
    });

    it("024 EARS-2/28: a card takes an illustration with its alt text, keeps it across a payload write and gives it up; its object key is in no staff or doctor answer", async () => {
      const c = await buildCourse(h, { publish: false });
      let step = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(2)),
        201,
      );
      const [a, b] = step.payload.cards;
      storage.keys.length = 0;
      refused(await uploadImage(step, a!.cardId, { alt: "" }), "alt");
      expect(storage.keys).toEqual([]);

      const answers: unknown[] = [];
      step = ok(await uploadImage(step, a!.cardId));
      answers.push(step);
      step = ok(await uploadImage(step, b!.cardId, { alt: "Вторая" }));
      answers.push(step);
      expect(step.payload.cards.map((x) => x.image)).toEqual([
        { alt: "Схема сустава" },
        { alt: "Вторая" },
      ]);
      const [keyA, keyB] = storage.keys;
      expect(keyA).toMatch(/^learning\/cards\//);
      step = ok(
        await patch<Cards>(step, {
          payload: { cards: cardInput(step).reverse() },
        }),
      );
      answers.push(step);
      expect(step.payload.cards.map((x) => x.image?.alt)).toEqual([
        "Вторая",
        "Схема сустава",
      ]);
      step = ok(
        await admin<Cards & Problem>(
          h,
          "DELETE",
          `/steps/${step.id}/cards/${b!.cardId}/image`,
          { ifMatch: `W/"${step.version}"` },
        ),
      );
      answers.push(step);
      expect(step.payload.cards[0]!.image).toBeNull();
      await goLive(c, step.id);
      // On the published lesson the cards are read-only, the illustration too.
      const live = await adminStep<Cards>(c, step.id);
      expect((await uploadImage(live, a!.cardId)).body.errorCode).toBe(
        "INVALID_TRANSITION",
      );
      answers.push(
        (await admin(h, "GET", `/lessons/${c.lessonId}`)).body,
        (await admin(h, "GET", `/courses/${c.courseId}`)).body,
      );
      const d = await doctor(h);
      answers.push(
        (
          await call(
            h,
            "GET",
            `/learning/courses/${c.courseSlug}/path`,
            d.headers,
          )
        ).body,
      );
      const body = (await read<CardsBody>(d, step.id)).body;
      expect(body.cards[0]!.image).toBeNull();
      const { url, alt } = body.cards[1]!.image!;
      expect(alt).toBe("Схема сустава");
      // The doctor gets a signed link to the bytes, never the bare key as a field.
      expect((await storage.fetchUrl(url)).body).toEqual(PNG);
      const withoutUrl = structuredClone(body);
      withoutUrl.cards[1]!.image!.url = "";
      answers.push(withoutUrl);
      for (const answer of answers)
        for (const key of [keyA!, keyB!])
          expect(JSON.stringify(answer)).not.toContain(key);
    });

    it("024 EARS-28: both media sweeps keep a referenced card illustration and collect a released one — replaced, taken off, or of a removed card", async () => {
      const cleanup = h.app.get(MediaCleanupService);
      const reconciler = h.app.get(UploadReconcileService);
      const c = await buildCourse(h, { publish: false });
      let step = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(4)),
        201,
      );
      const ids = step.payload.cards.map((x) => x.cardId);
      storage.keys.length = 0;
      for (const id of ids) step = ok(await uploadImage(step, id));
      const [live, replaced, takenOff, removed] = storage.keys as [
        string,
        string,
        string,
        string,
      ];
      step = ok(
        await uploadImage(step, ids[1]!, { body: Buffer.concat([PNG, PNG]) }),
      );
      const replacement = storage.keys[4]!;
      step = ok(
        await admin<Cards & Problem>(
          h,
          "DELETE",
          `/steps/${step.id}/cards/${ids[2]}/image`,
          { ifMatch: `W/"${step.version}"` },
        ),
      );
      step = ok(
        await patch<Cards>(step, {
          payload: { cards: cardInput(step).slice(0, 3) },
        }),
      );
      const queued = await h.pool.query<{ object_key: string }>(
        "SELECT object_key FROM media_cleanup_jobs WHERE entity_id = $1",
        [step.id],
      );
      expect(queued.rows.map((r) => r.object_key).sort()).toEqual(
        [replaced, takenOff, removed].sort(),
      );
      // A job naming a still-referenced key must leave the object alone.
      await h.pool.query(
        `INSERT INTO media_cleanup_jobs (cleanup_kind, entity_kind, entity_id, slot, object_key, cdn_key, status, execution_state)
         VALUES ('replace', 'learning_step', $1, 'image', $2, $2, 'active', 'pending')`,
        [step.id, live],
      );
      await cleanup.runDueJobs(500);
      const held = async () =>
        Object.fromEntries(
          await Promise.all(
            Object.entries({
              live,
              replacement,
              replaced,
              takenOff,
              removed,
            }).map(
              async ([name, key]) => [name, await storage.exists(key)] as const,
            ),
          ),
        );
      const expected = {
        live: true,
        replacement: true,
        replaced: false,
        takenOff: false,
        removed: false,
      };
      expect(await held()).toEqual(expected);
      // The upload sweep meets the same keys by their locators: the released
      // object is put back as the orphan of a crashed cleanup.
      await storage.put({
        key: replaced,
        body: PNG,
        contentType: "image/png",
      });
      await h.pool.query(
        `UPDATE idempotency_keys
            SET created_at = now() - interval '2 days',
                lease_expires_at = CASE WHEN lease_expires_at IS NULL THEN NULL
                                        ELSE now() - interval '2 days' END
          WHERE cleanup_object_key = ANY($1::text[])`,
        [[live, replacement, replaced]],
      );
      expect(
        await reconciler.reconcileDueLocators(new Date(), 500),
      ).toBeGreaterThanOrEqual(3);
      expect(await held()).toEqual(expected);
    });

    // ── The facts (EARS-10) ────────────────────────────────────────────────

    it("024 EARS-10: a card step is viewed once every card is, the read names the viewed ones, and a card of another step is refused with nothing stored", async () => {
      const c = await buildCourse(h, { publish: false });
      const step = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(2)),
        201,
      );
      const other = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(1)),
        201,
      );
      await goLive(c, step.id, other.id);
      const d = await doctor(h);
      const [a, b] = step.payload.cards;
      for (const cardId of [other.payload.cards[0]!.cardId, randomUUID()])
        refused(
          await fact(d, step.id, "card-viewed", { cardId }),
          "data.cardId",
        );
      expect(await factKinds(d.personId)).toEqual([]);

      ok(await fact(d, step.id, "card-viewed", { cardId: b!.cardId }));
      let r = await read<CardsBody>(d, step.id);
      expect(r.body.cards.map((x) => x.viewed)).toEqual([false, true]);
      expect(r.step.state.status).not.toBe("done");
      expect(r.nextStepId).toBeNull();
      ok(await fact(d, step.id, "card-viewed", { cardId: a!.cardId }));
      r = await read<CardsBody>(d, step.id);
      expect(r.step.state.status).toBe("done");
      expect(r.nextStepId).toBe(other.id);
      expect(r.step.completionSentence).toBe(
        "Шаг засчитывается, когда просмотрены все карточки",
      );
      const path = ok(
        await call<PathRead>(
          h,
          "GET",
          `/learning/courses/${c.courseSlug}/path`,
          d.headers,
        ),
      );
      expect(
        path.modules[0]!.lessons[0]!.steps.find((s) => s.id === step.id)!
          .cardCount,
      ).toBe(2);
    });

    it("024 EARS-10: a case answer of another stage, a foreign stage or option, and the end with an unanswered question are refused with nothing stored", async () => {
      const c = await buildCourse(h, { publish: false });
      const step = ok(
        await create<Case>(c.lessonId, "clinical-case", newCase()),
        201,
      );
      const other = ok(
        await create<Case>(c.lessonId, "clinical-case", newCase()),
        201,
      );
      await goLive(c, step.id, other.id);
      const d = await doctor(h);
      const [s1, s2, s3] = step.payload.stages;
      const o1 = s1!.question!.options[0]!.optionId;
      const o2 = s2!.question!.options[0]!.optionId;
      const foreign = other.payload.stages[0]!;
      const answer = (stageId: string, optionId: string) =>
        fact(d, step.id, "case-answered", { stageId, optionId });

      refused(await fact(d, step.id, "case-end"), "kind");
      refused(await answer(randomUUID(), o1), "data.stageId");
      refused(
        await answer(foreign.stageId, foreign.question!.options[0]!.optionId),
        "data.stageId",
      );
      // The closing stage asks nothing.
      refused(await answer(s3!.stageId, o1), "data.stageId");
      refused(await answer(s1!.stageId, randomUUID()), "data.optionId");
      refused(await answer(s1!.stageId, o2), "data.optionId");
      expect(await factKinds(d.personId)).toEqual([]);

      ok(await answer(s1!.stageId, o1));
      refused(await fact(d, step.id, "case-end"), "kind");
      expect(await factKinds(d.personId)).toEqual(["case-answered"]);
    });

    it("024 EARS-10: a card, answer or case-end fact on a step of another type is refused with nothing stored", async () => {
      const c = await buildCourse(h, { publish: false });
      const cards = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(1)),
        201,
      );
      const kase = ok(
        await create<Case>(c.lessonId, "clinical-case", newCase()),
        201,
      );
      await goLive(c, cards.id, kase.id);
      const d = await doctor(h);
      const cardFact = [
        "card-viewed",
        { cardId: cards.payload.cards[0]!.cardId },
      ] as const;
      const stage = kase.payload.stages[0]!;
      const answerFact = [
        "case-answered",
        {
          stageId: stage.stageId,
          optionId: stage.question!.options[0]!.optionId,
        },
      ] as const;
      const endFact = ["case-end", {}] as const;
      for (const [stepId, facts] of [
        [
          cards.id,
          [answerFact, endFact, ["position", { positionSec: 5 }] as const],
        ],
        [kase.id, [cardFact]],
        [c.videoId, [cardFact, answerFact, endFact]],
        [c.downloadId, [cardFact, answerFact, endFact]],
        [c.testId, [cardFact, answerFact, endFact]],
      ] as const)
        for (const [kind, data] of facts)
          refused(await fact(d, stepId, kind, data), "kind");
      // A locked step takes no progress of its own kind either.
      const locked = await fact(d, kase.id, ...answerFact);
      expect(locked.status).toBe(403);
      expect(locked.body.errorCode).toBe("LEARNING_STEP_LOCKED");
      expect(await factKinds(d.personId)).toEqual([]);
    });

    it("024 EARS-10: the first answer on a case question stands, and the case is done once its end is reached with every question answered", async () => {
      const c = await buildCourse(h, { publish: false });
      const step = ok(
        await create<Case>(c.lessonId, "clinical-case", newCase()),
        201,
      );
      await goLive(c, step.id);
      const d = await doctor(h);
      const [s1, s2] = step.payload.stages;
      const [first, second] = s1!.question!.options;
      const answer = (stageId: string, optionId: string) =>
        fact(d, step.id, "case-answered", { stageId, optionId });
      ok(await answer(s1!.stageId, second!.optionId));
      ok(await answer(s1!.stageId, first!.optionId));
      ok(await answer(s2!.stageId, s2!.question!.options[0]!.optionId));
      let r = await read<CaseBody>(d, step.id);
      expect(
        r.body.stages.map((s) => s.question?.answerOptionId ?? null),
      ).toEqual([second!.optionId, s2!.question!.options[0]!.optionId, null]);
      expect(r.body.ended).toBe(false);
      expect(r.step.state.status).not.toBe("done");
      ok(await fact(d, step.id, "case-end"));
      r = await read<CaseBody>(d, step.id);
      expect(r.body.ended).toBe(true);
      expect(r.step.state.status).toBe("done");
      expect(r.step.completionSentence).toBe(
        "Шаг засчитывается, когда случай пройден до конца",
      );
    });

    it("024 EARS-21: WHILE repeat is off a case done without its answers records the first answer of each question and its end, and nothing twice", async () => {
      const c = await buildCourse(h, { publish: false });
      const step = ok(
        await create<Case>(c.lessonId, "clinical-case", newCase()),
        201,
      );
      await goLive(c, step.id);
      // Opening the material counts every step of the lesson, and so the lesson.
      const opened = { condition: "opened", step: c.downloadId };
      ok(
        await setRules(h, "lesson", c.lessonId, {
          "repeat.allowed": false,
          "completion.step": opened,
          "completion.lesson": opened,
        }),
      );
      ok(await setRules(h, "module", c.moduleId, { order: "free" }));
      const d = await doctor(h);
      ok(await fact(d, c.downloadId, "opened"));
      const questions = caseInput(step).filter((s) => s.question);
      const answer = async (at: number, option: number) =>
        ok(
          await fact(d, step.id, "case-answered", {
            stageId: questions[at]!.stageId,
            optionId: questions[at]!.question!.options[option]!.optionId,
          }),
        ).outcome;
      const early = await fact(d, step.id, "case-end");
      expect(early.status).toBe(400);
      expect(early.body.errorCode).toBe("VALIDATION_FAILED");
      for (const i of questions.keys()) {
        expect(await answer(i, 0)).toBe("recorded");
        expect(await answer(i, 1)).toBe("not-recorded");
      }
      expect(ok(await fact(d, step.id, "case-end")).outcome).toBe("recorded");
      expect(ok(await fact(d, step.id, "case-end")).outcome).toBe(
        "not-recorded",
      );
      const { rows } = await h.pool.query(
        "SELECT 1 FROM learning_facts WHERE person_id = $1 AND step_id = $2",
        [d.personId, step.id],
      );
      expect(rows).toHaveLength(questions.length + 1);
    });

    it("024 EARS-21: WHILE repeat is off a card not seen yet is recorded in a done lesson, a seen one is not", async () => {
      const c = await buildCourse(h, { publish: false });
      const step = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(2)),
        201,
      );
      await goLive(c, step.id);
      const opened = { condition: "opened", step: c.downloadId };
      ok(
        await setRules(h, "lesson", c.lessonId, {
          "repeat.allowed": false,
          "completion.step": opened,
          "completion.lesson": opened,
        }),
      );
      ok(await setRules(h, "module", c.moduleId, { order: "free" }));
      const d = await doctor(h);
      ok(await fact(d, c.downloadId, "opened"));
      const [first, second] = step.payload.cards;
      const view = async (cardId: string) =>
        ok(await fact(d, step.id, "card-viewed", { cardId })).outcome;
      expect(await view(first!.cardId)).toBe("recorded");
      expect(await view(first!.cardId)).toBe("not-recorded");
      expect(await view(second!.cardId)).toBe("recorded");
    });

    it("024 EARS-10: progress read for one doctor is refused under another's session with nothing stored, for every kind of fact; the same doctor's and one naming no reader are taken", async () => {
      const c = await buildCourse(h, { publish: false });
      ok(
        await setRules(h, "course", c.courseId, {
          order: "free",
          unlock: { kind: "immediate" },
        }),
      );
      const cards = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(1)),
        201,
      );
      const clinical = ok(
        await create<Case>(c.lessonId, "clinical-case", {
          stages: newCase().stages.slice(1),
        }),
        201,
      );
      await publish(h, c);
      const [a, b] = [await doctor(h), await doctor(h)];
      const readerOf = async (d: typeof a, stepId: string) =>
        (await read(d, stepId)).reader;

      const reader = await readerOf(a, c.videoId);
      expect(reader).toMatch(/^[\w-]{43}$/);
      // One value for the doctor on every step, another for another doctor.
      expect(await readerOf(a, cards.id)).toBe(reader);
      expect(await readerOf(b, cards.id)).not.toBe(reader);
      expect(reader).not.toContain(a.personId);

      const stage = clinical.payload.stages[0]!;
      const facts: [string, string, Record<string, unknown>][] = [
        [c.videoId, "position", { positionSec: 10 }],
        [c.downloadId, "opened", {}],
        [cards.id, "card-viewed", { cardId: cards.payload.cards[0]!.cardId }],
        [
          clinical.id,
          "case-answered",
          {
            stageId: stage.stageId,
            optionId: stage.question!.options[0]!.optionId,
          },
        ],
        [clinical.id, "case-end", {}],
      ];
      for (const [stepId, kind, data] of facts) {
        const r = await fact(b, stepId, kind, data, reader);
        expect(r.status, `${kind}: ${JSON.stringify(r.body)}`).toBe(409);
        expect(r.body.errorCode).toBe("LEARNING_READER_CHANGED");
      }
      expect(await factKinds(b.personId)).toEqual([]);

      for (const [stepId, kind, data] of facts) {
        ok(await fact(a, stepId, kind, data, reader));
        ok(await fact(b, stepId, kind, data));
      }
      const kinds = facts.map(([, kind]) => kind).sort();
      expect((await factKinds(a.personId)).sort()).toEqual(kinds);
      expect((await factKinds(b.personId)).sort()).toEqual(kinds);
    });

    it("024 EARS-10: a stored report sent again under another doctor's session is refused, not called a duplicate, and stores nothing; the same doctor's is a duplicate", async () => {
      const c = await buildCourse(h);
      const [a, b] = [await doctor(h), await doctor(h)];
      const sent = {
        reader: (await read(a, c.videoId)).reader,
        eventId: eventId(),
        source: "web",
        stepId: c.videoId,
        kind: "position",
        data: { positionSec: 10 },
      };
      const send = (d: typeof a) =>
        call<FactReply & Problem>(
          h,
          "POST",
          "/me/learning/facts",
          d.headers,
          sent,
        );
      expect(ok(await send(a)).outcome).toBe("recorded");
      const other = await send(b);
      expect(other.status).toBe(409);
      expect(other.body.errorCode).toBe("LEARNING_READER_CHANGED");
      expect(await factKinds(b.personId)).toEqual([]);
      expect(ok(await send(a)).outcome).toBe("duplicate");
      expect(await factKinds(a.personId)).toEqual(["position"]);
    });

    // ── Kept completion (EARS-31) ──────────────────────────────────────────

    it("024 EARS-31: a finished card step and a finished case stay done after staff unpublish the lesson, add a card and a question stage, and publish it again; a doctor who had not finished gets nothing", async () => {
      const c = await buildCourse(h, { publish: false });
      let cards = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(1)),
        201,
      );
      let kase = ok(
        await create<Case>(c.lessonId, "clinical-case", newCase()),
        201,
      );
      await goLive(c, cards.id, kase.id);
      cards = await adminStep<Cards>(c, cards.id);
      const finished = await doctor(h);
      const started = await doctor(h);
      ok(
        await fact(finished, cards.id, "card-viewed", {
          cardId: cards.payload.cards[0]!.cardId,
        }),
      );
      for (const s of kase.payload.stages.filter((x) => x.question))
        ok(
          await fact(finished, kase.id, "case-answered", {
            stageId: s.stageId,
            optionId: s.question!.options[0]!.optionId,
          }),
        );
      ok(await fact(finished, kase.id, "case-end"));

      // A published lesson's cards are read-only: unpublishing is the staff's way in.
      const more = {
        payload: {
          cards: [...cardInput(cards), { title: "Новая", text: "Текст" }],
        },
      };
      expect((await patch(cards, more)).body.errorCode).toBe(
        "INVALID_TRANSITION",
      );
      ok(await lessonCommand(c, "unpublish"));
      cards = ok(await patch<Cards>(await adminStep<Cards>(c, cards.id), more));
      kase = await adminStep<Case>(c, kase.id);
      const added = newCase().stages[0]!;
      ok(
        await patch(kase, {
          payload: { stages: [...caseInput(kase), added] },
        }),
      );
      ok(await lessonCommand(c, "publish"));

      const cardsRead = await read<CardsBody>(finished, cards.id);
      expect(cardsRead.body.cards.map((x) => x.viewed)).toEqual([true, false]);
      expect(cardsRead.step.state.status).toBe("done");
      const caseRead = await read<CaseBody>(finished, kase.id);
      expect(caseRead.body.ended).toBe(true);
      expect(caseRead.body.stages[3]!.question!.answerOptionId).toBeNull();
      expect(caseRead.step.state.status).toBe("done");
      const kept = await h.pool.query<{ person_id: string }>(
        "SELECT person_id FROM learning_facts WHERE kind = 'completion-kept' AND item_ref = $1",
        [cards.id],
      );
      expect(kept.rows).toEqual([{ person_id: finished.personId }]);
      expect((await read(started, cards.id)).step.state.status).not.toBe(
        "done",
      );
    });

    it("024 EARS-10: a replay of a stored card or answer fact is a duplicate after staff took that card or stage out; a new fact on it is refused", async () => {
      const c = await buildCourse(h, { publish: false });
      const cards = ok(
        await create<Cards>(c.lessonId, "microlearning", newCards(2)),
        201,
      );
      const kase = ok(
        await create<Case>(c.lessonId, "clinical-case", newCase()),
        201,
      );
      ok(await setRules(h, "course", c.courseId, { order: "free" }));
      await goLive(c, cards.id, kase.id);
      const d = await doctor(h);
      const { cardId } = cards.payload.cards[0]!;
      const stage = kase.payload.stages[0]!;
      const sent = [
        {
          eventId: eventId(),
          source: "web",
          stepId: cards.id,
          kind: "card-viewed",
          data: { cardId },
        },
        {
          eventId: eventId(),
          source: "web",
          stepId: kase.id,
          kind: "case-answered",
          data: {
            stageId: stage.stageId,
            optionId: stage.question!.options[0]!.optionId,
          },
        },
      ];
      const post = (body: unknown) =>
        call<FactReply & Problem>(
          h,
          "POST",
          "/me/learning/facts",
          d.headers,
          body,
        );
      for (const f of sent) expect(ok(await post(f)).outcome).toBe("recorded");

      ok(await lessonCommand(c, "unpublish"));
      const cardsNow = await adminStep<Cards>(c, cards.id);
      ok(
        await patch(cardsNow, {
          payload: { cards: cardInput(cardsNow).slice(1) },
        }),
      );
      const kaseNow = await adminStep<Case>(c, kase.id);
      ok(
        await patch(kaseNow, {
          payload: { stages: caseInput(kaseNow).slice(1) },
        }),
      );
      ok(await lessonCommand(c, "publish"));

      for (const f of sent)
        expect(ok(await post(f))).toEqual({
          outcome: "duplicate",
          changed: [],
          progress: null,
        });
      const [card, answer] = sent.map((f) => ({ ...f, eventId: eventId() }));
      refused(await post(card), "data.cardId");
      refused(await post(answer), "data.stageId");
      const kinds = await factKinds(d.personId);
      expect(kinds.filter((k) => k === "card-viewed")).toHaveLength(1);
      expect(kinds.filter((k) => k === "case-answered")).toHaveLength(1);
    });
  },
);
