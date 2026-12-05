import { beforeEach, describe, expect, it, vi } from "vitest";
import { RoleResultSchema, emptyCv, fingerprint } from "@resumora/shared";
import { createApp } from "../app.ts";
import { memoryCvRepo } from "../cv/memory-repo.ts";
import { memoryInsightsRepo, type MemoryInsightsStore } from "./memory-repo.ts";
import { allSpecific, fakeModel, roleWith } from "./fake-model.ts";

const auth = { authorization: "Bearer good", "content-type": "application/json" };
const role = roleWith(["Prepared employment contracts for temporary workers."]);
const fp = fingerprint(role, "en");

let store: MemoryInsightsStore;
let model: ReturnType<typeof fakeModel>;
let app: ReturnType<typeof createApp>;
let savedCv: ReturnType<typeof memoryCvRepo>;

beforeEach(async () => {
  store = new Map();
  model = fakeModel(() => allSpecific(role));
  const cv = (savedCv = memoryCvRepo());
  await cv.save({ ...emptyCv("en"), experience: [role] }, 0);
  app = createApp({
    appOrigin: "http://127.0.0.1:5173",
    verifyToken: async (token) => (token === "good" ? { id: "user-1", token } : null),
    cvRepo: () => cv,
    importRepo: () => {
      throw new Error("not used");
    },
    jobRepo: () => {
      throw new Error("job repo not used in these tests");
    },
    insightsRepo: (user) => memoryInsightsRepo(user.id, store),
    model: () => model.deps,
    queue: { send: async () => {} },
    jobQueue: { send: async () => {} },
    log: vi.fn(),
  });
});

const score = (body: unknown) => app.request("/v1/enrich/score", { method: "POST", headers: auth, body: JSON.stringify(body) });
const code = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

describe("/v1/enrich", () => {
  it("needs sign-in", async () => {
    expect((await app.request("/v1/enrich/scores")).status).toBe(401);
  });

  it("POST /rewrite-role returns 404", async () => {
    const res = await app.request("/v1/enrich/rewrite-role", {
      method: "POST", headers: auth, body: JSON.stringify({ roleId: role.id }),
    });
    expect(res.status).toBe(404);
  });

  it("POST /score returns a result and GET /scores lists it", async () => {
    const res = await score({ roleId: role.id, fingerprint: fp });
    expect(res.status).toBe(200);
    const result = RoleResultSchema.parse(await res.json());
    const list = (await (await app.request("/v1/enrich/scores", { headers: auth })).json()) as { items: unknown[] };
    expect(list.items).toEqual([result]);
  });

  it("POST /score with fresh asks the model again instead of returning the stored result", async () => {
    expect((await score({ roleId: role.id, fingerprint: fp })).status).toBe(200);
    const calls = model.requests.length;
    expect((await score({ roleId: role.id, fingerprint: fp })).status).toBe(200);
    expect(model.requests).toHaveLength(calls);
    expect((await score({ roleId: role.id, fingerprint: fp, fresh: true })).status).toBe(200);
    expect(model.requests).toHaveLength(calls + 1);
    expect((await score({ roleId: role.id, fingerprint: fp, fresh: "yes" })).status).toBe(400);
  });

  it("POST /score ignores an old client's focus text: the stored result, no model call, no goal in any prompt", async () => {
    expect((await score({ roleId: role.id, fingerprint: fp })).status).toBe(200);
    const calls = model.requests.length;
    expect((await score({ roleId: role.id, fingerprint: fp, focus: "Move into automation work" })).status).toBe(200);
    expect(model.requests).toHaveLength(calls);
    expect((await score({ roleId: role.id, fingerprint: fp, fresh: true, focus: "Move into automation work" })).status).toBe(200);
    const sent = JSON.stringify(model.requests);
    expect(sent).not.toContain("Move into automation work");
    expect(sent).not.toContain("bring out");
  });

  it("GET /scores is scoped to the signed-in user", async () => {
    await score({ roleId: role.id, fingerprint: fp });
    expect(await memoryInsightsRepo("user-1", store).list()).toHaveLength(1);
    expect(await memoryInsightsRepo("user-2", store).list()).toEqual([]);
    const app2 = createApp({
      appOrigin: "http://127.0.0.1:5173",
      verifyToken: async (token) => (token === "other" ? { id: "user-2", token } : null),
      cvRepo: () => memoryCvRepo(),
      importRepo: () => {
        throw new Error("not used");
      },
      jobRepo: () => {
        throw new Error("job repo not used in these tests");
      },
      insightsRepo: (user) => memoryInsightsRepo(user.id, store),
      model: () => model.deps,
      queue: { send: async () => {} },
      jobQueue: { send: async () => {} },
      log: vi.fn(),
    });
    const res = await app2.request("/v1/enrich/scores", { headers: { authorization: "Bearer other" } });
    expect(await res.json()).toEqual({ items: [] });
  });

  it("409 not_saved for a stale fingerprint", async () => {
    const res = await score({ roleId: role.id, fingerprint: "old" });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe("not_saved");
    expect(model.requests).toHaveLength(0);
  });

  it("502 ai_bad_answer when the model skips a bullet, and nothing is stored", async () => {
    model = fakeModel(() => ({ bullets: [], nextStepId: null }));
    const res = await score({ roleId: role.id, fingerprint: fp });
    expect(res.status).toBe(502);
    expect(await code(res)).toBe("ai_bad_answer");
    expect(store.size).toBe(0);
  });

  it("503 when the AI is unavailable", async () => {
    model = fakeModel(() => ({}), 500);
    expect((await score({ roleId: role.id, fingerprint: fp })).status).toBe(503);
  });

  it("POST /skills returns checked suggestions and needs sign-in", async () => {
    expect((await app.request("/v1/enrich/skills", { method: "POST" })).status).toBe(401);
    model = fakeModel(() => ({
      suggestions: [
        { name: "contracts", group: "professionalSkills", evidence: ["employment contracts"] },
        { name: "Python", group: "technicalSkills", evidence: ["Wrote Python scripts"] },
      ],
      sort: [],
    }));
    const res = await app.request("/v1/enrich/skills", { method: "POST", headers: auth });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      suggestions: [{ name: "contracts", group: "professionalSkills", lines: [{ roleId: expect.any(String), text: "employment contracts" }], picked: false }],
      sort: [],
    });
  });

  it("POST /skills drops a suggestion the CV lists under another spelling", async () => {
    await savedCv.save({ ...emptyCv("en"), experience: [role], professionalSkills: [{ id: "s1", name: "Employment-Contracts" }] }, 1);
    model = fakeModel(() => ({ suggestions: [{ name: "employment contracts", group: "professionalSkills", evidence: ["employment contracts"] }], sort: [] }));
    const res = await app.request("/v1/enrich/skills", { method: "POST", headers: auth });
    expect(await res.json()).toEqual({ suggestions: [], sort: [] });
  });

  it("413 content_too_large for a 20 KB body, before any repo or model call", async () => {
    const big = JSON.stringify({ roleId: role.id, fingerprint: fp, pad: "x".repeat(20 * 1024) });
    const declared = await app.request("/v1/enrich/score", {
      method: "POST",
      headers: { ...auth, "content-length": String(big.length) },
      body: big,
    });
    expect(declared.status).toBe(413);
    expect(await code(declared)).toBe("content_too_large");
    const streamed = await app.request("/v1/enrich/rewrite-summary", { method: "POST", headers: auth, body: big });
    expect(streamed.status).toBe(413);
    expect(model.requests).toHaveLength(0);
    expect(store.size).toBe(0);
  });

  it("400 for a malformed body", async () => {
    expect((await score({ roleId: 5 })).status).toBe(400);
  });
});

