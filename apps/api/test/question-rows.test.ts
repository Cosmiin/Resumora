import { describe, expect, it } from "vitest";
import {
  computeMatchScore, emptyCv, raisedBy, type CvContent, type Experience, type JobExtraction, type MatchLabel, type MatchScore, type TailorQuestion as Question,
} from "@resumora/shared";
import { certificateKey, languageKey, type BankRow } from "../src/tailor/answer-bank.ts";
import {
  certificateLineOf, certificateRows, enrichedRoles, keptUse, knownUse, MAX_NEW_ROWS, onePerCertificate, pickRows, refreshKnown, rowCandidates, type RowDraft,
} from "../src/tailor/question-rows.ts";

type Requirement = JobExtraction["requirements"][number];
const line = (text: string, kind: Requirement["kind"] = "nice", category: Requirement["category"] = "skill"): Requirement => ({ text, kind, category });
const jobWith = (requirements: Requirement[], keywords: string[] = [], keywordForms?: JobExtraction["keywordForms"]): JobExtraction => ({
  title: "Analyst", company: "Northwind", location: null, workMode: "remote", employmentType: "full_time", seniority: "unknown", salary: null,
  isJobPosting: true, applyBy: null, benefits: [], summary: "", responsibilities: [], requirements, keywords, ...(keywordForms ? { keywordForms } : {}),
});

type Status = MatchLabel["status"];
const label = (ref: string, status: Status = "missing"): MatchLabel =>
  ({ ref, kind: ref.startsWith("k:") ? "keyword" : "requirement", status, evidence: status === "missing" ? null : "shown", inferred: false });
/** The job's score with every requirement and keyword missing, but for the ones named. */
const scoreOf = (job: JobExtraction, states: Record<string, Status> = {}): MatchScore => computeMatchScore({
  job, cvSeniority: null, keptInferred: new Set(), cvHash: "cv",
  labels: [...job.requirements.map((_, index) => `r${index}`), ...(job.keywords ?? []).map((term) => `k:${term}`)].map((ref) => label(ref, states[ref])),
});

const role = (id: string, over: Partial<Experience> = {}): Experience => ({
  id, company: "Northwind", title: "Analyst", location: "", startDate: "2020-01", endDate: "2022-01", current: false, description: "", bullets: [], notes: [], ...over,
});
/** A CV with three roles and no language. */
const cvWith = (over: Partial<CvContent> = {}): CvContent => ({ ...emptyCv("en"), experience: [role("role-a"), role("role-b"), role("role-c")], ...over });
const speaks = (name: string, level = ""): CvContent["languages"][number] => ({ id: `language-${name}`, name, level });
const note = (answer: string, over: Partial<Experience["notes"][number]> = {}): Experience["notes"][number] =>
  ({ id: `note-${answer}`, question: "What did you work with?", answer, via: ["type"], askedAt: "2026-11-01T10:00:00.000Z", ...over });
const facts = (...items: string[]): Experience["facts"] => ({ items, fromNotes: "", updatedAt: "2026-11-01T10:00:00.000Z" });
const kept = (key: string, over: Partial<BankRow> = {}): BankRow =>
  ({ key, kind: "use", name: key, answer: "yes", roleIds: ["role-a"], jobId: null, updatedAt: "2026-12-01T00:00:00.000Z", ...over });

type Given = { states?: Record<string, Status>; score?: MatchScore; cv?: CvContent; bank?: BankRow[]; asked?: string[] };
/** The rows for a job: by default every label missing, the three-role CV, an empty bank, nothing asked before. */
const rowsOf = (job: JobExtraction, given: Given = {}): RowDraft[] => {
  const score = given.score ?? scoreOf(job, given.states);
  return rowCandidates({ score, labels: score.labels, job, cv: given.cv ?? cvWith(), bank: given.bank ?? [], ...(given.asked ? { asked: new Set(given.asked) } : {}) });
};
/** A row as these tests name it: its kind, the labels it stands for, and its keyword and language when it has one. */
const shape = (row: RowDraft) => ({ kind: row.kind, gaps: row.gaps, ...(row.term ? { term: row.term } : {}), ...(row.language ? { language: row.language } : {}) });

