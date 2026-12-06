import type { ShapeAnswer } from "@resumora/shared";
import { shapeAhead } from "../enrich-api.ts";

/**
 * Step 2 asked ahead (6 Dec 2026): right after a role of an import not used yet is scored, its proposals are asked
 * for, so the Roles screen is ready when the flow opens. Kept in memory for this tab, by role and fingerprint: a
 * role edited since then has another fingerprint and is asked again. A failed request is forgotten.
 */
const ready = new Map<string, Promise<ShapeAnswer>>();
const key = (roleId: string, print: string) => `${roleId}\n${print}`;

/** Starts step 2 for a role of the import, once per role and fingerprint. */
export function prepareShape(importId: string, roleId: string, print: string): void {
  const k = key(roleId, print);
  if (ready.has(k)) return;
  const asked = shapeAhead(importId, roleId, print);
  ready.set(k, asked);
  asked.catch(() => {
    if (ready.get(k) === asked) ready.delete(k);
  });
}

/** The proposals asked ahead for this role as it is now (maybe still on their way), taken once; undefined if none. */
export function takeShape(roleId: string, print: string): Promise<ShapeAnswer> | undefined {
  const k = key(roleId, print);
  const asked = ready.get(k);
  ready.delete(k);
  return asked;
}

/** Tests only: forget everything asked ahead. */
export function clearShapes(): void {
  ready.clear();
}
