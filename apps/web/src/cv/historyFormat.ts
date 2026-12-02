import { getLanguage } from "../i18n/language.ts";
import { t } from "../i18n/t.ts";

/** The day as the interface language writes it: "2 November", "2 noiembrie". */
const dayFormat = {
  format: (date: Date) => new Intl.DateTimeFormat(getLanguage() === "ro" ? "ro-RO" : "en-GB", { day: "numeric", month: "long" }).format(date),
};
const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** Group heading: "Today" for the current local day, otherwise "2 November". */
export const dayLabel = (iso: string, now = new Date()) => {
  const date = new Date(iso);
  return sameDay(date, now) ? t("history.today") : dayFormat.format(date);
};

/** "14:20" */
export const timeLabel = (iso: string) => timeFormat.format(new Date(iso));

/** Inside a sentence: "today, 10:15" or "2 November, 10:15". */
export const whenLabel = (iso: string, now = new Date()) => {
  const date = new Date(iso);
  const day = sameDay(date, now) ? t("history.todayInline") : dayFormat.format(date);
  return `${day}, ${timeLabel(iso)}`;
};