describe("the kind of row a label gets", () => {
  it("is a tick-the-roles row for a tool, skill, experience or other requirement and for a keyword, a yes-or-no row for a certificate, and none for education", () => {
    const job = jobWith([
      line("Data modelling for finance teams", "must", "skill"), line("Five years leading delivery teams", "nice", "experience"),
      line("Right to work in the EU", "must", "other"), line("A recognised project management certificate", "nice", "certification"),
      line("Degree in economics or statistics", "must", "education"),
    ], ["Kanban"]);
    const rows = rowsOf(job);
    expect(rows.map(shape)).toEqual([
      { kind: "skill", gaps: ["r0"] }, { kind: "skill", gaps: ["r1"] }, { kind: "skill", gaps: ["r2"] }, { kind: "holds", gaps: ["r3"] },
      { kind: "skill", gaps: ["k:Kanban"], term: "Kanban" },
    ]);
    expect(rows[0]!.requirement).toEqual({ ref: "r0", text: "Data modelling for finance teams", kind: "must", category: "skill" });
    expect(rows[3]!.requirement).toEqual({ ref: "r3", text: "A recognised project management certificate", kind: "nice", category: "certification" });
    expect(rows[4]!.requirement).toBeUndefined();
  });

  it("is one level row per language a language requirement still asks for, one row for a language asked twice, none when it names no language", () => {
    const job = jobWith([line("Fluent English", "must", "language"), line("English or German", "nice", "language"), line("Clear communication", "nice", "language")]);
    const rows = rowsOf(job);
    expect(rows.map(shape)).toEqual([{ kind: "level", gaps: ["r0", "r1"], language: "English" }, { kind: "level", gaps: ["r1"], language: "German" }]);
    expect(rows[0]!.requirement).toEqual({ ref: "r0", text: "Fluent English", kind: "must", category: "language" });
    // A lower level than asked is still asked about; the level asked, or a higher one, is not, whatever the label says.
    expect(rowsOf(job, { cv: cvWith({ languages: [speaks("English", "B1"), speaks("Germană", "C1")] }) }).map(shape))
      .toEqual([{ kind: "level", gaps: ["r0"], language: "English" }]);
    expect(rowsOf(job, { cv: cvWith({ languages: [speaks("Engleză", "C2")] }) })).toEqual([]);
  });

  it("is two level rows with the same requirement for 'English or German' when the CV has neither", () => {
    expect(rowsOf(jobWith([line("English or German", "must", "language")])).map(shape))
      .toEqual([{ kind: "level", gaps: ["r0"], language: "English" }, { kind: "level", gaps: ["r0"], language: "German" }]);
  });

  it("is that language's level row for a keyword that is a language's name: with the requirement naming it, alone when the CV lacks it, none when the CV lists it", () => {
    const both = jobWith([line("Fluent English", "must", "language")], ["English"]);
    expect(rowsOf(both).map(shape)).toEqual([{ kind: "level", gaps: ["r0", "k:English"], term: "English", language: "English" }]);
    const alone = jobWith([line("Stakeholder workshops")], ["English"]);
    expect(rowsOf(alone, { states: { r0: "met" } }).map(shape)).toEqual([{ kind: "level", gaps: ["k:English"], term: "English", language: "English" }]);
    // The CV lists it under its Romanian name: nothing to ask, though the word "English" is nowhere on the CV.
    expect(rowsOf(alone, { states: { r0: "met" }, cv: cvWith({ languages: [speaks("Engleză", "B2")] }) })).toEqual([]);
    // The keyword in another language's spelling is the same language.
    expect(rowsOf(jobWith([], ["Engleză"])).map(shape)).toEqual([{ kind: "level", gaps: ["k:Engleză"], term: "Engleză", language: "English" }]);
  });

  it("have one row with a keyword that is the language with its level, or with how it is used", () => {
    const level = { kind: "level", gaps: ["r0", "k:German B2"], term: "German B2", language: "German" };
    const job = jobWith([line("German B2 or higher", "must", "language")], ["German B2"]);
    expect(rowsOf(job).map(shape)).toEqual([level]);
    // On the CV at a lower level it is still asked; at that level or above it is not, though the CV writes the name and the level apart.
    expect(rowsOf(job, { cv: cvWith({ languages: [speaks("German", "A2")] }) }).map(shape)).toEqual([level]);
    expect(rowsOf(job, { states: { r0: "met" }, cv: cvWith({ languages: [speaks("German", "C1")] }) })).toEqual([]);
    expect(rowsOf(jobWith([line("Clear written English", "nice", "language")], ["written English"])).map(shape))
      .toEqual([{ kind: "level", gaps: ["r0", "k:written English"], term: "written English", language: "English" }]);
    expect(rowsOf(jobWith([line("Stakeholder workshops")], ["limba engleză"]), { states: { r0: "met" } }).map(shape))
      .toEqual([{ kind: "level", gaps: ["k:limba engleză"], term: "limba engleză", language: "English" }]);
  });

  it("have one row with a keyword that names the language and stands in its line, whatever words it uses", () => {
    const job = jobWith([line("Anglais courant exigé", "must", "language")], ["anglais courant"]);
    expect(rowsOf(job).map(shape)).toEqual([{ kind: "level", gaps: ["r0", "k:anglais courant"], term: "anglais courant", language: "English" }]);
    // The line already met: nothing to ask about the keyword either.
    expect(rowsOf(job, { states: { r0: "met" }, cv: cvWith({ languages: [speaks("Engleză", "C1")] }) })).toEqual([]);
  });

  it("have no part in a keyword about something else that names one: it is asked as any other", () => {
    const job = jobWith([line("Fluent German", "must", "language"), line("Advice on German tax law")], ["German tax law"]);
    expect(rowsOf(job).map(shape)).toEqual([{ kind: "level", gaps: ["r0"], language: "German" }, { kind: "skill", gaps: ["r1", "k:German tax law"], term: "German tax law" }]);
  });

  it("each get their row from a keyword that names two of them", () => {
    expect(rowsOf(jobWith([], ["English and French"]), { cv: cvWith({ languages: [speaks("English", "C1")] }) }).map(shape))
      .toEqual([{ kind: "level", gaps: ["k:English and French"], term: "English and French", language: "French" }]);
    expect(rowsOf(jobWith([], ["English and French"])).map(shape)).toEqual([
      { kind: "level", gaps: ["k:English and French"], term: "English and French", language: "English" },
      { kind: "level", gaps: ["k:English and French"], term: "English and French", language: "French" },
    ]);
  });

  it("lists a row's requirements in the ad's order, then its keyword, whatever the order of the labels given", () => {
    const job = jobWith([line("Fluent English", "must", "language"), line("Process mapping"), line("English for client calls", "nice", "language")],
      ["English", "Kanban", "Engleză"]);
    const score = scoreOf(job);
    const rows = rowCandidates({ score, labels: [...score.labels].reverse(), job, cv: cvWith(), bank: [] });
    expect(rows.map(shape)).toEqual([
      { kind: "level", gaps: ["r0", "r2", "k:English", "k:Engleză"], term: "English", language: "English" }, { kind: "skill", gaps: ["r1"] },
      { kind: "skill", gaps: ["k:Kanban"], term: "Kanban" },
    ]);
  });
});

describe("a keyword and the requirement that says the same thing", () => {
  it("are one row with both labels and the keyword as its term, when it is the one keyword of the job standing in that line", () => {
    const job = jobWith([line("Experience with Power BI", "must", "experience"), line("Stakeholder workshops")], ["Power BI", "Kanban"]);
    expect(rowsOf(job).map(shape)).toEqual([
      { kind: "skill", gaps: ["r0", "k:Power BI"], term: "Power BI" }, { kind: "skill", gaps: ["r1"] }, { kind: "skill", gaps: ["k:Kanban"], term: "Kanban" },
    ]);
    // The requirement already shown: the keyword keeps a row of its own.
    expect(rowsOf(job, { states: { r0: "met" } }).map(shape)).toEqual([{ kind: "skill", gaps: ["r1"] }, { kind: "skill", gaps: ["k:Power BI"], term: "Power BI" },
      { kind: "skill", gaps: ["k:Kanban"], term: "Kanban" }]);
  });

  it("are found under another form the job keeps for the keyword, and however the line spells it", () => {
    const job = jobWith([line("Experience in Business Intelligence"), line("Dashboards in PowerBI")], ["BI", "Power BI"], { BI: ["Business Intelligence"] });
    expect(rowsOf(job).map(shape)).toEqual([{ kind: "skill", gaps: ["r0", "k:BI"], term: "BI" }, { kind: "skill", gaps: ["r1", "k:Power BI"], term: "Power BI" }]);
  });

  it("join in the first of two lines the keyword stands in; the second keeps its own row", () => {
    const job = jobWith([line("Stakeholder workshops"), line("Hands-on Airflow"), line("Airflow pipelines in production")], ["Airflow"]);
    expect(rowsOf(job).map(shape)).toEqual([{ kind: "skill", gaps: ["r0"] }, { kind: "skill", gaps: ["r1", "k:Airflow"], term: "Airflow" }, { kind: "skill", gaps: ["r2"] }]);
    // The first line already shown: the keyword joins the next one.
    expect(rowsOf(job, { states: { r1: "met" } }).map(shape)).toEqual([{ kind: "skill", gaps: ["r0"] }, { kind: "skill", gaps: ["r2", "k:Airflow"], term: "Airflow" }]);
  });

  it("join in a certificate's yes-or-no row too", () => {
    const job = jobWith([line("PMP certification is a plus", "nice", "certification")], ["PMP"]);
    expect(rowsOf(job).map(shape)).toEqual([{ kind: "holds", gaps: ["r0", "k:PMP"], term: "PMP" }]);
  });

  it("join in a certificate's row when the line's other keyword only stands inside the certificate's name: that one keeps a row of its own", () => {
    const certificate = line("Trello Certified Administrator", "nice", "certification");
    const keywords = ["Trello", "Trello Certified Administrator"];
    const held = { kind: "holds", gaps: ["r0", "k:Trello Certified Administrator"], term: "Trello Certified Administrator" };
    expect(rowsOf(jobWith([certificate], keywords)).map(shape)).toEqual([held, { kind: "skill", gaps: ["k:Trello"], term: "Trello" }]);
    // The tool joins the line that asks for it.
    expect(rowsOf(jobWith([certificate, line("Boards in Trello")], keywords)).map(shape)).toEqual([held, { kind: "skill", gaps: ["r1", "k:Trello"], term: "Trello" }]);
    // Also when the certificate's name holds another form of the tool's.
    const short = jobWith([line("Business Intelligence Certified Analyst", "nice", "certification")], ["BI", "Business Intelligence Certified Analyst"], { BI: ["Business Intelligence"] });
    expect(rowsOf(short).map(shape)).toEqual([
      { kind: "holds", gaps: ["r0", "k:Business Intelligence Certified Analyst"], term: "Business Intelligence Certified Analyst" },
      { kind: "skill", gaps: ["k:BI"], term: "BI" },
    ]);
    // The certificate's own keyword already shown: the tool still says something else than the line.
    expect(rowsOf(jobWith([certificate], keywords), { states: { "k:Trello Certified Administrator": "met" } }).map(shape))
      .toEqual([{ kind: "holds", gaps: ["r0"] }, { kind: "skill", gaps: ["k:Trello"], term: "Trello" }]);
  });

  it("do not join in a certificate's row when the line names both the shorter and the longer one: they are two certificates", () => {
    expect(rowsOf(jobWith([line("CSM or A-CSM certification", "nice", "certification")], ["CSM", "A-CSM"])).map(shape)).toEqual([
      { kind: "holds", gaps: ["r0"] }, { kind: "skill", gaps: ["k:CSM"], term: "CSM" }, { kind: "skill", gaps: ["k:A-CSM"], term: "A-CSM" },
    ]);
  });

  it("do not join in a certificate's row when two of the job's spellings of one name stand in it: neither is inside the other", () => {
    const job = jobWith([line("Power BI certification", "nice", "certification")], ["Power BI", "Power-BI"]);
    expect(rowsOf(job).map(shape)).toEqual([
      { kind: "holds", gaps: ["r0"] }, { kind: "skill", gaps: ["k:Power BI"], term: "Power BI" }, { kind: "skill", gaps: ["k:Power-BI"], term: "Power-BI" },
    ]);
  });

  it("are read as before in a tick-the-roles line, also when one keyword stands inside the other: both rows stand for the line", () => {
    const job = jobWith([line("Reports in Power BI Desktop")], ["Power BI", "Power BI Desktop"]);
    expect(rowsOf(job).map(shape)).toEqual([
      { kind: "skill", gaps: ["r0", "k:Power BI"], term: "Power BI" }, { kind: "skill", gaps: ["r0", "k:Power BI Desktop"], term: "Power BI Desktop" },
    ]);
  });

  it("never join in a language's or an education line", () => {
    const job = jobWith([line("Fluent English for stakeholder workshops", "must", "language"), line("A degree in finance", "nice", "education")], ["stakeholder workshops", "finance"]);
    expect(rowsOf(job).map(shape)).toEqual([
      { kind: "level", gaps: ["r0"], language: "English" }, { kind: "skill", gaps: ["k:stakeholder workshops"], term: "stakeholder workshops" },
      { kind: "skill", gaps: ["k:finance"], term: "finance" },
    ]);
  });
});

