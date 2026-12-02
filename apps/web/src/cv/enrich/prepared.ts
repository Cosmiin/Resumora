import type { ToolsAnswer } from "@resumora/shared";
import { suggestTools } from "./enrich-api.ts";

/** The AI's answer for the path's tools step, asked for before the path opens. It may fail: the step then asks itself. */
export type Prepared = { tools: Promise<ToolsAnswer> };

/** Asks for the tools of an import that is read but not used yet, while the person still looks at what was found. */
export function prepareSteps(importId: string): Prepared {
  const tools = suggestTools(importId);
  // Nobody may be listening yet: a failure is handled by the step that uses the answer.
  tools.catch(() => undefined);
  return { tools };
}