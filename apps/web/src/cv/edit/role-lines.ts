import { createContext } from "react";
import type { Bullet, CvContent } from "@resumora/shared";

/**
 * Tailored CV only (null on the Base CV, which keeps every line): a role shows at most `max` lines, and `left` holds,
 * by role id, the person's own lines this copy does not show (left out to fit, or removed), which can be put back
 * while the role has room.
 */
export type RoleLines = { max: number; left: ReadonlyMap<string, readonly Bullet[]> };
export const RoleLinesContext = createContext<RoleLines | null>(null);

/** By role id: the lines of `original` (the person's own wording) that `cv` no longer shows. Roles and volunteering. */
export function leftLines(cv: CvContent, original: CvContent): Map<string, Bullet[]> {
  const out = new Map<string, Bullet[]>();
  for (const list of ["experience", "volunteering"] as const) {
    const own = new Map(original[list].map((role) => [role.id, role.bullets]));
    for (const role of cv[list]) {
      const shown = new Set(role.bullets.map((line) => line.id));
      const left = (own.get(role.id) ?? []).filter((line) => line.text.trim() && !shown.has(line.id));
      if (left.length > 0) out.set(role.id, left);
    }
  }
  return out;
}