describe("a line that names several of the job's keywords", () => {
  const tools = jobWith([line("Dashboards in Tableau or Looker", "must")], ["Tableau", "Looker"]);
  const models = jobWith([line("dbt and Snowflake modelling")], ["dbt", "Snowflake"]);

  it("is asked through them: each keyword's row stands for the line too, and the line has no row of its own", () => {
    const rows = rowsOf(tools);
    expect(rows.map(shape)).toEqual([
      { kind: "skill", gaps: ["r0", "k:Tableau"], term: "Tableau" }, { kind: "skill", gaps: ["r0", "k:Looker"], term: "Looker" },
    ]);
    for (const row of rows) {
      expect(row.requirement).toEqual({ ref: "r0", text: "Dashboards in Tableau or Looker", kind: "must", category: "skill" });
      expect(row.must).toBe(true);
    }
  });

  it("is asked through the one keyword that still has a row, when the CV already shows the other", () => {
    expect(rowsOf(models, { states: { "k:dbt": "met" } }).map(shape)).toEqual([{ kind: "skill", gaps: ["r0", "k:Snowflake"], term: "Snowflake" }]);
  });

  it("counts a keyword the CV already shows among its keywords: it is asked through the other one, beside the line that one is alone in", () => {
    const job = jobWith([line("dbt and Snowflake modelling"), line("Snowflake warehousing")], ["dbt", "Snowflake"]);
    expect(rowsOf(job, { states: { "k:dbt": "met" } }).map(shape)).toEqual([{ kind: "skill", gaps: ["r0", "r1", "k:Snowflake"], term: "Snowflake" }]);
  });

  it("keeps its own row, without a term, when none of its keywords has one: all shown, or all asked before", () => {
    expect(rowsOf(models, { states: { "k:dbt": "met", "k:Snowflake": "met" } }).map(shape)).toEqual([{ kind: "skill", gaps: ["r0"] }]);
    expect(rowsOf(models, { asked: ["k:dbt", "k:snowflake"] }).map(shape)).toEqual([{ kind: "skill", gaps: ["r0"] }]);
  });

  it("joins the row of a keyword that already stands for the line it is alone in: both lines in the ad's order, then the keyword", () => {
    const job = jobWith([line("Airflow and dbt pipelines"), line("Hands-on Airflow", "must")], ["Airflow", "dbt"]);
    const rows = rowsOf(job);
    expect(rows.map(shape)).toEqual([
      { kind: "skill", gaps: ["r0", "r1", "k:Airflow"], term: "Airflow" }, { kind: "skill", gaps: ["r0", "k:dbt"], term: "dbt" },
    ]);
    // The row's requirement is its first line in the ad's order; one must-have among its lines makes it one.
    expect(rows[0]!.requirement?.ref).toBe("r0");
    expect(rows.map((row) => row.must)).toEqual([true, false]);
  });

  it("is worth the line and the keyword together to each of its rows, and stands where the line does", () => {
    const score = scoreOf(tools);
    const [first, second] = rowsOf(tools, { score });
    expect(first!.points).toBe(raisedBy(score, tools, ["r0", "k:Tableau"]));
    expect(first!.points).toBeGreaterThan(raisedBy(score, tools, ["k:Tableau"]));
    expect(first!.points).toBeGreaterThan(raisedBy(score, tools, ["r0"]));
    expect([first!.place, second!.place]).toEqual([0, 0]);
  });

  it("is still asked through a row whose answer is already known by its keyword", () => {
    const rows = rowsOf(tools, { bank: [kept("tableau", { answer: "no", roleIds: [] })] });
    expect(rows.map((row) => [row.gaps, row.known?.value])).toEqual([[["r0", "k:Tableau"], "No"], [["r0", "k:Looker"], undefined]]);
  });

  it("keeps its yes-or-no row when it is a certificate's line: the keywords' rows never stand for it", () => {
    const job = jobWith([line("PMP or PRINCE2 certification", "nice", "certification")], ["PMP", "PRINCE2"]);
    expect(rowsOf(job).map(shape)).toEqual([
      { kind: "holds", gaps: ["r0"] }, { kind: "skill", gaps: ["k:PMP"], term: "PMP" }, { kind: "skill", gaps: ["k:PRINCE2"], term: "PRINCE2" },
    ]);
  });

  it("is not asked through a keyword that joined a certificate's row, nor through one that is a language's name", () => {
    const job = jobWith([line("PMP certification", "nice", "certification"), line("Delivery with PMP or Scrum")], ["PMP", "Scrum"]);
    expect(rowsOf(job).map(shape)).toEqual([{ kind: "holds", gaps: ["r0", "k:PMP"], term: "PMP" }, { kind: "skill", gaps: ["r1", "k:Scrum"], term: "Scrum" }]);
    // Scrum already shown: the certificate's row is the only one left with a keyword of the line, and the line keeps its own.
    expect(rowsOf(job, { states: { "k:Scrum": "met" } }).map(shape)).toEqual([{ kind: "holds", gaps: ["r0", "k:PMP"], term: "PMP" }, { kind: "skill", gaps: ["r1"] }]);
    const spoken = jobWith([line("Workshops in English and German")], ["English", "German"]);
    expect(rowsOf(spoken).map(shape)).toEqual([
      { kind: "skill", gaps: ["r0"] }, { kind: "level", gaps: ["k:English"], term: "English", language: "English" },
      { kind: "level", gaps: ["k:German"], term: "German", language: "German" },
    ]);
  });
});

