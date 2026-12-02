# Skill names from the job ad

Owner's picks (26 Nov, confirmed 2 Dec 2026), after "Define AI success metrics" was proposed as a skill:
1. A skill name is a short noun of 1 to 3 words, the way ATS filters search: no leading verb, no sentence, no level or years. One rule in every place that names a skill.
2. In tailoring, always in the job ad's language. (Enrich has no ad: it stays in the CV's language.)
3. Technical and professional skills are kept apart, with the Enrich rule.
4. No duplicates or near-duplicates ("Recruiting" next to "Recruitment", "Power-BI" next to "Power BI").
5. Efficient: no new AI call; the rule is one shared text and one shared compare.

## Task 1: One naming rule and one compare, used everywhere

Goal: a new module holds the skill-name rule (text for prompts, with the language as a parameter), the group rule, and `sameSkill`, the compare that ignores case, diacritics, spaces and hyphens. The Enrich skills prompt, the tailoring skills prompt and the gap/all-roles question prompts use the rule; the tailoring prompts say the job ad's language; Enrich says the CV's language. Every place that checks "already on the CV" uses `sameSkill` (enrich/skills.ts, tailor/section-pass.ts, tailor/accept.ts, tailor/review-item.ts).

Acceptance tests:
- `sameSkill("Power-BI") === sameSkill("power bi")`, `sameSkill("Comunicare") === sameSkill("comunicáre")`.
- The tailoring skills prompt and the gap prompt contain the rule with "job ad's language"; the Enrich prompt contains it with "CV's language".
- accept: a new skill "Power-BI" is not added when the CV has "Power BI".
- Enrich: a suggestion "power-bi" is dropped when the CV lists "Power BI".

```
files: apps/api/src/enrich/skills-prompts.ts, apps/api/src/enrich/skills.ts, apps/api/src/tailor/section-prompts.ts, apps/api/src/tailor/question-prompts.ts, apps/api/src/tailor/section-pass.ts, apps/api/src/tailor/accept.ts, apps/api/src/tailor/review-item.ts, and their tests
new_files: apps/api/src/skill-name.ts, apps/api/src/skill-name.test.ts
deps: none
size: ~120 lines
```

## Task 2: A new skill from tailoring goes in its group

Goal: the tailoring skills step returns a new skill with field "technicalSkills" or "professionalSkills" (the group rule from Task 1), and accept adds it to that list. A new skill with field "name" (older runs) still goes to technical.

Acceptance tests:
- section pass keeps a new-skill proposal with field "professionalSkills".
- accept adds a "professionalSkills" new skill to professionalSkills, a "technicalSkills" one to technicalSkills, a "name" one to technicalSkills.

```
files: apps/api/src/tailor/section-pass.ts, apps/api/src/tailor/section-prompts.ts, apps/api/src/tailor/accept.ts, and their tests
new_files: none
deps: Task 1
size: ~40 lines
```
