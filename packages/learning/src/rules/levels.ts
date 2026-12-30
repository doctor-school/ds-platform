import type { LearningScopeKind, LearningSettingKey } from "@ds/schemas";

/**
 * Which layers may hold a key (024-design §3 «Levels»); a key not named here
 * may be set on any. The one list the write validates against and the rules
 * editor offers a change by.
 */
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

/** Whether a scope's own layer may hold the setting. */
export const settingAllowedAt = (
  key: LearningSettingKey,
  level: LearningScopeKind,
): boolean => KEY_LEVELS[key]?.includes(level) ?? true;
