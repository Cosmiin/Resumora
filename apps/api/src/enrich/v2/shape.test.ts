import { beforeEach, describe, expect, it } from "vitest";
import { analysisFingerprint, emptyCv, type Experience, type Locale } from "@resumora/shared";
import { memoryCvRepo } from "../../cv/memory-repo.ts";
import { ApiError } from "../../errors.ts";
import { fakeModel } from "../fake-model.ts";
import { shapeRole } from "./shape.ts";

const role = (texts: string[], over: Partial<Experience> = {}): Experience => ({
  id: "r1", company: "Northwind Accounting", title: "Bookkeeper", location: "", startDate: "2021-01", endDate: "2024-06", current: false,
  description: "", notes: [], bullets: texts.map((text, i) => ({ id: `b${i + 1}`, text })), ...over,
});

let cv: ReturnType<typeof memoryCvRepo>;
async function save(r: Experience, locale: Locale = "en") {
  await cv.save({ ...emptyCv(locale), experience: [r] }, (await cv.get()).version);
}
beforeEach(() => {
  cv = memoryCvRepo();
});

/** A fake model that gives `answers` in order, one per call. */
const sequence = (...answers: unknown[]) => {
  let i = 0;
  const m = fakeModel(() => answers[Math.min(i++, answers.length - 1)]);
  m.deps.sleep = async () => {};
  return m;
};
const run = (m: ReturnType<typeof fakeModel>, r: Experience, locale: Locale = "en", fp = analysisFingerprint(r, locale)) =>
  shapeRole({ cv, model: m.deps, userId: "user-1" }, { roleId: r.id, fingerprint: fp });
const merge = (lines: string[], newLine: string) => ({ kind: "merge", lines, newLines: [newLine], reason: "Same clients." });
const allReadable = (n: number) => ({ readable: Array.from({ length: n }, (_, i) => ({ id: `p${i}_0`, ok: true, why: "" })) });

