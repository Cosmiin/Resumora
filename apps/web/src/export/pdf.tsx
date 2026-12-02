import type { ReactElement, ReactNode } from "react";
import { Document, Image, Page, pdf, StyleSheet, Text, View } from "@react-pdf/renderer";
import {
  applyShorten, CATEGORY, formatYearMonth, normalizeLayout, withoutHidden, type CvContent, type SectionKey, type ShortenStep,
} from "@resumora/shared";
import { formatRange, languageLabel, SKILL_GROUPS } from "../cv/page/blocks.ts";
import { getTemplate, type TemplateId } from "../cv/page/templates.ts";
import type { ExportPhoto, LetterDocxInput, LetterHeader } from "./docx.ts";
import { fitSteps, fitToPages, pdfPageCount, type FitStep } from "./fit.ts";
import { fewestSteps } from "./fit-content.ts";
import { PDF_FONTS, registerPdfFonts } from "./pdf-fonts.ts";

const TEMPLATES = {
  classic: { fontFamily: PDF_FONTS.serif, lineHeight: 1.45, gap: 5, sectionGap: 12, accent: "#222222" },
  modern: { fontFamily: PDF_FONTS.sans, lineHeight: 1.45, gap: 5, sectionGap: 12, accent: "#17695d" },
  compact: { fontFamily: PDF_FONTS.sans, lineHeight: 1.35, gap: 3, sectionGap: 8, accent: "#222222" },
};
/** The tighter spacing the 2-page fit tries before it makes the text smaller. */
const TIGHT = {
  classic: { lineHeight: 1.3, gap: 3, sectionGap: 8 },
  modern: { lineHeight: 1.3, gap: 3, sectionGap: 8 },
  compact: { lineHeight: 1.25, gap: 2, sectionGap: 6 },
};
const MAX_PAGES = 2;
const join = (parts: string[]) => parts.filter(Boolean).join(" · ");

