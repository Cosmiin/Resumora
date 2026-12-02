// How a skill is named and compared, in one place (owner's picks, 26 Nov / 2 Dec 2026, after "Define AI success
// metrics" was proposed as a skill). Every prompt that names a skill uses skillNameRule; every "already on the CV"
// check uses sameSkill. Tailoring names skills in the job ad's language; Enrich, which has no ad, in the CV's.

/** The naming rule for a prompt. `language` finishes the sentence: "in the job ad's language", "in the CV's language". */
export const skillNameRule = (language: string) =>
  `A skill name is the shortest, most recognisable name for the skill, the one CVs, job ads and ATS filters use, ${language}: a noun of 1 to 3 words. ` +
  `Never a sentence or a task: no verb at the start ("Define AI success metrics" is "AI success metrics"), no "Experience with" or "Ability to", no level ("advanced") or number of years. ` +
  `A tool's or product's own name stays exactly as written (Power BI, Make.com). A language, a degree, a certificate or a personal trait ("team player") is never a skill. ` +
  `Never a skill the CV already lists, also under another name or spelling ("Recruiting" is "Recruitment", "Power-BI" is "Power BI").`;

/** Where a skill goes: the same split as the CV's two lists (packages/shared/src/cv.ts). */
export const SKILL_GROUP_RULE = `technicalSkills: named software, apps, platforms, systems, programming languages, equipment and technologies.
professionalSkills: work capabilities, methods, domain expertise, interpersonal and self-management skills. An activity, method or practice is professional ("recruitment", "onboarding", "KPI reviews", "AI success metrics"), never technical.`;

/** One skill, however it is spelled: case, accents, spaces and hyphens don't count ("Power-BI" is "power bi"). */
export const sameSkill = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[\s-]+/g, "");