describe("certificates, once the wording has said which keywords are certificates themselves", () => {
  /** The job's rows after the wording: the keywords in `called` came back as certificates. */
  const settled = (job: JobExtraction, called: string[], given: Given = {}) =>
    certificateRows(rowsOf(job, given), (row) => called.includes(row.term ?? ""), { score: given.score ?? scoreOf(job, given.states), job });
  const either = line("PMP or CAPM certification", "must", "certification");

  it("are asked about once each: every one stands for the line that names it, and the line has no row of its own", () => {
    const job = jobWith([line("Vendor negotiations"), either], ["PMP", "CAPM"]);
    const rows = settled(job, ["PMP", "CAPM"]);
    expect(rows.map(shape)).toEqual([
      { kind: "skill", gaps: ["r0"] }, { kind: "holds", gaps: ["r1", "k:PMP"], term: "PMP" }, { kind: "holds", gaps: ["r1", "k:CAPM"], term: "CAPM" },
    ]);
    for (const row of rows.slice(1)) {
      expect(row).toMatchObject({ requirement: { ref: "r1", text: "PMP or CAPM certification", kind: "must", category: "certification" }, must: true, place: 1 });
      expect(row.points).toBe(raisedBy(scoreOf(job), job, row.gaps));
      // The key it had as a tool is not a certificate's.
      expect(row).not.toHaveProperty("bankKey");
    }
  });

  it("are told apart by the line that asks for them: the first one that names the keyword, not one that holds it inside a longer name", () => {
    const job = jobWith([line("Automations in Zapier"), line("Zapier Certified Expert certification", "must", "certification"), either, line("PMP certificate, renewed", "nice", "certification")],
      ["Zapier", "Zapier Certified Expert", "PMP", "CAPM"]);
    expect(["Zapier", "Zapier Certified Expert", "PMP", "CAPM", "Trello"].map(certificateLineOf(job))).toEqual([
      undefined, "Zapier Certified Expert certification", "PMP or CAPM certification", "PMP or CAPM certification", undefined,
    ]);
  });

  it("leave the rows as they are when the keywords are tools", () => {
    const job = jobWith([line("Google Analytics or Google Ads certification", "nice", "certification")], ["Google Analytics", "Google Ads"]);
    expect(settled(job, [])).toEqual(rowsOf(job));
    // One of the two is a certificate: the line is asked through it, the tool by ticking roles.
    const mixed = jobWith([line("CAPM or Google Ads certification", "nice", "certification")], ["CAPM", "Google Ads"]);
    expect(settled(mixed, ["CAPM"]).map(shape)).toEqual([{ kind: "holds", gaps: ["r0", "k:CAPM"], term: "CAPM" }, { kind: "skill", gaps: ["k:Google Ads"], term: "Google Ads" }]);
  });

  it("are never a keyword that no certificate's line names, nor one that has a line of its own", () => {
    const standard = jobWith([line("Quality work in a factory")], ["ISO 9001"]);
    expect(settled(standard, ["ISO 9001"])).toEqual(rowsOf(standard));
    const method = jobWith([either, line("Planning by the PMP method")], ["PMP", "CAPM"]);
    expect(settled(method, ["PMP", "CAPM"]).map(shape)).toEqual([
      { kind: "skill", gaps: ["r1", "k:PMP"], term: "PMP" }, { kind: "holds", gaps: ["r0", "k:CAPM"], term: "CAPM" },
    ]);
  });

  it("stand for no line that is already met", () => {
    const rows = settled(jobWith([either], ["PMP", "CAPM"]), ["CAPM"], { states: { r0: "met", "k:PMP": "met" } });
    expect(rows.map(shape)).toEqual([{ kind: "holds", gaps: ["k:CAPM"], term: "CAPM" }]);
    expect(rows[0]).not.toHaveProperty("requirement");
  });

  it("are one row for a certificate that two lines ask for", () => {
    const twice = [line("PMP certification", "nice", "certification"), line("PMP certificate, renewed", "must", "certification")];
    const rows = settled(jobWith(twice, ["PMP"]), []);
    expect(rows.map(shape)).toEqual([{ kind: "holds", gaps: ["r0", "r1", "k:PMP"], term: "PMP" }]);
    expect(rows[0]).toMatchObject({ requirement: { ref: "r0" }, must: true, place: 0, points: raisedBy(scoreOf(jobWith(twice, ["PMP"])), jobWith(twice, ["PMP"]), ["r0", "r1", "k:PMP"]) });
    expect(settled(jobWith([twice[0]!, either], ["PMP", "CAPM"]), ["CAPM"]).map(shape)).toEqual([
      { kind: "holds", gaps: ["r0", "r1", "k:PMP"], term: "PMP" }, { kind: "holds", gaps: ["r1", "k:CAPM"], term: "CAPM" },
    ]);
  });

  it("are one row for a name and the longer one it stands in; two when the line names both", () => {
    const longer = jobWith([line("ITIL 4 Foundation", "nice", "certification")], ["ITIL", "ITIL 4 Foundation"]);
    expect(settled(longer, ["ITIL"]).map(shape)).toEqual([{ kind: "holds", gaps: ["r0", "k:ITIL 4 Foundation", "k:ITIL"], term: "ITIL 4 Foundation" }]);
    // As a way of working it is another thing than the certificate named after it.
    expect(settled(longer, [])).toEqual(rowsOf(longer));
    const both = jobWith([line("CSM or A-CSM certification", "nice", "certification")], ["CSM", "A-CSM"]);
    expect(settled(both, ["CSM", "A-CSM"]).map(shape)).toEqual([
      { kind: "holds", gaps: ["r0", "k:CSM"], term: "CSM" }, { kind: "holds", gaps: ["r0", "k:A-CSM"], term: "A-CSM" },
    ]);
  });

  it("named alike are one row, with all their labels", () => {
    const job = jobWith([line("A project certificate", "nice", "certification"), line("Certified in projects", "must", "certification"), line("Vendor negotiations")]);
    const [first, second, skill] = rowsOf(job);
    const named = (row: RowDraft, bankKey: string) => ({ ...row, bankKey });
    const rows = onePerCertificate([named(first!, "cert:pmp"), named(skill!, "cert:pmp"), named(second!, "cert:pmp")], { score: scoreOf(job), job });
    expect(rows.map(shape)).toEqual([{ kind: "holds", gaps: ["r0", "r1"] }, { kind: "skill", gaps: ["r2"] }]);
    expect(rows[0]).toMatchObject({ requirement: { ref: "r0" }, must: true, bankKey: "cert:pmp", points: raisedBy(scoreOf(job), job, ["r0", "r1"]) });
    const apart = [named(first!, "cert:pmp"), named(second!, "cert:capm")];
    expect(onePerCertificate(apart, { score: scoreOf(job), job })).toEqual(apart);
  });
});

