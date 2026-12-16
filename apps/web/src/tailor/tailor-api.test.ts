import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getSession: vi.fn(), refreshSession: vi.fn(), signOut: vi.fn() }));
vi.mock("../lib/supabase.ts", () => ({ supabase: { auth } }));

import { ApiClientError } from "../lib/api.ts";
import { setLanguage } from "../i18n/language.ts";
import { preparedQuestions, prepareQuestions } from "./tailor-api.ts";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** A request that stays open until the test answers it. */
function held() {
  let answer!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => { answer = resolve; });
  return { response, answer };
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.resetAllMocks();
  auth.getSession.mockResolvedValue({ data: { session: { access_token: "token-1" } }, error: null });
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); setLanguage("en"); });

// The requests are remembered while the page lives, so each test has a job of its own.
describe("a job's questions, asked ahead of a tailoring", () => {
  it("asks the job's questions route once per job and key, in the app's language", async () => {
    setLanguage("ro");
    const request = held();
    fetchMock.mockReturnValue(request.response);
    const first = prepareQuestions("job a", "h1:1");
    expect(prepareQuestions("job a", "h1:1")).toBe(first);
    // The request that is running is the one the flow waits for.
    expect(preparedQuestions("job a")).toBe(first);
    request.answer(json(200, { ok: true }));
    await expect(first).resolves.toBeUndefined();
    // Done, and still the one request for this key.
    expect(prepareQuestions("job a", "h1:1")).toBe(first);
    expect(preparedQuestions("job a")).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/v1/jobs/job%20a/questions", expect.any(Object));
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("x-interface-language")).toBe("ro");
  });

  it("asks again under another key: the CV or the job changed", async () => {
    fetchMock.mockImplementation(async () => json(200, { ok: true }));
    const first = prepareQuestions("job-b", "h1:1");
    const second = prepareQuestions("job-b", "h2:1");
    expect(second).not.toBe(first);
    expect(preparedQuestions("job-b")).toBe(second);
    await Promise.all([first, second]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // The key before is not kept: going back to it asks again.
    expect(prepareQuestions("job-b", "h1:1")).not.toBe(first);
    await preparedQuestions("job-b");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("forgets a failed request: nothing is left to wait for, and the next call asks again", async () => {
    fetchMock.mockResolvedValueOnce(json(502, { error: { code: "ai_failed", message: "The AI service failed.", requestId: "r1" } }));
    fetchMock.mockImplementation(async () => json(200, { ok: true }));
    const first = prepareQuestions("job-c", "h1:1");
    await expect(first).rejects.toBeInstanceOf(ApiClientError);
    expect(preparedQuestions("job-c")).toBeUndefined();
    const second = prepareQuestions("job-c", "h1:1");
    expect(second).not.toBe(first);
    await expect(second).resolves.toBeUndefined();
    expect(preparedQuestions("job-c")).toBe(second);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the newer request when an older one of the same job fails after it", async () => {
    const older = held();
    fetchMock.mockReturnValueOnce(older.response);
    fetchMock.mockImplementation(async () => json(200, { ok: true }));
    const first = prepareQuestions("job-d", "h1:1");
    const second = prepareQuestions("job-d", "h1:2");
    older.answer(json(502, { error: { code: "ai_failed", message: "The AI service failed.", requestId: "r2" } }));
    await expect(first).rejects.toBeInstanceOf(ApiClientError);
    await second;
    expect(preparedQuestions("job-d")).toBe(second);
    expect(prepareQuestions("job-d", "h1:2")).toBe(second);
  });

  it("names no request for a job never prepared, and keeps each job's request apart", async () => {
    fetchMock.mockImplementation(async () => json(200, { ok: true }));
    expect(preparedQuestions("job-e")).toBeUndefined();
    const one = prepareQuestions("job-e", "h1:1");
    const other = prepareQuestions("job-f", "h1:1");
    expect(other).not.toBe(one);
    expect(preparedQuestions("job-e")).toBe(one);
    expect(preparedQuestions("job-f")).toBe(other);
    await Promise.all([one, other]);
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(["/v1/jobs/job-e/questions", "/v1/jobs/job-f/questions"]);
  });
});
