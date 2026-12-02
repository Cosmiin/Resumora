/**
 * How a CV is voiced in the language it is written in. One rule for every prompt that writes CV text (the
 * translation, the section writers), so a translated line and a tailored one read the same.
 *
 * Found by reading real output on 2 Dec 2026: a Romanian CV translated into English came back with every line
 * starting with "I" ("I post approximately 180 supplier invoices…"), and an English CV's summary written in Romanian
 * came back in the third person ("A construit endpoint-uri REST…") above lines in the first ("Am construit…").
 */
export const CV_VOICE = `Voice: a CV speaks in the first person without ever saying "I". In English, every line and the summary start with the verb or a noun phrase and never use "I", "my", "me" or "we" ("Post about 180 supplier invoices a month", "Reconciled bank statements", "Accountant with experience in…", "Work carefully with supporting documents"). In Romanian, use first-person verbs without the pronoun ("Înregistrez…", "Am construit…"), never the third person ("A construit…", "Construiește…"). The summary uses the same voice as the lines.`;

/**
 * Which English words may stay in a CV written in another language. Found by reading real output on 2 Dec 2026: an
 * English CV written in Romanian kept ordinary English phrases inside Romanian sentences ("am documentat pașii de
 * recuperare pentru support engineers", "împreună cu senior engineers", "măsurat în production request logs").
 */
export const CV_BORROWED_WORDS = `Words from English in a CV written in another language: keep in English only the names of tools, technologies and methods ("PostgreSQL", "REST API", "code review", "on-call") and the terms the job ad itself writes in English. Everything else is written in the CV's language, the way a recruiter there says it: people, roles inside a sentence, documents and ordinary phrases are translated ("pentru inginerii de suport", not "pentru support engineers"; "împreună cu inginerii seniori", not "împreună cu senior engineers"; "în jurnalele de cereri din producție", not "în production request logs"; "teste de integrare" unless the ad writes "integration tests"). Skill names follow the same rule.`;
