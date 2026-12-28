/**
 * Turns the AI's reading of an uploaded CV into editor steps. The AI's reply is
 * untrusted: every field is checked, trimmed and capped here, and the AI only
 * ever returns plain text, so the only HTML in the result is the lists this
 * module builds from escaped text.
 */
import { createId } from "@paralleldrive/cuid2";
import { keepLanguageLevels, keepSkillChoices } from "@/features/ai/keep-user-choices";
import { getIconById } from "@/features/editor/resource/icons";
import { DEFAULT_STEPS } from "@/features/editor/resource/steps";
import type { Step } from "@/features/editor/types/editor-resume.type";

export type ImportedCv = {
  firstName: string;
  lastName: string;
  jobTitle: string;
  email: string;
  phone: string;
  city: string;
  country: string;
  links: { name: string; url: string }[];
  summary: string;
  experience: {
    position: string;
    company: string;
    city: string;
    country: string;
    startDate: string;
    endDate: string;
    isCurrent: boolean;
    bullets: string[];
  }[];
  education: {
    degree: string;
    school: string;
    city: string;
    country: string;
    startDate: string;
    endDate: string;
    isCurrent: boolean;
    details: string[];
  }[];
  skills: { name: string; category: string; level: string }[];
  languages: { name: string; level: string }[];
  projects: { title: string; url: string; startDate: string; endDate: string; bullets: string[] }[];
  certifications: {
    name: string;
    issuer: string;
    issueDate: string;
    expiryDate: string;
    credentialUrl: string;
  }[];
  awards: { title: string; issuer: string; date: string; description: string }[];
  otherSections: { title: string; items: string[] }[];
};

const MAX = {
  short: 200,
  line: 1_000,
  summary: 3_000,
  entries: 30,
  lines: 30,
  skills: 80,
};

type Fields = Record<string, unknown>;

const word = (value: unknown) => (typeof value === "string" ? value.trim().toUpperCase() : undefined);

const fields = (value: unknown): Fields =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};

/** One line of plain text, whitespace collapsed and capped. */
function text(value: unknown, max = MAX.short): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

const BULLET_MARK = /^(?:[-–—*•·▪●◦‣]+|\d{1,2}[.)])\s*/;

/** Lines of plain text, without bullet marks, empty ones dropped. */
function lines(value: unknown, maxLines = MAX.lines): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((line) => text(line, MAX.line).replace(BULLET_MARK, "").trim())
    .filter(Boolean)
    .slice(0, maxLines);
}

function entries<T>(value: unknown, read: (item: Fields) => T | null, max = MAX.entries): T[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, max * 2)
    .map((item) => read(fields(item)))
    .filter((item): item is T => item !== null)
    .slice(0, max);
}

