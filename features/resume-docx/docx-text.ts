/**
 * Characters XML 1.0 doesn't allow: C0 controls other than tab, newline and
 * carriage return, U+FFFE and U+FFFF, and surrogates that aren't part of a
 * pair. Word reports a file holding any of them as corrupt and won't open it,
 * and text pasted from PDFs carries them. The docx library escapes `& < >` but
 * doesn't remove these.
 */
const NOT_XML = new RegExp(
  [
    "[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\ufffe\\uffff]",
    "[\\ud800-\\udbff](?![\\udc00-\\udfff])", // a high surrogate with no low one after it
    "(?<![\\ud800-\\udbff])[\\udc00-\\udfff]", // a low surrogate with no high one before it
  ].join("|"),
  "g",
);

/**
 * Text that's safe in a Word run: no characters XML forbids, and tabs as
 * spaces (a tab would jump to the dates' tab stop). Line breaks are kept for
 * the caller to turn into breaks or paragraphs.
 */
export function docxText(text: string | null | undefined): string {
  return (text ?? "").replace(NOT_XML, "").replace(/\t/g, " ");
}