export function buildCvPdf(
  cv: CvContent,
  template: TemplateId | string | undefined,
  photo?: ExportPhoto,
  step: FitStep = fitSteps(template)[0]!,
): Promise<Blob> {
  // Hidden courses, awards, publications and interests are left out of the export.
  const content = withoutHidden(cv);
  registerPdfFonts();
  const selectedTemplate = getTemplate(template);
  const image = selectedTemplate.photo !== null && content.basics.photo && photo && photo.type !== "webp"
    ? new Blob([new Uint8Array(photo.data)], { type: `image/${photo.type}` }) : undefined;
  const theme = { ...TEMPLATES[selectedTemplate.id], ...(step.tight ? TIGHT[selectedTemplate.id] : {}), fontSize: step.fontSize };
  const styles = StyleSheet.create({
    page: { padding: step.tight ? 40 : 54, color: "#222222", fontFamily: theme.fontFamily, fontSize: theme.fontSize, lineHeight: theme.lineHeight },
    header: { marginBottom: step.tight ? 8 : 12, flexDirection: image && selectedTemplate.photo === "header-right" ? "row" : "column" },
    // react-pdf turns the page's line height into points at body size, so the large name needs its own (C7: it overlapped the next line).
    name: { fontSize: theme.fontSize + 12, lineHeight: 1.2, fontWeight: 700, color: theme.accent },
    contact: { fontSize: theme.fontSize - 1 },
    section: { marginTop: theme.sectionGap },
    heading: { fontSize: theme.fontSize + 1, fontWeight: 700, color: theme.accent, marginBottom: theme.gap },
    block: { marginBottom: theme.gap },
    itemHead: { flexDirection: "row", justifyContent: "space-between" },
    itemTitle: { fontWeight: 700, flex: 1, paddingRight: 8 },
    bullet: { paddingLeft: 10 },
  });
  const paragraph = (text: string) => <Text>{text}</Text>;
  const heading = (text: string) => <Text style={styles.heading} minPresenceAhead={24}>{text}</Text>;
  const bullet = (item: { id: string; text: string }) =>
    <Text key={item.id} style={styles.bullet}>{`• ${item.text}`}</Text>;
  const entry = (id: string, title: string, date: string, ...details: string[]) => (
    <View key={id} style={styles.block}>
      <View style={styles.itemHead}>
        <Text style={styles.itemTitle}>{title}</Text>
        {date ? <Text>{date}</Text> : null}
      </View>
      {details.filter(Boolean).map((line, index) => <Text key={index}>{line}</Text>)}
    </View>
  );
  // Lines under a course, award, publication or interest; blank ones are left out.
  const lined = (id: string, item: ReactElement, lines: { id: string; text: string }[] = []) => {
    const shown = lines.filter((line) => line.text.trim());
    return shown.length ? <View key={id}>{item}{shown.map(bullet)}</View> : item;
  };
  // A project is a role with a link, shown after the organisation, and the only one of the three with a description.
  const roles = (items: (CvContent["experience"][number] & { url?: string })[], described = false) => items.map((job) => (
    <View key={job.id} style={styles.block}>
      {entry(
        job.id, job.title, formatRange(job.startDate, job.endDate, job.current, content.locale),
        join([job.company, job.location, job.url ?? ""]), described ? job.description : "",
      )}
      {job.bullets.map(bullet)}
    </View>
  ));
  const date = (value: string) => formatYearMonth(value, content.locale);
  const b = content.basics;
  const sections: Record<SectionKey, ReactElement[]> = {
    summary: b.summary ? [paragraph(b.summary)] : [],
    achievements: content.achievements.map(bullet),
    experience: roles(content.experience),
    education: content.education.map((item) => entry(
      item.id, item.school, formatRange(item.startDate, item.endDate, false, content.locale),
      [item.degree, item.field].filter(Boolean).join(", "), item.notes,
    )),
    skills: [
      { label: SKILL_GROUPS[content.locale].technical, items: content.technicalSkills },
      { label: SKILL_GROUPS[content.locale].professional, items: content.professionalSkills },
    ].filter((row) => row.items.length > 0).map((row) => (
      <Text key={row.label} style={styles.block}>
        <Text style={{ fontWeight: 700 }}>{row.label}: </Text>
        {row.items.map((item) => item.name).join(", ")}
      </Text>
    )),
    // One line: "Romanian (Native) · English (C1)".
    languages: content.languages.length ? [paragraph(join(content.languages.map(languageLabel)))] : [],
    certifications: content.certifications.map((item) => entry(
      item.id, item.name, formatRange(item.date, "", false, content.locale), item.issuer,
    )),
    projects: roles(content.projects, true),
    volunteering: roles(content.volunteering),
    awards: content.awards.map((item) => lined(item.id, entry(item.id, item.name, date(item.date), item.issuer, item.description), item.bullets)),
    courses: content.courses.map((item) => lined(item.id, entry(item.id, item.name, date(item.date), item.provider), item.bullets)),
    publications: content.publications.map((item) => lined(item.id, entry(item.id, item.title, date(item.date), join([item.publisher, item.url])), item.bullets)),
    // Interests stay one line, unless some have lines: then each is its own entry.
    interests: content.interests.some((item) => item.bullets?.some((line) => line.text.trim()))
      ? content.interests.map((item) => lined(item.id, entry(item.id, item.name, ""), item.bullets))
      : content.interests.length ? [paragraph(join(content.interests.map((item) => item.name)))] : [],
    other: content.custom.map((item) => (
      <View key={item.id} style={styles.section}>
        {heading(item.title)}
        {item.details ? paragraph(item.details) : null}
      </View>
    )),
  };
  const layout = normalizeLayout(content.layout);
  const titles = join(b.titles);
  const contact = join([b.email, b.phone, b.location, b.website, b.linkedin]);
  return pdf(
    <Document title={b.fullName} language={content.locale}>
      <Page size="A4" style={styles.page}>
        {b.fullName || titles || contact || image ? (
          <View style={styles.header}>
            <View style={image ? { flex: 1 } : undefined}>
              {b.fullName ? <Text style={styles.name}>{b.fullName}</Text> : null}
              {titles ? paragraph(titles) : null}
              {contact ? <Text style={styles.contact}>{contact}</Text> : null}
            </View>
            {image ? <Image src={image} style={{ width: 72, height: 72, objectFit: "contain", ...(b.photo?.shape === "round" ? { borderRadius: 36 } : {}) }} /> : null}
          </View>
        ) : null}
        {layout.order.filter((key) => !layout.hidden.includes(key) && sections[key].length > 0).map((key) => (
          <View key={key} style={key === "other" ? undefined : styles.section}>
            {key !== "other" ? heading(layout.titles[key]?.trim() || CATEGORY[key].label[content.locale]) : null}
            {sections[key].map((body, index) => <View key={index}>{body}</View>)}
          </View>
        ))}
      </Page>
    </Document>,
  ).toBlob();
}