describe("a keyword that is the job's own title", () => {
  // The job these tests build is titled "Analyst": jobs read before the keywords had their own call keep the title among them.
  it("has no row and joins none, letter case, accents and spacing aside", () => {
    const job = jobWith([line("Stakeholder workshops")], ["Analyst", "Kanban"]);
    expect(rowsOf(job).map(shape)).toEqual([{ kind: "skill", gaps: ["r0"] }, { kind: "skill", gaps: ["k:Kanban"], term: "Kanban" }]);
    const spelled = { ...jobWith([line("Stakeholder workshops")], ["senior analyst", "Kanban"]), title: "Senior  Análýst" };
    expect(rowsOf(spelled).map(shape)).toEqual([{ kind: "skill", gaps: ["r0"] }, { kind: "skill", gaps: ["k:Kanban"], term: "Kanban" }]);
  });

  it("leaves the line that names it alone its own row, without a term; beside another keyword, that one's row stands for the line", () => {
    const job = jobWith([line("Three years as an analyst"), line("Analyst work on Kanban boards")], ["analyst", "Kanban"]);
    expect(rowsOf(job).map(shape)).toEqual([{ kind: "skill", gaps: ["r0"] }, { kind: "skill", gaps: ["r1", "k:Kanban"], term: "Kanban" }]);
  });

  it("is a keyword like any other when it only holds the title's words among others", () => {
    const job = jobWith([line("Stakeholder workshops")], ["Analyst reporting"]);
    expect(rowsOf(job).map(shape)).toEqual([{ kind: "skill", gaps: ["r0"] }, { kind: "skill", gaps: ["k:Analyst reporting"], term: "Analyst reporting" }]);
  });

  /** The keyword rows of a job with that title and those keywords. */
  const asked = (title: string, keywords: string[]) => rowsOf({ ...jobWith([], keywords), title }).map((row) => row.term);

  it("is also the role's name the title starts with: two words or more, up to the title's first bracket, comma, bar or spaced dash", () => {
    expect(asked("Support Team Lead (maternity cover) - Cluj", ["Support Team Lead", "Kanban"])).toEqual(["Kanban"]);
    for (const title of ["Product Analyst [m/f/d]", "Product Analyst, Growth", "Product Analyst | Remote", "Product Analyst - Growth", "Product Analyst – Growth", "Product Analyst — Growth"]) {
      expect(asked(title, ["product analyst", "Kanban"])).toEqual(["Kanban"]);
    }
  });

  it("is a keyword like any other when one word stands before the mark, when it is not what the title starts with, or when a hyphen joins two words", () => {
    // One word before a bracket or a dash can as well be a tool or a field: it is asked about.
    expect(asked("Python (Django) Developer", ["Python", "Django"])).toEqual(["Python", "Django"]);
    expect(asked("Sales - Account Executive", ["Sales"])).toEqual(["Sales"]);
    expect(asked("Senior Data Engineer (m/f/d)", ["Data Engineer"])).toEqual(["Data Engineer"]);
    expect(asked("Data Engineer, Machine Learning", ["Machine Learning"])).toEqual(["Machine Learning"]);
    expect(asked("Machine Learning-Ops Engineer", ["Machine Learning"])).toEqual(["Machine Learning"]);
  });
});

describe("the labels that are asked about", () => {
  const job = jobWith([line("Stakeholder workshops"), line("Process mapping"), line("Vendor negotiations")], ["Kanban", "Scrum", "Jira"]);

  it("are not the ones asked before, nor the ones the CV fully shows", () => {
    expect(rowsOf(job, { states: { r1: "met", "k:Scrum": "met" }, asked: ["r0", "k:kanban"] }).map((row) => row.gaps)).toEqual([["r2"], ["k:Jira"]]);
  });

  it("are the ones the CV shows only in part, or only through something similar", () => {
    expect(rowsOf(job, { states: { r0: "partial", r1: "met", r2: "met", "k:Kanban": "similar", "k:Scrum": "met", "k:Jira": "met" } }).map((row) => row.gaps))
      .toEqual([["r0"], ["k:Kanban"]]);
  });

  it("are no requirement of a score that read other lines than the job has now: its labels name other lines", () => {
    const edited = { ...job, requirements: [line("Budget ownership"), ...job.requirements.slice(1)] };
    expect(rowsOf(edited, { score: scoreOf(job) }).map((row) => row.gaps)).toEqual([["k:Kanban"], ["k:Scrum"], ["k:Jira"]]);
  });

  it("are no keyword the job no longer has", () => {
    const fewer = { ...job, keywords: ["Kanban", "Jira"] };
    expect(rowsOf(fewer, { score: scoreOf(job) }).map((row) => row.gaps)).toEqual([["k:Kanban"], ["k:Jira"]]);
  });

  it("are only the labels given, with the points counted on the score given", () => {
    const other = jobWith([line("Experience with Power BI", "must"), line("Stakeholder workshops")], ["Power BI", "Kanban"]);
    const score = scoreOf(other);
    const rows = rowCandidates({ score, labels: [score.labels[3]!, score.labels[1]!], job: other, cv: cvWith(), bank: [] });
    expect(rows.map((row) => [row.gaps, row.points, row.place])).toEqual([[["r1"], 21, 1], [["k:Kanban"], 19, 3]]);
  });
});

describe("what a row is worth and where it stands", () => {
  it("is what the match gains once the row's labels are shown, by the score's own formula, and the place of its first label in the score", () => {
    // Requirements weigh 50 and keywords 30 of this job's 80, and a must-have counts twice a nice-to-have: the first
    // row brings two thirds of the requirements and one of the two keywords.
    const job = jobWith([line("Experience with Power BI", "must"), line("Stakeholder workshops")], ["Power BI", "Kanban"]);
    expect(rowsOf(job).map((row) => [row.gaps[0], row.points, row.must, row.place])).toEqual([["r0", 60, true, 0], ["r1", 21, false, 1], ["k:Kanban", 19, false, 3]]);
  });

  it("is a must-have when one of its requirements is one, or when its keyword stands in a must-have's line", () => {
    const job = jobWith([
      line("Dashboards in Tableau or Looker", "must"), line("Fluent English", "nice", "language"), line("English for client calls", "must", "language"),
      line("Excel or Tableau for reporting"),
    ], ["Excel", "Tableau", "Looker"]);
    // The must-have's line is already shown, so no row stands for it: its two keywords are must-haves all the same.
    const rows = rowsOf(job, { states: { r0: "met" } });
    // Excel stands only in a nice-to-have's line: no must-have.
    expect(rows.map((row) => [row.gaps, row.must]))
      .toEqual([[["r1", "r2"], true], [["r3", "k:Excel"], false], [["r3", "k:Tableau"], true], [["k:Looker"], true]]);
    // The two rows of the nice-to-have's line are worth the same: the one whose keyword stands in the must-have's line comes first.
    expect(pickRows(rows).fresh.flatMap((row) => (row.term ? [row.term] : []))).toEqual(["Tableau", "Excel", "Looker"]);
  });

  it("is what lifting the cap is worth for a missing must-have that holds the match at 69, and nothing alone for what stands behind it", () => {
    const shown = ["Reporting", "Planning", "Modelling", "Forecasting", "Auditing", "Budgeting"].map((text) => line(text, "must"));
    const keywords = ["Kanban", "Scrum", "Jira", "Confluence", "Excel", "Python", "Airflow", "Looker", "Tableau", "Snowflake"];
    const job = jobWith([line("Fluent English", "must", "language"), ...shown], keywords);
    const states = Object.fromEntries([...shown.map((_, index) => `r${index + 1}`), ...keywords.slice(1).map((term) => `k:${term}`)].map((ref) => [ref, "met" as const]));
    const score = scoreOf(job, states);
    expect([score.total, score.capped]).toEqual([69, true]);
    const { fresh } = pickRows(rowsOf(job, { score }));
    expect(fresh.map((row) => [row.gaps[0], row.kind, row.points])).toEqual([["r0", "level", 28], ["k:Kanban", "skill", 0]]);
  });
});

