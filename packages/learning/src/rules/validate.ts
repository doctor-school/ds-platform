import {
  LEARNING_EVALUATOR_CONDITION,
  LEARNING_RULE_MAX_DEPTH,
  LEARNING_SETTING_KEYS,
  LEARNING_SETTING_SCHEMAS,
  type LearningRuleNode,
  type LearningScopeKind,
  type LearningSettingKey,
  type LearningSettingValues,
} from "@ds/schemas";
import { conditionType } from "../catalog/condition-types.js";
import {
  elementType,
  isEntryTest,
  isExitTest,
} from "../catalog/element-types.js";
import type { LearningItemKind } from "../evaluator/context.js";
import type { LearningLessonModel } from "../model.js";
import type { LearningLayers } from "./resolver.js";

// 024 EARS-2, EARS-3, EARS-4, EARS-6 — write-time validation. A refused rule or
// step changes nothing; every problem is a field error naming its path.

export interface LearningFieldIssue {
  path: string;
  message: string;
}

/** The items a rule written on a layer may reference (EARS-6: «inside the rule's scope»). */
export interface LearningRuleScope {
  stepIds: ReadonlySet<string>;
  moduleIds: ReadonlySet<string>;
  /** Test step ids among `stepIds`. */
  testStepIds: ReadonlySet<string>;
}

export const EMPTY_RULE_SCOPE: LearningRuleScope = {
  stepIds: new Set(),
  moduleIds: new Set(),
  testStepIds: new Set(),
};

/** EARS-3, EARS-6 — a completion-rule tree: known conditions, references in scope, `n` and depth bounds. */
export function validateRuleTree(
  node: LearningRuleNode,
  target: LearningItemKind,
  scope: LearningRuleScope,
  path = "",
  depth = 1,
): LearningFieldIssue[] {
  const issues: LearningFieldIssue[] = [];
  const at = (suffix: string) => (path ? `${path}.${suffix}` : suffix);
  if (depth > LEARNING_RULE_MAX_DEPTH) {
    return [
      {
        path: path || "rule",
        message: `a rule tree is at most ${LEARNING_RULE_MAX_DEPTH} deep`,
      },
    ];
  }
  if ("all" in node || "any" in node) {
    const key = "all" in node ? "all" : "any";
    const children = "all" in node ? node.all : node.any;
    children.forEach((c, i) =>
      issues.push(
        ...validateRuleTree(c, target, scope, at(`${key}.${i}`), depth + 1),
      ),
    );
    return issues;
  }
  if ("nOf" in node) {
    const { n, of } = node.nOf;
    if (n < 1 || n > of.length) {
      issues.push({
        path: at("nOf.n"),
        message: `n is between 1 and ${of.length}`,
      });
    }
    of.forEach((c, i) =>
      issues.push(
        ...validateRuleTree(c, target, scope, at(`nOf.of.${i}`), depth + 1),
      ),
    );
    return issues;
  }
  const def = conditionType(node.condition);
  if (!def) {
    return [
      {
        path: at("condition"),
        message: `unknown condition type «${node.condition}»`,
      },
    ];
  }
  if (def.type === LEARNING_EVALUATOR_CONDITION) {
    return [
      {
        path: at("condition"),
        message: `«${def.type}» is set by the lesson's events, never by a rule`,
      },
    ];
  }
  if (def.needsPercent && node.percent === undefined) {
    issues.push({ path: at("percent"), message: "a percent is required" });
  }
  if (node.step !== undefined && !scope.stepIds.has(node.step)) {
    issues.push({
      path: at("step"),
      message: "the step is not inside the rule's scope",
    });
  }
  if (node.module !== undefined && !scope.moduleIds.has(node.module)) {
    issues.push({
      path: at("module"),
      message: "the module is not inside the rule's scope",
    });
  }
  if (
    node.test !== undefined &&
    node.test !== "exit" &&
    node.test !== "entry" &&
    !scope.testStepIds.has(node.test)
  ) {
    issues.push({
      path: at("test"),
      message: "the test is not inside the rule's scope",
    });
  }
  const explicit =
    (def.ref === "step" && node.step !== undefined) ||
    (def.ref === "module" && node.module !== undefined) ||
    (def.type === "test-passed" &&
      node.test !== undefined &&
      node.test !== "exit" &&
      node.test !== "entry");
  if (!def.targets.includes(target) && !explicit) {
    issues.push({
      path: at("condition"),
      message: `«${node.condition}» does not complete a ${target}${def.ref ? ` without a ${def.ref}` : ""}`,
    });
  }
  return issues;
}

