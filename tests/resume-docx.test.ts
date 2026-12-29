import { describe, expect, mock, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import mammoth from "mammoth";
import type { TemplateResume } from "@/features/editor/components/templates/shared";
import { emptyResume, fullResume } from "./fixtures-resume";

mock.module("server-only", () => ({}));

const { resumeDocxBuffer } = await import("@/features/resume-docx/build-docx");
const { docxText } = await import("@/features/resume-docx/docx-text");

/** The file read back the way an ATS or Word would: HTML, plain text and the raw parts. */
async function readBack(data: TemplateResume) {
  const buffer = await resumeDocxBuffer(data);
  // Mammoth drops underline unless asked to keep it.
  const { value: html } = await mammoth.convertToHtml({ buffer }, { styleMap: ["u => u"] });
  const { value: raw } = await mammoth.extractRawText({ buffer });
  const parts = Object.fromEntries(
    Object.entries(unzipSync(new Uint8Array(buffer))).map(([name, bytes]) => [name, strFromU8(bytes)]),
  );
  const lines = raw.split("\n").map((line) => line.trim()).filter(Boolean);
  return { html, raw, lines, parts, xml: parts["word/document.xml"] };
}

const headings = (html: string) => [...html.matchAll(/<h1>(.*?)<\/h1>/g)].map((m) => m[1]);

/** The numbering instance (w:numId) of the paragraph holding `text`. */
const numIdOf = (xml: string, text: string) =>
  xml.split("<w:p>").concat(xml.split("<w:p ")).find((p) => p.includes(text))?.match(/<w:numId w:val="(\d+)"/)?.[1];

/** A Lexical editor state: a paragraph with a bold lead, then a bullet list. */
const LEXICAL = JSON.stringify({
  root: {
    type: "root", version: 1, direction: "ltr", format: "", indent: 0,
    children: [
      {
        type: "paragraph", version: 1, direction: "ltr", format: "", indent: 0, textFormat: 0, textStyle: "",
        children: [
          { type: "text", version: 1, detail: 0, format: 1, mode: "normal", style: "", text: "Analyst" },
          { type: "text", version: 1, detail: 0, format: 0, mode: "normal", style: "", text: " who ships reports." },
        ],
      },
      {
        type: "list", version: 1, direction: "ltr", format: "", indent: 0, listType: "bullet", start: 1, tag: "ul",
        children: [
          {
            type: "listitem", version: 1, direction: "ltr", format: "", indent: 0, value: 1,
            children: [{ type: "text", version: 1, detail: 0, format: 0, mode: "normal", style: "", text: "Weekly SQL dashboards" }],
          },
          {
            type: "listitem", version: 1, direction: "ltr", format: "", indent: 0, value: 2,
            children: [{ type: "text", version: 1, detail: 0, format: 0, mode: "normal", style: "", text: "Cut report time by 40%" }],
          },
        ],
      },
    ],
  },
});

describe("Word export: layout", () => {
  test("the name, job titles and contact line come first, in that order", async () => {
    const { lines, html } = await readBack(fullResume);
    expect(lines.slice(0, 3)).toEqual([
      "Ada Okafor",
      "Frontend Engineer",
      "Lagos, Nigeria | ada@example.com | +234 803 123 4567 | https://github.com/ada",
    ]);
    expect(html).toContain('<a href="https://github.com/ada">https://github.com/ada</a>');
  });

  test("sections follow the resume's order, each under a Heading 1 with a standard name", async () => {
    const { html } = await readBack({
      ...fullResume,
      sections: [{ id: "header" }, { id: "skills" }, { id: "summary" }, { id: "projects" }, { id: "experience" }, { id: "education" }],
    });
    // Projects is in the order but empty, so it has no heading.
    expect(headings(html)).toEqual(["Skills", "Summary", "Experience", "Education"]);
  });

  test("a section left out of the resume's sections isn't in the file", async () => {
    const { raw } = await readBack({ ...fullResume, sections: [{ id: "header" }, { id: "experience" }] });
    expect(raw).not.toContain("University of Lagos");
    expect(raw).not.toContain("Frontend engineer with six years");
    expect(raw).toContain("Paylane");
  });

  test("an entry is its title and dates on one line, then the company and place", async () => {
    const { lines, xml } = await readBack(fullResume);
    const at = lines.indexOf("Senior Frontend Engineer\tMar 2022 – Present");
    expect(at).toBeGreaterThan(-1);
    expect(lines[at + 1]).toBe("Paylane, Lagos, Nigeria");
    // The dates sit on a right tab at the text's right edge: A4 minus two 2 cm margins.
    expect(xml).toContain('<w:tab w:val="right" w:pos="9638"/>');
  });

  test("bullets become a Word bullet list, numbers a numbered one, nesting kept", async () => {
    const { html } = await readBack({
      ...emptyResume,
      summary: "<ol><li>First</li><li>Second<ul><li>Nested point</li></ul></li></ol><p><strong>Bold</strong> and <em>italic</em> and <u>underlined</u></p>",
      experience: fullResume.experience,
      sections: [{ id: "header" }, { id: "summary" }, { id: "experience" }],
    });
    expect(html).toContain("<ol><li>First</li><li>Second<ul><li>Nested point</li></ul></li></ol>");
    expect(html).toContain("<ul><li>Led the migration of 40 screens to Next.js, cutting page load time by 35%.</li>");
    expect(html).toContain("<strong>Bold</strong> and <em>italic</em> and <u>underlined</u>");
  });

  test("each numbered list counts from 1 on its own", async () => {
    const { xml } = await readBack({
      ...emptyResume,
      summary: "<ol><li>Alpha one</li><li>Alpha two</li></ol>",
      experience: [{ position: "Analyst", description: "<ol><li>Beta one</li></ol>" }],
      sections: [{ id: "header" }, { id: "summary" }, { id: "experience" }],
    });
    expect(numIdOf(xml, "Alpha one")).toBeDefined();
    expect(numIdOf(xml, "Alpha two")).toBe(numIdOf(xml, "Alpha one"));
    expect(numIdOf(xml, "Beta one")).not.toBe(numIdOf(xml, "Alpha one"));
  });

  test("Lexical JSON, HTML and plain text all come through", async () => {
    const asHtml = "<p><strong>Analyst</strong> who ships reports.</p><ul><li>Weekly SQL dashboards</li><li>Cut report time by 40%</li></ul>";
    const summary = (value: string): TemplateResume => ({ ...emptyResume, summary: value, sections: [{ id: "header" }, { id: "summary" }] });
    const fromLexical = await readBack(summary(LEXICAL));
    const fromHtml = await readBack(summary(asHtml));
    expect(fromLexical.html).toBe(fromHtml.html);
    expect(fromLexical.html).toContain("<strong>Analyst</strong> who ships reports.");
    expect(fromLexical.html).toContain("<ul><li>Weekly SQL dashboards</li><li>Cut report time by 40%</li></ul>");

    const plain = await readBack(summary("Line one\n\nLine   two"));
    expect(plain.lines).toEqual(["Summary", "Line one", "Line two"]);
  });

  test("skills are listed by category; custom sections keep their own title", async () => {
    const { html, lines } = await readBack({
      ...emptyResume,
      skills: [
        { name: "SQL", category: "TECHNICAL" },
        { name: "Python", category: "TECHNICAL" },
        { name: "Mentoring", category: "SOFT" },
      ],
      languages: [{ name: "English", level: "NATIVE" }, { name: "French", level: "B2" }, { name: "Yoruba", level: "FLUENT" }],
      otherFields: [{ id: "vol1", title: "Code club tutor", subtitle: "Yaba library", startDate: "2021-01-01", endDate: "2022-06-01", description: "<p>Taught teenagers Python.</p>" }],
      sections: [{ id: "header" }, { id: "skills" }, { id: "languages" }, { id: "other-field-vol1", title: "Volunteering" }],
    });
    expect(headings(html)).toEqual(["Skills", "Languages", "Volunteering"]);
    expect(lines).toContain("Technical: SQL, Python");
    expect(lines).toContain("Soft skills: Mentoring");
    // Stored levels are the LanguageLevel enum; free text is left as written.
    expect(lines).toContain("English (Native), French (B2), Yoruba (Fluent)");
    expect(lines).toContain("Code club tutor\tJan 2021 – Jun 2022");
    expect(lines).toContain("Yaba library");
  });

  test("leaves out the photo and has no images, tables, headers or footers", async () => {
    const { parts, xml } = await readBack({ ...fullResume, photoUrl: "https://utfs.io/f/photo-of-ada.png" });
    const names = Object.keys(parts);
    expect(names.some((name) => name.startsWith("word/media/"))).toBe(false);
    expect(names.some((name) => /word\/(header|footer)\d*\.xml/.test(name))).toBe(false);
    expect(Object.values(parts).join("")).not.toContain("photo-of-ada");
    expect(xml).not.toContain("<w:tbl>");
    expect(xml).not.toContain("<w:drawing>");
  });

  test("the document properties name the person, not the library's default", async () => {
    const { parts } = await readBack(fullResume);
    expect(parts["docProps/core.xml"]).toContain("<dc:title>Ada Okafor - Resume</dc:title>");
    expect(parts["docProps/core.xml"]).toContain("<dc:creator>Ada Okafor</dc:creator>");
    expect(parts["docProps/core.xml"]).not.toContain("Un-named");
  });
});

describe("Word export: unsafe input", () => {
  test("javascript: and data: links never become hyperlinks, wherever they are", async () => {
    const { parts, html, raw } = await readBack({
      ...fullResume,
      links: [{ name: "Site", url: "javascript:alert(1)" }],
      summary: '<p>See <a href="javascript:alert(2)">my work</a> and <a href="https://ada.dev">my site</a>.</p>',
      projects: [{ title: "Dashboards", url: "data:text/html,<script>alert(3)</script>" }],
      certifications: [{ name: "AWS", issuer: "Amazon", credentialUrl: "JavaScript:alert(4)" }],
      sections: [{ id: "header" }, { id: "summary" }, { id: "projects" }, { id: "certifications" }],
    });
    const everything = Object.values(parts).join("\n");
    expect(everything).not.toMatch(/Target="(javascript|data):/i);
    expect(html).not.toMatch(/href="(javascript|data):/i);
    expect(html).toContain('<a href="https://ada.dev">my site</a>');
    // The text is still there, as plain text.
    expect(raw).toContain("javascript:alert(1)");
    expect(raw).toContain("my work");
    expect(raw).toContain("JavaScript:alert(4)");
  });

  test("a project URL typed without https:// still links, shown as typed", async () => {
    const { html, raw } = await readBack({
      ...emptyResume,
      projects: [
        { title: "Dashboards", url: "github.com/ada/dashboards" },
        { title: "Notes", url: "my portfolio" },
      ],
      sections: [{ id: "header" }, { id: "projects" }],
    });
    expect(html).toContain('<a href="https://github.com/ada/dashboards">github.com/ada/dashboards</a>');
    expect(html).not.toContain('href="https://my portfolio"');
    expect(raw).toContain("my portfolio");
  });

  test("control characters pasted from a PDF don't break the file", async () => {
    const { lines, parts } = await readBack({
      ...emptyResume,
      firstName: "Ada\u0000",
      lastName: "Oka\u000Bfor",
      summary: "Results\u0001 driven\u000B lead\uffff \uD800x",
      experience: [{ position: "Lead\tAnalyst\u0007", company: "Kuda\uDC00" }],
      sections: [{ id: "header" }, { id: "summary" }, { id: "experience" }],
    });
    expect(lines).toContain("Ada Okafor");
    expect(lines).toContain("Results driven lead x");
    expect(lines).toContain("Lead Analyst");
    expect(lines).toContain("Kuda");
    // In every part, including the document properties, which carry the name.
    expect(Object.values(parts).join("")).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/);
    expect(parts["docProps/core.xml"]).toContain("<dc:title>Ada Okafor - Resume</dc:title>");
  });

  test("docxText keeps surrogate pairs and line breaks, drops the rest", () => {
    expect(docxText("Emoji 🚀 ok")).toBe("Emoji 🚀 ok");
    expect(docxText("a\u0002b\tc\nd")).toBe("ab c\nd");
    expect(docxText(undefined)).toBe("");
  });

  test("an empty resume still makes a file Word can open", async () => {
    const { lines } = await readBack(emptyResume);
    expect(lines).toEqual([]);
  });
});