describe("POST /v1/enrich/shape", () => {
  it("answers not_saved for a fingerprint of another version of the role", async () => {
    const res = await app.request("/v1/enrich/shape", { method: "POST", headers: auth, body: JSON.stringify({ roleId: role.id, fingerprint: fp }) });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe("not_saved");
  });
});

describe("POST /v1/enrich/analyze", () => {
  it("refuses a body without a fingerprint, and answers not_saved for an old one", async () => {
    const post = (body: unknown) => app.request("/v1/enrich/analyze", { method: "POST", headers: auth, body: JSON.stringify(body) });
    expect((await post({ roleId: role.id })).status).toBe(400);
    expect(await code(await post({ roleId: role.id, fingerprint: fp }))).toBe("not_saved");
  });
});

describe("POST /v1/enrich/write-role", () => {
  const post = (body: unknown) => app.request("/v1/enrich/write-role", { method: "POST", headers: auth, body: JSON.stringify(body) });
  const answer = { questionId: "q1", criterion: "result", lineId: "b1", text: "x", kind: "free" };

  it("refuses a body without answers, and answers not_saved for an old fingerprint", async () => {
    expect((await post({ roleId: role.id, fingerprint: fp, answers: [] })).status).toBe(400);
    expect(await code(await post({ roleId: role.id, fingerprint: fp, answers: [answer] }))).toBe("not_saved");
  });

  it("takes 12 long answers (over 16 KB), and still refuses a body over 64 KB", async () => {
    const long = Array.from({ length: 12 }, (_, i) => ({ ...answer, questionId: `q${i}`, text: "ă".repeat(2000) }));
    expect(await code(await post({ roleId: role.id, fingerprint: fp, answers: long }))).toBe("not_saved");
    expect((await post({ roleId: role.id, fingerprint: fp, answers: [answer], pad: "x".repeat(70 * 1024) })).status).toBe(413);
  });
});