/** Which layers may hold a key (024-design §3 «Levels»). */
const KEY_LEVELS: Partial<
  Record<LearningSettingKey, readonly LearningScopeKind[]>
> = {
  "course.deliveryMode": ["platform", "school", "course"],
  "course.moduleSize": ["platform", "school", "course"],
  "course.closingClub": ["platform", "school", "course"],
  "course.clubInCompletion": ["platform", "school", "course"],
  // 024 EARS-3 — the platform holds only the seed; staff set it per course and module.
  "club.onlinePresenceShare": ["platform", "course", "module"],
  order: ["platform", "school", "course", "module"],
  // 023 EARS-2 — the platform holds only the seed; staff set it per course and module.
  "module.reward": ["platform", "course", "module"],
  // 023 EARS-16 — a school's own rule: nothing inside a school resolves it.
  "school.mentoringEligibility": ["platform", "school"],
};

export type LearningValuesValidation =
  | { ok: true; values: LearningSettingValues }
  | { ok: false; issues: LearningFieldIssue[] };

/** EARS-5…EARS-8 — a layer's or a preset's partial values. */
export function validateSettingValues(
  raw: unknown,
  level: LearningScopeKind,
  scope: LearningRuleScope,
): LearningValuesValidation {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      issues: [{ path: "values", message: "an object of settings" }],
    };
  }
  const issues: LearningFieldIssue[] = [];
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!(LEARNING_SETTING_KEYS as string[]).includes(key)) {
      issues.push({ path: `values.${key}`, message: "unknown setting" });
      continue;
    }
    const k = key as LearningSettingKey;
    const levels = KEY_LEVELS[k];
    if (levels && !levels.includes(level)) {
      issues.push({
        path: `values.${key}`,
        message: `not a setting of the ${level} level`,
      });
      continue;
    }
    const parsed = LEARNING_SETTING_SCHEMAS[k].safeParse(value);
    if (!parsed.success) {
      for (const i of parsed.error.issues) {
        issues.push({
          path: ["values", key, ...i.path.map(String)].join("."),
          message: i.message,
        });
      }
      continue;
    }
    if (k.startsWith("completion.")) {
      const target = k.slice("completion.".length) as LearningItemKind;
      issues.push(
        ...validateRuleTree(
          parsed.data as LearningRuleNode,
          target,
          scope,
          `values.${key}`,
        ),
      );
    }
    if (k === "unlock") {
      const unlock = parsed.data as LearningSettingValues["unlock"];
      if (unlock?.kind === "expression") {
        issues.push(
          ...validateRuleTree(
            unlock.rule,
            "course",
            scope,
            `values.unlock.rule`,
          ),
        );
      }
    }
    values[key] = parsed.data;
  }
  return issues.length > 0
    ? { ok: false, issues }
    : { ok: true, values: values as LearningSettingValues };
}

/** EARS-2 — a step's type and payload; an unknown type is a `type` field error. */
export function validateStepPayload(
  type: string,
  payload: unknown,
  /** `stored` judges the step row's payload, server-written parts included. */
  form: "written" | "stored" = "written",
):
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; issues: LearningFieldIssue[] } {
  const def = elementType(type);
  if (!def)
    return {
      ok: false,
      issues: [{ path: "type", message: `unknown element type «${type}»` }],
    };
  const parsed = (
    form === "stored" ? (def.storedPayloadSchema ?? def.payloadSchema) : def.payloadSchema
  ).safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => ({
        path: ["payload", ...i.path.map(String)].join("."),
        message: i.message,
      })),
    };
  }
  return { ok: true, payload: parsed.data as Record<string, unknown> };
}

/** EARS-36 — what the 012 registry holds of a series option's expert. */
export interface LearningSeriesExpertFacts {
  /** `published`, neither retired nor removed. */
  publishable: boolean;
  /** The registry's photo slot is filled. */
  hasPhoto: boolean;
}

const filled = (v: unknown): boolean =>
  typeof v === "string" ? v.trim().length > 0 : v !== null && v !== undefined;

/**
 * EARS-36 — the series items a publish still misses, as payload field paths:
 * the intro's source and length, the heading, the prompt, at least two
 * options and, per option, its expert (published, not retired, with a photo),
 * its approach and its branch source and length.
 */
