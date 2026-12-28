/**
 * Reads the text out of a CV file in the browser, so the file itself never
 * leaves the device. The PDF and Word readers are loaded only when needed.
 */
import { MAX_CV_FILE_BYTES } from "@/features/ai/input-limits";

/** A problem with the file, worded for the person who chose it. */
export class CvFileError extends Error {
  name = "CvFileError";
}

export type CvFileKind = "pdf" | "docx" | "doc";

const startsWith = (bytes: Uint8Array, signature: number[], at = 0) =>
  signature.every((b, i) => bytes[at + i] === b);

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // "PK\3\4": .docx is a zip
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // old .doc

/** What the file really is, from its first bytes rather than its name. */
export function sniffCvFile(bytes: Uint8Array): CvFileKind | null {
  // PDF readers accept the header anywhere in the first 1 KB.
  for (let i = 0; i <= Math.min(1024, bytes.length - PDF.length); i++) {
    if (startsWith(bytes, PDF, i)) return "pdf";
  }
  if (startsWith(bytes, ZIP)) return "docx";
  if (startsWith(bytes, OLE)) return "doc";
  return null;
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const { extractLinks, extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: true });
  // LinkedIn and many CV builders put profile links behind words like "LinkedIn".
  const links = await extractLinks(pdf)
    .then(({ links }) => links.flat())
    .catch(() => [] as string[]);
  const web = [...new Set(links.filter((l) => /^https?:\/\//i.test(l)))].slice(0, 20);
  return web.length > 0 ? `${text}\n\nLinks in the file:\n${web.join("\n")}` : text;
}

async function docxText(bytes: Uint8Array): Promise<string> {
  const mammoth = await import("mammoth");
  const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  // The browser build reads `arrayBuffer`, the Node build (tests) `buffer`; both open the same zip.
  const input = { arrayBuffer, buffer: arrayBuffer } as unknown as { arrayBuffer: ArrayBuffer };
  const { value } = await mammoth.extractRawText(input);
  return value;
}

const megabytes = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** The CV's text, or a `CvFileError` saying what's wrong with the file. */
export async function extractCvText(file: Blob): Promise<string> {
  if (file.size > MAX_CV_FILE_BYTES) {
    throw new CvFileError(
      `This file is ${megabytes(file.size)}. Choose one under ${megabytes(MAX_CV_FILE_BYTES)}; a CV exported as PDF is usually well under 1 MB.`,
    );
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffCvFile(bytes);
  if (kind === "doc") {
    throw new CvFileError("This is an old Word file (.doc). Save it as .docx or PDF, then import that.");
  }
  if (!kind) throw new CvFileError("Choose a PDF or a Word (.docx) file.");

  try {
    const text = kind === "pdf" ? await pdfText(bytes) : await docxText(bytes);
    return text.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  } catch (error) {
    if ((error as { name?: string })?.name === "PasswordException") {
      throw new CvFileError("This PDF is password-protected. Save a copy without the password, then import that.");
    }
    console.error("[import] Could not read the file", error);
    throw new CvFileError(
      kind === "pdf"
        ? "We couldn't read this PDF. Try exporting your CV as a PDF again."
        : "We couldn't read this Word file. Save it again as .docx or PDF, then import that.",
    );
  }
}