/**
 * The CV PDF fitted to 2 pages (owner's rule), by rendering it and counting its pages. Layout first: the template as
 * is, then tighter spacing, then a slightly smaller font (never below the readable minimum, margins never squeezed
 * further). When the smallest layout is still too long and `steps` are given (what may be left out, in order), the
 * fewest of them that fit are left out and the CV is rendered again. `content` is the CV as rendered and `left` what
 * was left out of it. `fits` is false only when nothing more could be left out.
 */
export async function fitCvPdf(
  content: CvContent,
  template: TemplateId | string | undefined,
  photo?: ExportPhoto,
  steps: readonly ShortenStep[] = [],
): Promise<{ blob: Blob; step: FitStep; pages: number; fits: boolean; content: CvContent; left: ShortenStep[] }> {
  const pagesOf = async (blob: Blob) => pdfPageCount(new Uint8Array(await blob.arrayBuffer()));
  const fitted = await fitToPages(fitSteps(template), async (step) => {
    const blob = await buildCvPdf(content, template, photo, step);
    return { result: blob, pages: await pagesOf(blob) };
  }, MAX_PAGES);
  if (fitted.fits || steps.length === 0) return { blob: fitted.result, step: fitted.step, pages: fitted.pages, fits: fitted.fits, content, left: [] };
  const rendered = new Map<number, Blob>();
  const found = await fewestSteps(steps.length, async (n) => {
    const blob = await buildCvPdf(applyShorten(content, steps.slice(0, n)), template, photo, fitted.step);
    rendered.set(n, blob);
    return pagesOf(blob);
  }, MAX_PAGES);
  const left = steps.slice(0, found.applied);
  return { blob: rendered.get(found.applied)!, step: fitted.step, pages: found.pages, fits: found.fits, content: applyShorten(content, left), left };
}

export function buildLetterPdf(
  letter: LetterDocxInput,
  header: LetterHeader,
  locale: string,
): Promise<Blob> {
  registerPdfFonts();
  const styles = StyleSheet.create({
    page: { padding: 54, fontFamily: PDF_FONTS.letter, fontSize: 11, lineHeight: 1.45, color: "#222222" },
    name: { fontSize: 23, fontWeight: 700, marginBottom: 6 },
    paragraph: { marginBottom: 10 },
  });
  const contact = join(header.contact ?? []);
  const recipient = join([header.company ?? "", header.role ?? ""]);
  const paragraphs: ReactNode[] = [
    ...(contact ? [contact] : []),
    new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(header.date ?? new Date()),
    ...(recipient ? [recipient] : []),
    ...(letter.greeting ? [letter.greeting] : []),
    ...letter.paragraphs,
    ...(letter.signOff ? [letter.signOff] : []),
    header.name,
  ];
  return pdf(
    <Document title={header.name} language={locale}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.name}>{header.name}</Text>
        {paragraphs.map((text, index) => <Text key={index} style={styles.paragraph}>{text}</Text>)}
      </Page>
    </Document>,
  ).toBlob();
}