describe("POST /v1/enrich/check-changes", () => {
  const post = (body: unknown) => app.request("/v1/enrich/check-changes", { method: "POST", headers: auth, body: JSON.stringify(body) });

  it("400 for a malformed body, 409 for a stale fingerprint", async () => {
    expect((await post({ roleId: role.id, fingerprint: fp, changes: [] })).status).toBe(400);
    expect((await post({ roleId: role.id, fingerprint: fp, changes: [{ id: "x", kind: "rename" }], hold: true })).status).toBe(400);
    expect((await post({ roleId: role.id, fingerprint: "old", changes: [], hold: true })).status).toBe(409);
  });
});

describe("POST /v1/enrich/use-answers", () => {
  const post = (body: unknown) => app.request("/v1/enrich/use-answers", { method: "POST", headers: auth, body: JSON.stringify(body) });

  it("400 for a malformed body, 409 for a stale fingerprint, nothing to place without matching answers", async () => {
    expect((await post({ roleId: role.id, fingerprint: fp, changes: [] })).status).toBe(400);
    expect((await post({ roleId: role.id, fingerprint: fp, changes: [], questions: [""] })).status).toBe(400);
    expect((await post({ roleId: role.id, fingerprint: "old", changes: [], questions: [] })).status).toBe(409);
    const res = await post({ roleId: role.id, fingerprint: fp, changes: [], questions: ["What did you build?"] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ changes: [] });
  });
});

describe("POST /v1/enrich/whole-role", () => {
  const post = (body: unknown) => app.request("/v1/enrich/whole-role", { method: "POST", headers: auth, body: JSON.stringify(body) });

  it("400 for a malformed body, 409 for a stale fingerprint, and the answer for a saved role", async () => {
    expect((await post({ roleId: role.id, fingerprint: fp, changes: [] })).status).toBe(400);
    expect((await post({ roleId: role.id, fingerprint: fp, changes: [{ id: "x", kind: "rename" }], questions: [] })).status).toBe(400);
    expect((await post({ roleId: role.id, fingerprint: "old", changes: [], questions: [] })).status).toBe(409);
    // The role comes back as it is saved: nothing to change.
    model = fakeModel(() => {
      const request = model.requests.at(-1) as { response_format?: { json_schema?: { name?: string } } };
      return request.response_format?.json_schema?.name === "enrich_whole_role"
        ? { work: ["the role's one piece of work"], lines: [{ from: [role.bullets[0]!.id], text: role.bullets[0]!.text }], why: "Already in order.", leftOut: [] }
        : allSpecific(role);
    });
    const res = await post({ roleId: role.id, fingerprint: fp, changes: [], questions: [] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, reason: "nothing" });
  });
});

describe("POST /v1/enrich/project-questions", () => {
  const post = (body: unknown) => app.request("/v1/enrich/project-questions", { method: "POST", headers: auth, body: JSON.stringify(body) });
  const project = { ...roleWith(["Built a planner."], { title: "Route planner", company: "Personal project" }), url: "" };

  it("400 for a malformed body, 409 for an id not saved as a project", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ projectId: "p1", extra: true })).status).toBe(400);
    expect((await post({ projectId: role.id })).status).toBe(409);
  });

  it("returns the questions for a saved project", async () => {
    await savedCv.save({ ...emptyCv("en"), experience: [role], projects: [project] }, (await savedCv.get()).version);
    model = fakeModel(() => ({ questions: [{ topic: "tools", text: "Which tools did you use?", options: ["Python", "Excel"] }] }));
    const res = await post({ projectId: project.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ questions: [{ id: "pq1", topic: "tools", text: "Which tools did you use?", options: ["Python", "Excel"] }] });
  });
});

describe("POST /v1/enrich/project-write", () => {
  const post = (body: unknown) => app.request("/v1/enrich/project-write", { method: "POST", headers: auth, body: JSON.stringify(body) });
  const project = { ...roleWith([], { title: "Route planner", company: "Personal project", description: "A Python route planner.", current: true, endDate: "" }), url: "" };

  it("400 for a malformed body, 409 for an id not saved as a project", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ projectId: "p1", extra: true })).status).toBe(400);
    expect((await post({ projectId: role.id })).status).toBe(409);
  });

  it("returns the lines for a saved project", async () => {
    await savedCv.save({ ...emptyCv("en"), experience: [role], projects: [project] }, (await savedCv.get()).version);
    model = fakeModel(() => ({ description: "A Python route planner for deliveries.", bullets: ["Plans routes in Python."], extraTools: [] }));
    const res = await post({ projectId: project.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ description: "A Python route planner for deliveries.", bullets: ["Plans routes in Python."], extraTools: [] });
  });
});
