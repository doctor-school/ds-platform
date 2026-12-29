import { createZodDto } from "nestjs-zod";
import {
  LearningAttemptResultSchema,
  LearningAttemptSchema,
  LearningCourseAdminSchema,
  LearningCourseCompositionSchema,
  LearningCourseListSchema,
  LearningCoursePathSchema,
  LearningFeedbackListSchema,
  LearningFeedbackReceiptSchema,
  LearningLessonAdminSchema,
  LearningLessonRatingSchema,
  LearningLessonReadSchema,
  LearningMentoringRequestListSchema,
  LearningMentoringRequestSchema,
  LearningModuleAdminSchema,
  LearningOwnReviewSchema,
  LearningOwnReviewsSchema,
  LearningPresetListSchema,
  LearningLessonEventMarkSchema,
  LearningPresetSchema,
  LearningReviewAdminSchema,
  LearningReviewListSchema,
  LearningRuleChangePreviewSchema,
  LearningSchoolAdminDetailSchema,
  LearningSchoolAdminSchema,
  LearningSchoolInterestSchema,
  LearningSchoolListSchema,
  LearningSchoolReadSchema,
  LearningSchoolReviewsSchema,
  LearningScopeRulesSchema,
  LearningStepAdminSchema,
  LearningVideoUploadSchema,
  StartLearningVideoUploadResponseSchema,
  LearningStepReadSchema,
  LearningTestOutReadSchema,
  LearningTestOutResultSchema,
  RecordLearningFactResponseSchema,
} from "@ds/schemas";

// 024 EARS-25 (#4011) — the response DTOs of every learning route, so the
// generated `@ds/api-client` types each body from the `@ds/schemas` SSOT.

// Public + doctor reads and writes.
export class LearningCoursePathDto extends createZodDto(
  LearningCoursePathSchema,
) {}
export class LearningSchoolReadDto extends createZodDto(
  LearningSchoolReadSchema,
) {}
export class LearningLessonReadDto extends createZodDto(
  LearningLessonReadSchema,
) {}
export class LearningStepReadDto extends createZodDto(LearningStepReadSchema) {}
export class RecordLearningFactResponseDto extends createZodDto(
  RecordLearningFactResponseSchema,
) {}
export class LearningSchoolInterestDto extends createZodDto(
  LearningSchoolInterestSchema,
) {}
export class LearningMentoringRequestDto extends createZodDto(
  LearningMentoringRequestSchema,
) {}
export class LearningSchoolReviewsDto extends createZodDto(
  LearningSchoolReviewsSchema,
) {}
export class LearningOwnReviewsDto extends createZodDto(
  LearningOwnReviewsSchema,
) {}
export class LearningOwnReviewDto extends createZodDto(
  LearningOwnReviewSchema,
) {}
export class LearningLessonRatingDto extends createZodDto(
  LearningLessonRatingSchema,
) {}
export class LearningFeedbackReceiptDto extends createZodDto(
  LearningFeedbackReceiptSchema,
) {}
export class LearningAttemptDto extends createZodDto(LearningAttemptSchema) {}
export class LearningAttemptResultDto extends createZodDto(
  LearningAttemptResultSchema,
) {}
export class LearningTestOutReadDto extends createZodDto(
  LearningTestOutReadSchema,
) {}
export class LearningTestOutResultDto extends createZodDto(
  LearningTestOutResultSchema,
) {}

// Admin.
export class LearningSchoolListDto extends createZodDto(
  LearningSchoolListSchema,
) {}
export class LearningSchoolAdminDto extends createZodDto(
  LearningSchoolAdminSchema,
) {}
export class LearningSchoolAdminDetailDto extends createZodDto(
  LearningSchoolAdminDetailSchema,
) {}
export class LearningCourseListDto extends createZodDto(
  LearningCourseListSchema,
) {}
export class LearningCourseAdminDto extends createZodDto(
  LearningCourseAdminSchema,
) {}
export class LearningCourseCompositionDto extends createZodDto(
  LearningCourseCompositionSchema,
) {}
export class LearningModuleAdminDto extends createZodDto(
  LearningModuleAdminSchema,
) {}
export class LearningLessonAdminDto extends createZodDto(
  LearningLessonAdminSchema,
) {}
export class LearningFeedbackListDto extends createZodDto(
  LearningFeedbackListSchema,
) {}
export class LearningMentoringRequestListDto extends createZodDto(
  LearningMentoringRequestListSchema,
) {}
export class LearningReviewListDto extends createZodDto(
  LearningReviewListSchema,
) {}
export class LearningReviewAdminDto extends createZodDto(
  LearningReviewAdminSchema,
) {}
export class LearningVideoUploadDto extends createZodDto(
  LearningVideoUploadSchema,
) {}
export class StartLearningVideoUploadResponseDto extends createZodDto(
  StartLearningVideoUploadResponseSchema,
) {}
export class LearningStepAdminDto extends createZodDto(
  LearningStepAdminSchema,
) {}
export class LearningPresetListDto extends createZodDto(
  LearningPresetListSchema,
) {}
export class LearningScopeRulesDto extends createZodDto(
  LearningScopeRulesSchema,
) {}
export class LearningPresetDto extends createZodDto(LearningPresetSchema) {}
export class LearningLessonEventMarkDto extends createZodDto(
  LearningLessonEventMarkSchema,
) {}
export class LearningRuleChangePreviewDto extends createZodDto(
  LearningRuleChangePreviewSchema,
) {}
