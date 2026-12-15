import { describe, expect, it } from "vitest";
import { seniorityOf, workYears } from "./seniority.ts";

const today = new Date("2026-12-09T12:00:00Z");
const role = (title: string, startDate: string, endDate = "", current = false) => ({ title, startDate, endDate, current });

describe("workYears", () => {
  it("counts each month once when roles overlap, a current role up to today", () => {
    // Jan 2015 – Dec 2018 and Jun 2017 – Dec 2026: one span of 144 months.
    expect(workYears([role("Developer", "2015-01", "2018-12"), role("Developer", "2017-06", "", true)], today)).toBe(12);
  });

  it("reads a year without a month as January for a start and December for an end", () => {
    expect(workYears([role("Analyst", "2020", "2021")], today)).toBe(2);
  });

  it("counts a role with no end date and no current mark up to today", () => {
    expect(workYears([role("Analyst", "2025-01")], today)).toBe(2);
  });

  it("leaves out roles without a start date, and is null when no role has one", () => {
    expect(workYears([role("Analyst", "2024-01", "2024-12"), role("Freelance", "", "2019-05")], today)).toBe(1);
    expect(workYears([role("Freelance", "", "2019-05")], today)).toBeNull();
    expect(workYears([], today)).toBeNull();
  });
});

describe("seniorityOf", () => {
  it("is senior from six years, lead with a leading title in the last five years", () => {
    expect(seniorityOf([role("Developer", "2015-01", "2018-12"), role("Developer", "2017-06", "", true)], today)).toBe("senior");
    expect(seniorityOf([role("Developer", "2015-01", "2018-12"), role("Team Lead", "2017-06", "", true)], today)).toBe("lead");
    expect(seniorityOf([role("Developer", "2012-01", "2016-12"), role("Șef de departament", "2017-01", "2023-06")], today)).toBe("lead");
  });

  it("does not make a lead of a manager role that ended more than five years ago", () => {
    expect(seniorityOf([role("Manager", "2005-01", "2010-12"), role("Engineer", "2011-01", "", true)], today)).toBe("senior");
  });

  it("is mid from three years and junior under three", () => {
    expect(seniorityOf([role("Analyst", "2022-01", "", true)], today)).toBe("mid");
    expect(seniorityOf([role("Analyst", "2024-06", "", true)], today)).toBe("junior");
  });

  it("is intern under a year only when every role is an internship", () => {
    expect(seniorityOf([role("Stagiar contabil", "2026-03", "", true)], today)).toBe("intern");
    // Feb – Jun and Jul – Dec 2026: eleven months.
    expect(seniorityOf([role("Marketing Intern", "2026-02", "2026-06"), role("Trainee", "2026-07", "", true)], today)).toBe("intern");
    expect(seniorityOf([role("Analyst", "2026-03", "", true)], today)).toBe("junior");
  });

  it("is unknown when no role has a start date", () => {
    expect(seniorityOf([role("Consultant", "")], today)).toBe("unknown");
  });
});
