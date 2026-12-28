import { describe, expect, test } from "bun:test";
import JSZip from "jszip";

const { CvFileError, extractCvText, sniffCvFile } = await import("@/features/import/extract-cv-text");
const { cvTextProblem, MAX_CV_FILE_BYTES } = await import("@/features/ai/input-limits");

/** A one-page PDF. pdf.js rebuilds the missing cross-reference table itself. */
function pdf(lines: string[], { links = [] }: { links?: string[] } = {}): Blob {
  const content = lines.length
    ? `BT /F1 12 Tf 14 TL 72 720 Td ${lines.map((l) => `(${l}) Tj T*`).join(" ")} ET`
    : "";
  const annots = links.length ? `/Annots [${links.map((_, i) => `${6 + i} 0 R`).join(" ")}]` : "";
  const objects = [
    "1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj",
    "2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj",
    `3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources <</Font <</F1 5 0 R>>>> ${annots}>> endobj`,
    `4 0 obj <</Length ${content.length}>> stream\n${content}\nendstream endobj`,
    "5 0 obj <</Type /Font /Subtype /Type1 /BaseFont /Helvetica>> endobj",
    ...links.map(
      (url, i) =>
        `${6 + i} 0 obj <</Type /Annot /Subtype /Link /Rect [72 ${700 - 14 * i} 200 ${712 - 14 * i}] /A <</S /URI /URI (${url})>>>> endobj`,
    ),
  ];
  return new Blob([`%PDF-1.4\n${objects.join("\n")}\ntrailer <</Root 1 0 R>>\n%%EOF\n`]);
}

async function docx(paragraphs: string[]): Promise<Blob> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs
      .map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`)
      .join("")}</w:body></w:document>`,
  );
  return new Blob([await zip.generateAsync({ type: "arraybuffer" })]);
}

const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

describe("sniffCvFile", () => {
  test("goes by the file's contents, not its name", async () => {
    expect(sniffCvFile(await bytes(pdf(["Ada"])))).toBe("pdf");
    expect(sniffCvFile(await bytes(await docx(["Ada"])))).toBe("docx");
    expect(sniffCvFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).toBe("doc");
    expect(sniffCvFile(new TextEncoder().encode("just some text"))).toBeNull();
    expect(sniffCvFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull(); // a PNG
  });
});

describe("extractCvText", () => {
  test("reads a PDF line by line, with its link annotations", async () => {
    const text = await extractCvText(
      pdf(["Ada Okafor", "Frontend Engineer", "Paylane, 2022 to now"], {
        links: ["https://www.linkedin.com/in/ada", "https://github.com/ada", "https://github.com/ada"],
      }),
    );
    expect(text).toContain("Ada Okafor\nFrontend Engineer\nPaylane, 2022 to now");
    expect(text).toContain("Links in the file:\nhttps://www.linkedin.com/in/ada\nhttps://github.com/ada");
    expect(text.match(/github/g)).toHaveLength(1);
  });

  test("reads a Word file", async () => {
    const text = await extractCvText(await docx(["Ada Okafor", "Frontend Engineer"]));
    expect(text).toBe("Ada Okafor\n\nFrontend Engineer");
  });

  test("a PDF without text comes back empty, which reads as a scan", async () => {
    const text = await extractCvText(pdf([]));
    expect(text).toBe("");
    expect(cvTextProblem(text)).toContain("scan or a photo");
  });

  test("explains files it can't take", async () => {
    const reject = (blob: Blob) => extractCvText(blob).then(() => null, (e) => e);
    const old = await reject(new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])]));
    expect(old).toBeInstanceOf(CvFileError);
    expect(old.message).toContain("old Word file (.doc)");

    const image = await reject(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])]));
    expect(image.message).toBe("Choose a PDF or a Word (.docx) file.");

    const big = await reject(new Blob([new Uint8Array(MAX_CV_FILE_BYTES + 1)]));
    expect(big.message).toContain("This file is 5.0 MB");

    const brokenZip = await reject(new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])]));
    expect(brokenZip).toBeInstanceOf(CvFileError);
    expect(brokenZip.message).toContain("couldn't read this Word file");
  });
});