describe("the rows that are asked", () => {
  // Must and nice requirements of all six categories, and 14 keywords of which two say what a line says.
  const job = jobWith([
    line("Advanced SQL for reporting", "must", "skill"), line("Five years leading delivery teams", "must", "experience"),
    line("Fluent English", "must", "language"), line("Right to work in the EU", "must", "other"),
    line("A recognised project management certificate", "must", "certification"), line("Data modelling for finance teams", "nice", "skill"),
    line("Experience in a regulated industry", "nice", "experience"), line("Degree in economics or statistics", "nice", "education"),
    line("German is a plus", "nice", "language"), line("Comfortable with on-call rotas", "nice", "other"),
    line("An agile coaching certificate is a plus", "nice", "certification"), line("Forecasting and scenario planning", "nice", "skill"),
    line("Vendor negotiations", "nice", "experience"), line("Process mapping", "nice", "skill"), line("Occasional travel to client sites", "nice", "other"),
  ], ["SQL", "Tableau", "Looker", "Airflow", "Snowflake", "dbt", "Python", "Excel", "Jira", "Confluence", "Kanban", "Process mapping", "Budgeting", "Procurement"]);

  it("are the 20 worth the most of 26 candidates, in points order, with the English level first when a missing must-have 'Fluent English' caps the match", () => {
    const score = scoreOf(job);
    expect(score.cappedBy).toContain("Fluent English");
    const rows = rowsOf(job, { score });
    expect(rows).toHaveLength(26);
    const { fresh, known } = pickRows(rows);
    expect(known).toEqual([]);
    expect(MAX_NEW_ROWS).toBe(20);
    expect(fresh).toHaveLength(20);
    expect(shape(fresh[0]!)).toEqual({ kind: "level", gaps: ["r2"], language: "English" });
    // Points first; among equals the must-haves, then the ad's order. The six keywords left out are worth the least.
    expect(fresh.map((row) => row.gaps[0])).toEqual([
      "r2", "r0", "r1", "r3", "r4", "r8", "r13", "r5", "r6", "r9", "r10", "r11", "r12", "r14",
      "k:Tableau", "k:Looker", "k:Airflow", "k:Snowflake", "k:dbt", "k:Python",
    ]);
    expect(fresh.map((row) => row.points)).toEqual([9, 8, 6, 6, 6, 6, 5, 3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2]);
    expect(fresh.slice(1, 7).map(shape)).toEqual([
      { kind: "skill", gaps: ["r0", "k:SQL"], term: "SQL" }, { kind: "skill", gaps: ["r1"] }, { kind: "skill", gaps: ["r3"] }, { kind: "holds", gaps: ["r4"] },
      { kind: "level", gaps: ["r8"], language: "German" }, { kind: "skill", gaps: ["r13", "k:Process mapping"], term: "Process mapping" },
    ]);
    const left = rows.filter((row) => !fresh.includes(row));
    expect(left.map((row) => row.gaps[0])).toEqual(["k:Excel", "k:Jira", "k:Confluence", "k:Kanban", "k:Budgeting", "k:Procurement"]);
  });

  it("come with every row whose answer is known beside them, in the same order and never cut", () => {
    const draft = (ref: string, points: number, over: Partial<RowDraft> = {}): RowDraft =>
      ({ kind: "skill", gaps: [ref], must: false, points, place: Number(ref.slice(1)), ...over });
    const known = { from: "bank" as const, value: "No" };
    const rows = [draft("r0", 1), draft("r1", 5, { known }), draft("r2", 5), draft("r3", 5, { must: true }), draft("r4", 9, { known }), draft("r5", 5, { must: true, known })];
    expect(pickRows(rows, 2)).toEqual({ fresh: [rows[3], rows[2]], known: [rows[4], rows[5], rows[1]] });
    expect(pickRows(rows).fresh).toEqual([rows[3], rows[2], rows[0]]);
    expect(pickRows([])).toEqual({ fresh: [], known: [] });
  });
});

describe("a kept answer about a tool or skill", () => {
  const cv = cvWith();

  it("is No for a kept no", () => {
    expect(knownUse([kept("tableau", { answer: "no", roleIds: [] })], "tableau", cv)).toEqual({ from: "bank", value: "No" });
  });

  it("is Yes with the kept roles the CV still has, in the CV's order, never with a role it lacks", () => {
    expect(knownUse([kept("looker"), kept("tableau", { roleIds: ["role-c", "gone", "role-a"] })], "tableau", cv))
      .toEqual({ from: "bank", value: "Yes", roleIds: ["role-a", "role-c"] });
  });

  it("is nothing when every kept role has left the CV, when nothing is kept under the key, and for a key kept as something else than a tool or skill", () => {
    expect(knownUse([kept("tableau", { roleIds: ["gone", "gone-too"] })], "tableau", cv)).toBeUndefined();
    expect(knownUse([kept("looker")], "tableau", cv)).toBeUndefined();
    expect(knownUse([], "tableau", cv)).toBeUndefined();
    expect(knownUse([kept("tableau", { kind: "holds" })], "tableau", cv)).toBeUndefined();
    expect(knownUse([kept("tableau", { kind: "holds", answer: "no", roleIds: [] })], "tableau", cv)).toBeUndefined();
  });

  it("is found under the name's own key, else by the name it carries: an answer kept under another name's key", () => {
    // Kept for "Adobe Photoshop", then asked and sent again as "Photoshop": the older key, the newer name.
    const renamed = kept("adobephotoshop", { name: "Photoshop" });
    expect(keptUse([kept("looker"), renamed], "Adobe Photoshop")).toBe(renamed);
    expect(keptUse([kept("looker"), renamed], "photo-shop")).toBe(renamed);
    // The name's own key comes first, wherever the two stand.
    const own = kept("photoshop");
    expect(keptUse([renamed, own], "Photoshop")).toBe(own);
    expect(keptUse([renamed], "Lightroom")).toBeUndefined();
    expect(keptUse([], "Photoshop")).toBeUndefined();
    // Only an answer about a tool or skill: a certificate or a language of that name is another thing.
    expect(keptUse([kept("photoshop", { kind: "holds" }), kept("lang:photoshop", { kind: "level", name: "Photoshop", answer: "B2" })], "Photoshop")).toBeUndefined();
  });
});

describe("the roles the enrichment already names a tool or skill in", () => {
  it("are the roles with the term, as a whole word, in one of their facts or in the answer of one of their enrichment notes", () => {
    const cv = cvWith({ experience: [
      role("role-a", { facts: facts("Built the sales dashboards in Tableau", "Team of four") }),
      role("role-b", { notes: [note("Mostly Tableau, some Excel")] }),
      role("role-c", { facts: facts("Tableauesque wall charts"), notes: [note("Paper and pen")] }),
    ] });
    expect(enrichedRoles(cv, ["Tableau"])).toEqual(["role-a", "role-b"]);
    expect(enrichedRoles(cv, ["Looker", "Excel"])).toEqual(["role-b"]);
    expect(enrichedRoles(cv, ["Looker"])).toEqual([]);
    expect(enrichedRoles(cvWith(), ["Tableau"])).toEqual([]);
  });

  it("are not read from a note that answers no, nor from a note written for a job", () => {
    const cv = cvWith({ experience: [
      role("role-a", { notes: [note("Nu, niciodată Tableau")] }),
      role("role-b", { notes: [note("Used Tableau (Yes)", { jobId: "0b0f8a6e-6a51-4b7e-9d0c-1f2e3d4c5b6a" })] }),
      role("role-c", { notes: [note("Never touched Tableau")], facts: null }),
    ] });
    expect(enrichedRoles(cv, ["Tableau"])).toEqual([]);
  });
});

