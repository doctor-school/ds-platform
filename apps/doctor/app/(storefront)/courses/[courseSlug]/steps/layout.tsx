import { StepsLayout, type StepsLayoutProps } from "@ds/learning/ui";

/** 024 EARS-16 — the lesson's podcast plays on while the step page under it changes. */
export default function DoctorStepsLayout(props: StepsLayoutProps["route"]) {
  return <StepsLayout route={props} />;
}
