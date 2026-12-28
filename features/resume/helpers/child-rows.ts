/**
 * Which of a resume's lists a save actually changes.
 *
 * Autosave sends the whole resume after every edit, and most edits touch one
 * field. Comparing what's sent with the stored rows lets the server rewrite
 * only the lists that differ instead of deleting and recreating them all.
 */
import { createId } from "@paralleldrive/cuid2";

type Row = Record<string, unknown>;

/** In the order they are created: other fields before the sections that point at them. */
export const CHILD_LISTS = [
  "links",
  "workExperiences",
  "educations",
  "otherFields",
  "sections",
  "skills",
  "projects",
  "certifications",
  "awards",
  "languages",
] as const;

export type ChildList = (typeof CHILD_LISTS)[number];

export type ChildRows = Record<ChildList, Row[]>;

/**
 * Column defaults from prisma/schema.prisma. A row sent without one of these
 * keys is stored with the default, so the comparison fills them in.
 */
export const COLUMN_DEFAULTS: Record<ChildList, Row> = {
  links: {},
  workExperiences: { isCurrent: false, order: 0 },
  educations: { isCurrent: false, order: 0 },
  otherFields: { order: 0 },
  sections: { enabled: true, icon: "star", description: "", sidebarDescription: "" },
  skills: { level: "BEGINNER", category: "TECHNICAL", order: 0 },
  projects: { order: 0 },
  certifications: { order: 0 },
  awards: { order: 0 },
  languages: { level: "BEGINNER", order: 0 },
};

/**
 * Columns that don't count as content. A rewrite gives rows a new id and this
 * resume's id, except other fields: they keep the id the editor sends, because
 * sections point at it.
 */
function ignoredKeys(list: ChildList): readonly string[] {
  return list === "otherFields" ? ["resumeId"] : ["id", "resumeId"];
}

type WithLists = Partial<Record<ChildList, Row[] | null>>;

/** Every list of a resume; a missing one is empty. */
export function listsOf(resume: WithLists): ChildRows {
  const rows = {} as ChildRows;
  for (const list of CHILD_LISTS) rows[list] = resume[list] ?? [];
  return rows;
}

/**
 * The rows a save stores for each list. A list that isn't sent is cleared,
 * and links need a name and a URL.
 */
export function rowsToStore(data: WithLists): ChildRows {
  const rows = listsOf(data);
  rows.links = rows.links.filter((link) => link.name && link.url);
  return rows;
}

/** Dates compare by time; a missing value matches null. */
function sameValue(stored: unknown, sent: unknown): boolean {
  if (stored instanceof Date) {
    if (!(sent instanceof Date) && typeof sent !== "string") return false;
    return new Date(sent).getTime() === stored.getTime();
  }
  return (stored ?? null) === (sent ?? null);
}

/**
 * Whether storing `sent` would give the same row. Every key on either side
 * counts, so a column added to the schema later can only make rows differ,
 * never hide a change.
 */
function sameRow(list: ChildList, stored: Row, sent: Row): boolean {
  const ignored = ignoredKeys(list);
  const defaults = COLUMN_DEFAULTS[list];
  for (const key of new Set([...Object.keys(stored), ...Object.keys(sent)])) {
    if (ignored.includes(key)) continue;
    const value = sent[key] === undefined ? defaults[key] : sent[key];
    if (!sameValue(stored[key], value)) return false;
  }
  return true;
}

/**
 * The lists to rewrite. Rows compare in order, so a reordered list counts as
 * changed. Deleting other fields deletes their sections too (the foreign key
 * cascades), so sections are rewritten whenever other fields are.
 */
export function changedLists(stored: ChildRows, sent: ChildRows): Set<ChildList> {
  const changed = new Set<ChildList>();
  for (const list of CHILD_LISTS) {
    const before = stored[list];
    const after = sent[list];
    if (before.length !== after.length || before.some((row, i) => !sameRow(list, row, after[i]))) {
      changed.add(list);
    }
  }
  if (changed.has("otherFields")) changed.add("sections");
  return changed;
}

/**
 * A resume's rows, ready to store under another resume. Each row gets a new
 * id. Sections point at their other fields, and a section's otherFieldId is
 * unique, so copied fields get ids of their own and their sections point at
 * those. A section whose field isn't in the list loses the link.
 */
export function copyRows(rows: ChildRows, newId: () => string = createId): ChildRows {
  const fieldIds = new Map(rows.otherFields.map((field) => [field.id, newId()]));
  const copy = {} as ChildRows;
  for (const list of CHILD_LISTS) {
    copy[list] = rows[list].map(({ id, ...rest }) => {
      delete rest.resumeId;
      if (list === "otherFields") return { id: fieldIds.get(id), ...rest };
      if (list === "sections" && rest.otherFieldId != null) {
        return { ...rest, otherFieldId: fieldIds.get(rest.otherFieldId) ?? null };
      }
      return rest;
    });
  }
  return copy;
}