describe("shapeRole", () => {
  const two = role(["Kept the books for 40 small clients in Xero.", "Filed VAT returns for over 55 clients a year."]);

  it("keeps a merge that holds its numbers in a range, and names it p1", async () => {
    await save(two);
    const m = sequence({ work: [], proposals: [merge(["b1", "b2"], "Kept the books for 40–55 small clients in Xero and filed their VAT returns each year.")] }, allReadable(1));
    const out = await run(m, two);
    expect(out.proposals).toEqual([{ id: "p1", kind: "merge", lines: ["b1", "b2"], newLines: ["Kept the books for 40–55 small clients in Xero and filed their VAT returns each year."], reason: "Same clients." }]);
    expect(m.requests).toHaveLength(2);
  });

  it("drops a merge that loses a tool, invents a number or runs over 500 characters, and then makes no read call", async () => {
    await save(two);
    const m = sequence({ work: [], proposals: [
      merge(["b1", "b2"], "Kept the books for 40 small clients and filed VAT returns for over 55 clients a year."),
    ] });
    expect((await run(m, two)).proposals).toEqual([]);
    expect(m.requests).toHaveLength(1);
    for (const newLine of ["Kept the books for 40 small clients in Xero and filed 60 VAT returns for over 55 clients a year.", `Kept the books for 40 small clients in Xero and over 55 VAT returns. ${"x".repeat(450)}`]) {
      const again = sequence({ work: [], proposals: [merge(["b1", "b2"], newLine)] });
      expect((await run(again, two)).proposals).toEqual([]);
    }
  });

  it("drops a proposal the read check finds unclear", async () => {
    await save(two);
    const m = sequence(
      { work: [], proposals: [merge(["b1", "b2"], "Kept the books for 40 small clients in Xero and filed VAT returns for over 55 clients a year.")] },
      { readable: [{ id: "p0_0", ok: false, why: "Two numbers about clients look contradictory." }] },
    );
    expect((await run(m, two)).proposals).toEqual([]);
  });

  it("asks for the two closest lines when more than 4 would remain, and keeps only a pair of saved lines", async () => {
    const six = role([
      "Kept the books for 40 small clients in Xero.", "Filed VAT returns for over 55 clients a year.", "Ran payroll for 120 staff in Sage.",
      "Prepared year-end accounts for 12 companies.", "Answered client questions by email.", "Reconciled bank accounts each month.",
    ]);
    await save(six);
    const m = sequence(
      { work: [], proposals: [merge(["b1", "b2"], "Kept the books for 40 small clients in Xero and filed VAT returns for over 55 clients a year.")] },
      { lines: ["b5", "b6"], newLine: "Answered client questions by email and reconciled bank accounts each month.", reason: "Both are client admin." },
      allReadable(2),
    );
    const out = await run(m, six);
    expect(m.requests).toHaveLength(3);
    expect(out.proposals.map((p) => [p.id, p.kind, p.lines])).toEqual([["p1", "merge", ["b1", "b2"]], ["p2", "closest", ["b5", "b6"]]]);

    const merged = sequence(
      { work: [], proposals: [merge(["b1", "b2"], "Kept the books for 40 small clients in Xero and filed VAT returns for over 55 clients a year.")] },
      { lines: ["b1~1", "b3"], newLine: "x", reason: "" },
      allReadable(1),
    );
    expect((await run(merged, six)).proposals.map((p) => p.kind)).toEqual(["merge"]);
  });

  it("keeps a split and a shorten only in their own shape, and drops Romanian words in an English CV", async () => {
    const one = role(["Kept the school timetable, ran the chess club and looked after the IT room's 30 laptops."]);
    await save(one);
    const m = sequence({ work: [], proposals: [
      { kind: "split", lines: ["b1"], newLines: ["Kept the school timetable.", "Ran the chess club.", "Looked after the IT room's 30 laptops."], reason: "" },
    ] }, { readable: [] });
    expect((await run(m, one)).proposals.map((p) => p.newLines.length)).toEqual([3]);
    const bad = sequence({ work: [], proposals: [
      { kind: "split", lines: ["b1"], newLines: ["Kept the school timetable, ran the chess club and looked after the IT room's 30 laptops."], reason: "" },
      { kind: "shorten", lines: ["b1"], newLines: ["Am ținut orarul, clubul de șah și cele 30 de laptopuri ale sălii IT."], reason: "" },
    ] });
    expect((await run(bad, one)).proposals).toEqual([]);
  });

  it("keeps a French merge with â and î", async () => {
    const fr = role(["Géré la maîtrise des coûts pour 12 chantiers.", "Suivi les coûts du bâtiment B pour 12 chantiers."]);
    await save(fr, "fr");
    const m = sequence({ work: [], proposals: [merge(["b1", "b2"], "Géré la maîtrise des coûts pour 12 chantiers, dont le bâtiment B.")] }, allReadable(1));
    expect((await run(m, fr, "fr")).proposals).toHaveLength(1);
  });

  it("keeps a Romanian place name the line already has in an English CV", async () => {
    const tm = role(["Kept the books for 40 clients in Timișoara.", "Filed VAT returns for 40 clients in Timișoara."]);
    await save(tm);
    const m = sequence({ work: [], proposals: [merge(["b1", "b2"], "Kept the books and filed VAT returns for 40 clients in Timișoara.")] }, allReadable(1));
    expect((await run(m, tm)).proposals).toHaveLength(1);
  });

  it("drops a closest pair that names more than two lines", async () => {
    const six = role(["Kept the books for 40 clients.", "Ran payroll for 120 staff.", "Prepared accounts for 12 companies.", "Answered client emails.", "Reconciled bank accounts.", "Filed VAT returns."]);
    await save(six);
    const m = sequence({ work: [], proposals: [] }, { lines: ["b4", "b5", "b6"], newLine: "Answered client emails, reconciled bank accounts and filed VAT returns.", reason: "" });
    expect((await run(m, six)).proposals).toEqual([]);
    expect(m.requests).toHaveLength(2);
  });

  it("proposes nothing for a role with no lines, or when the model fails, so the flow goes on", async () => {
    const empty = role([]);
    await save(empty);
    const none = sequence({});
    expect((await run(none, empty)).proposals).toEqual([]);
    expect(none.requests).toHaveLength(0);
    await save(two);
    const failing = fakeModel(() => ({}), 500);
    failing.deps.sleep = async () => {};
    expect((await run(failing, two)).proposals).toEqual([]);
  });

  it("answers not_saved when the role changed since its fingerprint", async () => {
    await save(two);
    const err = await run(sequence({ work: [], proposals: [] }), two, "en", "old").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
  });
});