export function seriesPublishIssues(
  stored: unknown,
  expertOf: (expertId: string) => LearningSeriesExpertFacts | undefined,
): LearningFieldIssue[] {
  const issues: LearningFieldIssue[] = [];
  const p = (stored ?? {}) as Record<string, unknown>;
  const hasSource = (raw: unknown): boolean => {
    const part = (raw ?? {}) as Record<string, unknown>;
    return filled(part["provider"]) && filled(part["embedRef"]) && filled(part["durationSec"]);
  };
  if (!hasSource(p["intro"]))
    issues.push({ path: "payload.intro.source", message: "set the intro's video source and length" });
  const choice = (p["choice"] ?? {}) as Record<string, unknown>;
  if (!filled(choice["heading"]))
    issues.push({ path: "payload.choice.heading", message: "write the choice heading" });
  if (!filled(choice["prompt"]))
    issues.push({ path: "payload.choice.prompt", message: "write the choice prompt line" });
  const options = Array.isArray(p["options"]) ? (p["options"] as unknown[]) : [];
  if (options.length < 2)
    issues.push({ path: "payload.options", message: "a series has at least two options" });
  options.forEach((raw, i) => {
    const o = (raw ?? {}) as Record<string, unknown>;
    const expertId = o["expertId"];
    const expert = typeof expertId === "string" ? expertOf(expertId) : undefined;
    if (!expert || !expert.publishable)
      issues.push({
        path: `payload.options.${i}.expertId`,
        message: "pick a published expert of the registry",
      });
    else if (!expert.hasPhoto)
      issues.push({
        path: `payload.options.${i}.expertId`,
        message: "the expert has no photo in the registry",
      });
    if (!filled(o["approach"]))
      issues.push({ path: `payload.options.${i}.approach`, message: "write the approach" });
    if (!hasSource(raw))
      issues.push({
        path: `payload.options.${i}.source`,
        message: "set the branch's video source and length",
      });
  });
  return issues;
}

/**
 * EARS-4 — what a lesson still misses before it may be published: at least one
 * step, every step's required payload, and — where the resolved rules require
 * one — the exit test and the entry test.
 */
export function publishRequirements(
  lesson: LearningLessonModel,
  layers: LearningLayers,
  path: Parameters<LearningLayers["resolve"]>[1],
  /** The step's stored payload as an admin wrote it (a test's questions included). */
  storedPayloadOf: (stepId: string) => unknown,
  /** Whether the step's 012 media object is uploaded (a type with media requires it). */
  hasMedia: (stepId: string) => boolean,
  /** Whether the step's provider source is set (a provider-sourced type requires it). */
  hasSource: (stepId: string) => boolean,
  /** EARS-36 — a series option's expert as the registry holds it; undefined = unknown. */
  seriesExpertOf: (expertId: string) => LearningSeriesExpertFacts | undefined = () =>
    undefined,
): LearningFieldIssue[] {
  const issues: LearningFieldIssue[] = [];
  if (lesson.steps.length === 0)
    issues.push({ path: "steps", message: "a lesson has at least one step" });
  lesson.steps.forEach((step, i) => {
    if (step.type === "interactive-series") {
      // The stored series carries server-held part ids and sources, so it is
      // judged by its publish items, not by the write schema.
      for (const issue of seriesPublishIssues(storedPayloadOf(step.id), seriesExpertOf))
        issues.push({ path: `steps.${i}.${issue.path}`, message: issue.message });
      return;
    }
    const check = validateStepPayload(step.type, storedPayloadOf(step.id), "stored");
    if (!check.ok) {
      for (const issue of check.issues)
        issues.push({
          path: `steps.${i}.${issue.path}`,
          message: issue.message,
        });
    }
    if (elementType(step.type)?.media && !hasMedia(step.id)) {
      issues.push({
        path: `steps.${i}.media`,
        message: "upload the step's file",
      });
    }
    if (elementType(step.type)?.providerSource && !hasSource(step.id)) {
      issues.push({
        path: `steps.${i}.source`,
        message: "set the video's provider and id",
      });
    }
  });
  if (
    layers.value("test.exitRequired", path) &&
    !lesson.steps.some(isExitTest)
  ) {
    issues.push({
      path: "exitTest",
      message: "the rules require an exit test",
    });
  }
  if (
    layers.value("test.entryRequired", path) &&
    !lesson.steps.some(isEntryTest)
  ) {
    issues.push({
      path: "entryTest",
      message: "the rules require an entry test",
    });
  }
  return issues;
}