describe("what is already known when the rows are built", () => {
  const job = jobWith([line("Experience with Tableau", "must")], ["Tableau", "Kanban"]);
  const first = (given: Given, of: JobExtraction = job) => rowsOf(of, given)[0]!;

  it("a kept no makes the row known as No, under the key of its keyword", () => {
    expect(first({ bank: [kept("tableau", { answer: "no", roleIds: [] })] })).toMatchObject({ gaps: ["r0", "k:Tableau"], bankKey: "tableau", known: { from: "bank", value: "No" } });
    // Nothing kept: the row has its key and is new.
    const fresh = first({});
    expect([fresh.bankKey, fresh.known]).toEqual(["tableau", undefined]);
  });

  it("a kept yes comes with the roles the CV still has; with every role gone the row is asked again as new", () => {
    expect(first({ bank: [kept("tableau", { roleIds: ["role-b", "gone"] })] }).known).toEqual({ from: "bank", value: "Yes", roleIds: ["role-b"] });
    const again = first({ bank: [kept("tableau", { roleIds: ["gone", "gone-too"] })] });
    expect([again.bankKey, again.known]).toEqual(["tableau", undefined]);
  });

  it("an answer kept under another name's key, carrying the keyword as its name, makes the row known under that key", () => {
    const photo = jobWith([], ["Photoshop"]);
    expect(first({ bank: [kept("adobephotoshop", { name: "Photoshop", roleIds: ["role-b"] })] }, photo))
      .toMatchObject({ bankKey: "adobephotoshop", known: { from: "bank", value: "Yes", roleIds: ["role-b"] } });
    // With every kept role gone the row is new, still under that answer's key.
    const again = first({ bank: [kept("adobephotoshop", { name: "Photoshop", roleIds: ["gone"] })] }, photo);
    expect([again.bankKey, again.known]).toEqual(["adobephotoshop", undefined]);
  });

  it("a kept answer is found however the keyword is spelled: letter case, spaces and hyphens aside", () => {
    const spelled = jobWith([], ["Power-BI"]);
    expect(first({ bank: [kept("powerbi", { roleIds: ["role-c"] })] }, spelled)).toMatchObject({ bankKey: "powerbi", known: { from: "bank", value: "Yes", roleIds: ["role-c"] } });
  });

  it("a kept level makes the language's row known with that level, and 'I don't speak it' with No", () => {
    const speak = jobWith([line("Fluent English", "must", "language")]);
    const level = (answer: BankRow["answer"]) => kept("lang:english", { kind: "level", name: "English", answer, roleIds: [] });
    expect(first({ bank: [level("B2")] }, speak)).toMatchObject({ kind: "level", bankKey: "lang:english", known: { from: "bank", value: "B2" } });
    expect(first({ bank: [level("no")] }, speak).known).toEqual({ from: "bank", value: "No" });
    const fresh = first({ bank: [kept("english")] }, speak);
    expect([fresh.bankKey, fresh.known]).toEqual(["lang:english", undefined]);
  });

  it("a tool the enrichment names in a role is known as Yes for that role, from the enrichment, under the term or one of its forms", () => {
    const cv = cvWith({ experience: [role("role-a"), role("role-b", { facts: facts("Weekly Tableau dashboards") }), role("role-c", { notes: [note("Tableau and Excel")] })] });
    expect(first({ cv }).known).toEqual({ from: "enrich", value: "Yes", roleIds: ["role-b", "role-c"] });
    const forms = jobWith([], ["BI"], { BI: ["Business Intelligence"] });
    const said = cvWith({ experience: [role("role-a", { notes: [note("I ran the Business Intelligence team")] }), role("role-b")] });
    expect(first({ cv: said }, forms)).toMatchObject({ bankKey: "bi", known: { from: "enrich", value: "Yes", roleIds: ["role-a"] } });
  });

  it("the kept answer wins over the enrichment: a no stays a no, a yes keeps its own roles; a yes whose roles are all gone leaves the enrichment's", () => {
    const cv = cvWith({ experience: [role("role-a"), role("role-b", { facts: facts("Weekly Tableau dashboards") }), role("role-c")] });
    expect(first({ cv, bank: [kept("tableau", { answer: "no", roleIds: [] })] }).known).toEqual({ from: "bank", value: "No" });
    expect(first({ cv, bank: [kept("tableau", { roleIds: ["role-c"] })] }).known).toEqual({ from: "bank", value: "Yes", roleIds: ["role-c"] });
    expect(first({ cv, bank: [kept("tableau", { roleIds: ["gone"] })] }).known).toEqual({ from: "enrich", value: "Yes", roleIds: ["role-b"] });
  });

  it("a requirement's row without a keyword, and a certificate's row, are decided after their wording: no key and nothing known yet", () => {
    const later = jobWith([line("Vendor negotiations"), line("PMP certification is a plus", "nice", "certification")], ["PMP"]);
    const cv = cvWith({ experience: [role("role-a", { facts: facts("Vendor negotiations for the PMP office") })] });
    const rows = rowsOf(later, { cv, bank: [kept("vendornegotiations"), kept("pmp"), kept("cert:pmp", { kind: "holds", roleIds: [] })] });
    expect(rows.map((row) => [row.kind, row.gaps, row.bankKey, row.known])).toEqual([["skill", ["r0"], undefined, undefined], ["holds", ["r1", "k:PMP"], undefined, undefined]]);
  });
});

