// `@ds/learning/ui` — the doctor's course path and step screens (024 design §1, §8).
export type { LearningHostConfig } from "./host-config";
export { CoursePath, type CoursePathProps } from "./course-path";
export { StepScreen, type StepScreenProps } from "./step-screen";
export { LessonPodcastProvider } from "./lesson-podcast";
export { CoursePathPage, SchoolPage, StepPage } from "./pages";
export { SchoolScreen, SchoolScreenSkeleton, type SchoolScreenProps } from "./school-screen";
export { CourseHeader } from "./course-header";
export {
  courseCard,
  schoolCourseCard,
  type CourseCardPlace,
  type CourseCardSource,
} from "./school-cards";
export { buildPathView } from "./path-view";
export {
  LEARNING_UI_COPY,
  SCHOOL_UI_COPY,
  academicHoursText,
} from "./learning-ui-copy";
