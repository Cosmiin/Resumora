import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROMPT_FILES, PROMPTS, promptVersions } from "../src/prompts/registry.ts";

const SRC = join(import.meta.dirname, "../src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8").replace(/\r\n/g, "\n");
const hashOf = (path: string) => createHash("sha256").update(read(path)).digest("hex").slice(0, 12);

/** Every source file of the API that is not a test. */
function sources(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith(".ts") && !entry.name.includes(".test.") && !path.endsWith(join("prompts", "registry.ts")) ? [path] : [];
  });
}
/** The task names the code gives its AI calls: `task: "x"`, the section pass's `call("x", …)`, the voice session's constant. */
function tasksInCode(): Set<string> {
  const found = new Set<string>();
  for (const path of sources()) {
    const text = readFileSync(path, "utf8");
    for (const match of text.matchAll(/\btask: "([a-z_]+)"/g)) found.add(match[1]!);
    for (const match of text.matchAll(/\bcall\("([a-z_]+)",/g)) found.add(match[1]!);
    for (const match of text.matchAll(/\b[A-Z_]*TASK = "([a-z_]+)"/g)) found.add(match[1]!);
  }
  return found;
}

describe("the list of prompts", () => {
  it("has every AI call the code makes, and none it no longer makes", () => {
    const listed = PROMPTS.map((entry) => entry.task);
    expect(new Set(listed).size, "a task is listed twice").toBe(listed.length);
    expect([...tasksInCode()].sort()).toEqual([...listed].sort());
  });

  it("names prompt files that exist, each used by a listed call", () => {
    const used = new Set(PROMPTS.flatMap((entry) => entry.files));
    for (const file of PROMPT_FILES) {
      expect(existsSync(join(SRC, file.path)), `${file.path} is missing`).toBe(true);
      expect(used.has(file.path), `${file.path} is in PROMPT_FILES but no call lists it`).toBe(true);
    }
    const known = new Set(PROMPT_FILES.map((file) => file.path));
    for (const path of used) expect(known.has(path), `${path} is used by a call but has no version in PROMPT_FILES`).toBe(true);
    for (const entry of PROMPTS) expect(entry.tier === "speech" || entry.files.length > 0, `${entry.task} names no prompt file`).toBe(true);
  });

  it("has a version for every file that writes a system prompt, also when the prompt sits next to its call", () => {
    const known = new Set(PROMPT_FILES.map((file) => file.path));
    const writers = sources()
      .filter((path) => /\b(?:const|function) \w*Prompt\b/.test(readFileSync(path, "utf8")))
      .map((path) => path.slice(SRC.length + 1).replace(/\\/g, "/"));
    expect(writers.length).toBeGreaterThan(10);
    expect(writers.filter((path) => !known.has(path))).toEqual([]);
  });

  it("holds each prompt file's version: a change of text asks for a new version", () => {
    for (const file of PROMPT_FILES) {
      expect(hashOf(file.path), `${file.path} changed: raise its version in src/prompts/registry.ts and set its hash to "${hashOf(file.path)}"`).toBe(file.hash);
    }
  });

  it("can log every listed call: the newest log_ai_call in the database migrations accepts each task name", () => {
    const dir = join(import.meta.dirname, "../../../supabase/migrations");
    const newest = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()
      .filter((name) => readFileSync(join(dir, name), "utf8").includes("function public.log_ai_call")).at(-1);
    expect(newest, "no migration defines log_ai_call").toBeDefined();
    const list = /p_task not in \(([\s\S]*?)\) then/.exec(readFileSync(join(dir, newest!), "utf8"))?.[1] ?? "";
    const accepted = new Set([...list.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]!));
    expect(accepted.size).toBeGreaterThan(10);
    // A name the database refuses is not an error for the person, but the call goes unlogged.
    expect(PROMPTS.map((entry) => entry.task).filter((task) => !accepted.has(task)), `${newest} does not accept these tasks`).toEqual([]);
  });

  it("gives a report the versions it ran", () => {
    expect(promptVersions()["tailor/score-prompts.ts"]).toBeGreaterThanOrEqual(2);
    expect(Object.keys(promptVersions())).toHaveLength(PROMPT_FILES.length);
  });
});
