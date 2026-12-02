import { notePeriod, scoredItems, type CvContent } from "@resumora/shared";

export type Basics = CvContent["basics"];

const privateFields = ["fullName", "firstName", "lastName", "email", "phone", "location", "website", "linkedin"] as const;

/**
 * The CV as an AI reads it: no private header fields, no photo, each note with its role's period. A role or a
 * volunteering role has no description on the CV (owner, 2 Dec 2026), so one stored earlier is left out too; a project
 * keeps its own.
 */
export function stripHeader(cv: CvContent): { cv: CvContent; header: Basics } {
  const stripped = structuredClone(cv);
  for (const field of privateFields) stripped.basics[field] = "";
  // The photo (its private storage path) is never sent to any AI.
  delete stripped.basics.photo;
  for (const { item, kind } of scoredItems(stripped)) {
    if (kind !== "project") item.description = "";
    const period = notePeriod(item);
    if (period) item.notes = item.notes.map((note) => ({ ...note, period }));
  }
  return { cv: stripped, header: structuredClone(cv.basics) };
}

export function restoreHeader(cv: CvContent, header: Basics): CvContent {
  const restored = structuredClone(cv);
  for (const field of privateFields) restored.basics[field] = header[field];
  if (header.photo !== undefined) restored.basics.photo = header.photo;
  return restored;
}