describe("prepared rows, used for a run that starts later", () => {
  const job = jobWith([line("Fluent German", "must", "language"), line("A recognised project management certificate", "nice", "certification")],
    ["Kanban", "BI"], { BI: ["Business Intelligence"] });
  /** A row as a draft keeps it: asked for every role, about the tool or skill it is named after. */
  const asked = (id: string, over: Partial<Question> = {}): Question => ({
    id, section: "experience", roleId: null, text: `Did you use ${id}?`, kind: "skill", options: [], reason: id, scope: "all", skill: id,
    gap: `k:${id}`, gaps: [`k:${id}`], bankKey: id.toLowerCase(), ...over,
  });
  /** That row with its answer known. */
  const filled = (row: Question, value: string, roleIds?: string[], from: "bank" | "enrich" = "bank"): Question =>
    ({ ...row, known: true, from, prefill: { value, ...(roleIds ? { roleIds } : {}) } });
  const refresh = (rows: Question[], given: { bank?: BankRow[]; cv?: CvContent } = {}) =>
    refreshKnown(rows, { bank: given.bank ?? [], cv: given.cv ?? cvWith(), job });
  const no = (key: string, over: Partial<BankRow> = {}) => kept(key, { answer: "no", roleIds: [], ...over });

  it("gives the rows back as they were while nothing changed: the new ones, then the known ones", () => {
    const rows = [asked("Kanban"), filled(asked("BI"), "No")];
    expect(refresh(rows, { bank: [no("bi")] })).toEqual(rows);
    expect(refresh([])).toEqual([]);
  });

  it("fills in a row the kept answers answer since the draft, with the kept roles the CV still has, and leaves the rows given as they were", () => {
    const rows = [asked("BI"), asked("Kanban")];
    expect(refresh(rows, { bank: [kept("bi", { roleIds: ["role-gone", "role-c", "role-a"] })] }))
      .toEqual([asked("Kanban"), filled(asked("BI"), "Yes", ["role-a", "role-c"])]);
    expect(rows).toEqual([asked("BI"), asked("Kanban")]);
  });

  it("asks a known row again when its enrichment note is gone, or when every kept role has left the CV", () => {
    const enriched = filled(asked("BI"), "Yes", ["role-b"], "enrich");
    expect(refresh([enriched])).toEqual([asked("BI")]);
    expect(enriched.known).toBe(true);
    // While the enrichment still names it, under another form the job keeps for the keyword, it stays known.
    const still = cvWith({ experience: [role("role-a"), role("role-b", { facts: facts("Business Intelligence reports for the board") }), role("role-c")] });
    expect(refresh([enriched], { cv: still })).toEqual([enriched]);
    expect(refresh([filled(asked("Kanban"), "Yes", ["role-x"])], { bank: [kept("kanban", { roleIds: ["role-x"] })] })).toEqual([asked("Kanban")]);
  });

  it("keeps the kept answer over the enrichment: a kept no fills the row in as No", () => {
    const cv = cvWith({ experience: [role("role-a", { notes: [note("Ran the team's Kanban board")] }), role("role-b"), role("role-c")] });
    expect(refresh([asked("Kanban")], { cv })).toEqual([filled(asked("Kanban"), "Yes", ["role-a"], "enrich")]);
    expect(refresh([asked("Kanban")], { cv, bank: [no("kanban")] })).toEqual([filled(asked("Kanban"), "No")]);
  });

  it("finds a kept answer by the row's name too, and gives the row that answer's key; the row's own key comes first", () => {
    // Kept under another name's key at an earlier job, and carrying this name since.
    const bank = [no("boards", { name: "Kanban" })];
    expect(refresh([asked("Kanban")], { bank })).toEqual([filled(asked("Kanban", { bankKey: "boards" }), "No")]);
    expect(refresh([asked("Kanban")], { bank: [...bank, kept("kanban", { roleIds: ["role-b"] })] })).toEqual([filled(asked("Kanban"), "Yes", ["role-b"])]);
    // A row that carries another name's key (the wording call said it is that same tool) is read under that key,
    // also when another answer is kept under the row's own name.
    const same = [kept("kanban", { name: "Kanban", roleIds: ["role-b"] })];
    expect(refresh([asked("Trello", { bankKey: "kanban" })], { bank: same })).toEqual([filled(asked("Trello", { bankKey: "kanban" }), "Yes", ["role-b"])]);
    expect(refresh([asked("Trello", { bankKey: "kanban" })], { bank: [...same, no("trello", { name: "Trello" })] }))
      .toEqual([filled(asked("Trello", { bankKey: "kanban" }), "Yes", ["role-b"])]);
    // A row without a key is found by its name alone.
    expect(refresh([asked("Kanban", { bankKey: undefined })], { bank: [no("kanban")] })).toEqual([filled(asked("Kanban", { bankKey: "kanban" }), "No")]);
  });

  it("reads a language's level and a certificate from their own kept answers", () => {
    const german = asked("German", { kind: "level", language: "German", gap: "r0", gaps: ["r0"], bankKey: languageKey("German") });
    const held = asked("PMP", { kind: "holds", gap: "r1", gaps: ["r1"], bankKey: certificateKey("PMP") });
    const level = (answer: BankRow["answer"]) => kept(languageKey("German"), { kind: "level", name: "German", answer, roleIds: [] });
    const holds = (answer: BankRow["answer"]) => kept(certificateKey("PMP"), { kind: "holds", name: "PMP", answer, roleIds: [] });
    expect(refresh([german, held], { bank: [level("B2"), holds("yes")] })).toEqual([filled(german, "B2"), filled(held, "Yes")]);
    expect(refresh([filled(german, "B2"), filled(held, "Yes")], { bank: [level("no"), holds("no")] })).toEqual([filled(german, "No"), filled(held, "No")]);
    // Nothing kept any more, or a key kept as something else: both are asked again.
    expect(refresh([filled(german, "B2"), filled(held, "Yes")])).toEqual([german, held]);
    expect(refresh([german, held], { bank: [no(languageKey("German")), kept(certificateKey("PMP"))] })).toEqual([german, held]);
    // A level is a level: a bare "yes" under a language's key says nothing.
    expect(refresh([german], { bank: [level("yes")] })).toEqual([german]);
    // The CV's enrichment says nothing about a language or a certificate.
    const cv = cvWith({ experience: [role("role-a", { facts: facts("Passed the PMP exam", "Daily calls in German") }), role("role-b"), role("role-c")] });
    expect(refresh([german, held], { cv })).toEqual([german, held]);
  });

  it("keeps a row's suggested roles only while their own lines still hold the hint", () => {
    const lineOf = (text: string) => ({ id: `line-${text}`, text });
    const cv = cvWith({ experience: [
      role("role-a", { bullets: [lineOf("Planned the sprints on a Kanban board")] }), role("role-b", { bullets: [lineOf("Kept the team's backlog")] }), role("role-c"),
    ] });
    const hinted = asked("Kanban", { suggestedRoleIds: ["role-gone", "role-b", "role-a"], hint: "Kanban board" });
    // A role that left the CV, and one whose lines no longer say it, are not suggested any more.
    expect(refresh([hinted], { cv })).toEqual([asked("Kanban", { suggestedRoleIds: ["role-a"], hint: "Kanban board" })]);
    // With no role left, the hint goes too; a known row is treated the same way.
    expect(refresh([hinted])).toEqual([asked("Kanban")]);
    expect(refresh([asked("Kanban", { suggestedRoleIds: ["role-a"] })], { cv })).toEqual([asked("Kanban")]);
    expect(refresh([filled(hinted, "No")], { cv, bank: [no("kanban")] })).toEqual([filled(asked("Kanban", { suggestedRoleIds: ["role-a"], hint: "Kanban board" }), "No")]);
    expect(hinted.suggestedRoleIds).toEqual(["role-gone", "role-b", "role-a"]);
  });

  it("keeps the new rows in their order, puts a row asked again after them, cuts them to 20 and never cuts the known ones", () => {
    const fresh = Array.from({ length: MAX_NEW_ROWS }, (_, index) => asked(`Tool${index}`));
    // Known when the draft was written, by roles that have left the CV since.
    const again = filled(asked("Kanban"), "Yes", ["role-x"]);
    const known = Array.from({ length: 3 }, (_, index) => filled(asked(`Known${index}`), "No"));
    const bank = known.map((row) => no(row.bankKey!));
    const ids = (rows: Question[]) => rows.map((row) => row.id);
    // 19 new rows and the one asked again: all 20 are asked, that one last.
    expect(ids(refresh([again, known[0]!, ...fresh.slice(0, 19), known[1]!, known[2]!], { bank })))
      .toEqual([...ids(fresh.slice(0, 19)), "Kanban", "Known0", "Known1", "Known2"]);
    // With 20 new rows already, the one asked again is past the limit.
    expect(ids(refresh([again, ...known, ...fresh], { bank }))).toEqual([...ids(fresh), "Known0", "Known1", "Known2"]);
  });
});
