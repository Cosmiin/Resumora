import type { CategoryKey } from "@resumora/shared";
import type { MessageKey } from "../i18n/en.ts";

/** The sections that can be flagged as missing or worth adding, each with the copy that says why. */
const WHY: Partial<Record<CategoryKey, MessageKey>> = {
  header: "cv.why.header",
  summary: "cv.why.summary",
  achievements: "cv.why.achievements",
  experience: "cv.why.experience",
  skills: "cv.why.skills",
  education: "cv.why.education",
  languages: "cv.why.languages",
};

/** Why a flagged section is worth adding, in the interface language; empty for a section that is never flagged. */
export function sectionWhy(key: CategoryKey, t: (key: MessageKey) => string): string {
  const message = WHY[key];
  return message ? t(message) : "";
}