/** "YYYY-MM" or "YYYY" as the editor's "YYYY-MM-DD", or "" when it isn't a date. */
export function importedDate(value: unknown): string {
  const match = /^(\d{4})(?:-(\d{1,2}))?(?:-\d{1,2})?$/.exec(text(value, 20));
  if (!match) return "";
  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : 1;
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return "";
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

/** A web address as https, or "" for anything that isn't one (mailto:, javascript:, …). */
export function importedUrl(value: unknown): string {
  const raw = text(value, 500).replace(/\s/g, "");
  if (!raw) return "";
  let url: string;
  if (/^https?:\/\//i.test(raw)) url = raw;
  else if (/^[a-z][a-z\d+.-]*:/i.test(raw)) return "";
  else url = `https://${raw.replace(/^\/+/, "")}`;
  try {
    const parsed = new URL(url);
    return parsed.hostname.includes(".") ? url : "";
  } catch {
    return "";
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to"]);

/**
 * "VOLUNTEERING" as "Volunteering": many CVs style headings in capitals, the
 * editor's sections don't. Short words in capitals are kept as acronyms
 * ("NYSC", "IT SKILLS" as "IT skills"), except small words like "AND".
 */
function headingCase(title: string): string {
  if (!/[A-Z]/.test(title) || title !== title.toUpperCase()) return title;
  return title
    .split(" ")
    .map((word, i) => {
      const lower = word.toLowerCase();
      if (/^[A-Z]{1,4}$/.test(word) && !SMALL_WORDS.has(lower)) return word;
      return i === 0 ? word.charAt(0) + lower.slice(1) : lower;
    })
    .join(" ");
}

function dates(item: Fields) {
  const isCurrent = item.isCurrent === true;
  return {
    startDate: importedDate(item.startDate),
    endDate: isCurrent ? "" : importedDate(item.endDate),
    isCurrent,
  };
}

/** Checks and cleans the AI's JSON. Anything missing or malformed becomes empty. */
export function normalizeImportedCv(raw: unknown): ImportedCv {
  const cv = fields(raw);
  const email = text(cv.email);

  const seenSkills = new Set<string>();
  const skills = entries(
    cv.skills,
    (s) => {
      const name = text(s.name, 80);
      const key = name.toLowerCase();
      if (!name || seenSkills.has(key)) return null;
      seenSkills.add(key);
      return { name, category: word(s.category), level: word(s.level) };
    },
    MAX.skills,
  );

  return {
    firstName: text(cv.firstName, 80),
    lastName: text(cv.lastName, 80),
    jobTitle: text(cv.jobTitle, 120),
    email: EMAIL.test(email) ? email : "",
    phone: text(cv.phone, 40),
    city: text(cv.city, 80),
    country: text(cv.country, 80),
    links: entries(
      cv.links,
      (l) => {
        const url = importedUrl(l.url);
        return url ? { name: text(l.name, 60) || new URL(url).hostname, url } : null;
      },
      10,
    ),
    summary: typeof cv.summary === "string" ? cv.summary.trim().slice(0, MAX.summary) : "",
    experience: entries(cv.experience, (e) => {
      const entry = {
        position: text(e.position, 120),
        company: text(e.company, 120),
        city: text(e.city, 80),
        country: text(e.country, 80),
        ...dates(e),
        bullets: lines(e.bullets),
      };
      return entry.position || entry.company ? entry : null;
    }),
    education: entries(cv.education, (e) => {
      const entry = {
        degree: text(e.degree, 160),
        school: text(e.school, 160),
        city: text(e.city, 80),
        country: text(e.country, 80),
        ...dates(e),
        details: lines(e.details, 10),
      };
      return entry.degree || entry.school ? entry : null;
    }),
    // New items: the AI's category and level when the database stores them, else the defaults.
    skills: keepSkillChoices([], skills) as ImportedCv["skills"],
    languages: keepLanguageLevels(
      [],
      entries(cv.languages, (l) => {
        const name = text(l.name, 60);
        return name ? { name, level: word(l.level) } : null;
      }, 15),
    ) as ImportedCv["languages"],
    projects: entries(cv.projects, (p) => {
      const title = text(p.title, 160);
      if (!title) return null;
      return {
        title,
        url: importedUrl(p.url),
        startDate: importedDate(p.startDate),
        endDate: importedDate(p.endDate),
        bullets: lines(p.bullets),
      };
    }),
    certifications: entries(cv.certifications, (c) => {
      const name = text(c.name, 160);
      if (!name) return null;
      return {
        name,
        issuer: text(c.issuer, 120),
        issueDate: importedDate(c.issueDate),
        expiryDate: importedDate(c.expiryDate),
        credentialUrl: importedUrl(c.credentialUrl),
      };
    }),
    awards: entries(cv.awards, (a) => {
      const title = text(a.title, 160);
      if (!title) return null;
      return {
        title,
        issuer: text(a.issuer, 120),
        date: importedDate(a.date),
        description: text(a.description, MAX.line),
      };
    }),
    otherSections: entries(
      cv.otherSections,
      (o) => {
        const title = headingCase(text(o.title, 60));
        const items = lines(o.items);
        return title && items.length > 0 ? { title, items } : null;
      },
      8,
    ),
  };
}

/** True when the AI found nothing that makes a resume: no name, roles, schooling or skills. */
export function isEmptyImport(cv: ImportedCv): boolean {
  return (
    !cv.firstName &&
    !cv.lastName &&
    cv.experience.length === 0 &&
    cv.education.length === 0 &&
    cv.skills.length === 0
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A bulleted list, the way the editor stores descriptions. */
export function bulletHtml(items: string[]): string {
  return items.length > 0 ? `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>` : "";
}

const paragraphHtml = (value: string) => (value ? `<p>${escapeHtml(value)}</p>` : "");

/**
 * The imported CV as the editor's steps: the standard sections filled in, the
 * optional ones turned on only when the CV has them, and anything else as
 * custom sections at the end.
 */
export function importedCvToSteps(cv: ImportedCv, newId: () => string = createId): Step[] {
  const has: Record<string, boolean> = {
    projects: cv.projects.length > 0,
    certifications: cv.certifications.length > 0,
    awards: cv.awards.length > 0,
    languages: cv.languages.length > 0,
  };

  const steps = DEFAULT_STEPS.map((step): Step => {
    const base = { ...step, enabled: step.id in has ? has[step.id] : step.enabled };
    switch (step.id) {
      case "header":
        return {
          ...base,
          id: "header",
          data: {
            firstName: cv.firstName,
            lastName: cv.lastName,
            jobTitle: cv.jobTitle ? [cv.jobTitle] : [],
            email: cv.email,
            phone: cv.phone,
            city: cv.city,
            country: cv.country,
            photoUrl: "",
            links: cv.links,
          },
        };
      case "summary":
        return { ...base, id: "summary", data: { summary: cv.summary } };
      case "experience":
        return {
          ...base,
          id: "experience",
          data: {
            workExperiences: cv.experience.map(({ bullets, ...e }) => ({
              ...e,
              description: bulletHtml(bullets),
            })),
          },
        };
      case "education":
        return {
          ...base,
          id: "education",
          data: {
            educations: cv.education.map(({ details, ...e }) => ({
              ...e,
              description: bulletHtml(details),
            })),
          },
        };
      case "skills":
        return {
          ...base,
          id: "skills",
          data: { skills: cv.skills as NonNullable<Extract<Step, { id: "skills" }>["data"]>["skills"] },
        };
      case "projects":
        return {
          ...base,
          id: "projects",
          data: {
            projects: cv.projects.map(({ bullets, ...p }) => ({
              ...p,
              description: bulletHtml(bullets),
            })),
          },
        };
      case "certifications":
        return { ...base, id: "certifications", data: { certifications: cv.certifications } };
      case "awards":
        return {
          ...base,
          id: "awards",
          data: {
            awards: cv.awards.map((a) => ({ ...a, description: paragraphHtml(a.description) })),
          },
        };
      case "languages":
        return {
          ...base,
          id: "languages",
          data: {
            languages: cv.languages as NonNullable<Extract<Step, { id: "languages" }>["data"]>["languages"],
          },
        };
      default:
        return base;
    }
  });

  const custom: Step[] = cv.otherSections.map((section) => ({
    id: `other-field-${newId()}`,
    title: section.title,
    icon: getIconById("star"),
    sidebarDesc: "custom field",
    desc: "custom field",
    enabled: true,
    data: { title: "", subtitle: "", description: bulletHtml(section.items), startDate: "", endDate: "" },
  }));

  return [...steps, ...custom];
}

const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the import found, for the review: "3 roles", "1 school", "12 skills"… Empty parts are left out. */
export function importSummary(cv: ImportedCv): string[] {
  return [
    cv.experience.length > 0 && counted(cv.experience.length, "role"),
    cv.education.length > 0 && counted(cv.education.length, "school"),
    cv.skills.length > 0 && counted(cv.skills.length, "skill"),
    cv.projects.length > 0 && counted(cv.projects.length, "project"),
    cv.certifications.length > 0 && counted(cv.certifications.length, "certification"),
    cv.awards.length > 0 && counted(cv.awards.length, "award"),
    cv.languages.length > 0 && counted(cv.languages.length, "language"),
    cv.links.length > 0 && counted(cv.links.length, "link"),
    cv.otherSections.length > 0 && counted(cv.otherSections.length, "other section"),
  ].filter((part): part is string => Boolean(part));
}

/** A name for the new resume: the person's name, else the file's. */
export function importedTitle(cv: ImportedCv, fileName: string): string {
  const name = [cv.firstName, cv.lastName].filter(Boolean).join(" ");
  const file = fileName.replace(/\.[^.]*$/, "").replace(/[_-]+/g, " ").trim();
  return (name ? `${name} (imported)` : file || "Imported CV").slice(0, 120);
}
