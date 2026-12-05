import { z } from "zod";
import { MAX_TEXT, type Experience } from "./cv.ts";

const id = z.string().min(1).max(64);

/**
 * One change to a role: a line's new text, a new line, a line removed, or a new line order.
 * The browser and the server apply the same list with `applyChanges`, so both reach the same fingerprint.
 */
export const ChangeSchema = z.discriminatedUnion("kind", [
  z.object({ id, kind: z.literal("bullet"), bulletId: id, text: z.string().min(1).max(MAX_TEXT) }).strict(),
  z.object({ id, kind: z.literal("new"), text: z.string().min(1).max(MAX_TEXT) }).strict(),
  z.object({ id, kind: z.literal("remove"), bulletId: id }).strict(),
  z.object({ id, kind: z.literal("order"), ids: z.array(id).max(40) }).strict(),
]);
export type Change = z.infer<typeof ChangeSchema>;

/**
 * The role with the changes applied, in list order. A new line takes the change's id and goes last; an order change
 * puts the named lines first, in that order, and keeps the others after them; changes to lines that aren't there are
 * ignored. Pure: the input role is not touched.
 */
export function applyChanges(role: Experience, changes: readonly Change[]): Experience {
  let bullets = role.bullets.map((b) => ({ ...b }));
  for (const change of changes) {
    if (change.kind === "bullet") bullets = bullets.map((b) => (b.id === change.bulletId ? { ...b, text: change.text } : b));
    else if (change.kind === "new") {
      if (!bullets.some((b) => b.id === change.id)) bullets.push({ id: change.id, text: change.text });
    } else if (change.kind === "remove") bullets = bullets.filter((b) => b.id !== change.bulletId);
    else {
      const named = [...new Set(change.ids)].flatMap((wanted) => bullets.filter((b) => b.id === wanted));
      const namedIds = new Set(named.map((b) => b.id));
      bullets = [...named, ...bullets.filter((b) => !namedIds.has(b.id))];
    }
  }
  return { ...role, bullets };
}
