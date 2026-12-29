/**
 * A bullet list as the editor's RichTextEditor stores it: serialized Lexical
 * JSON, field for field as saved on 2026-12-29. Entry descriptions are stored
 * this way, so server code that reads them must handle it.
 */
export function lexicalBullets(items: string[]): string {
  const node = { direction: null, format: "", indent: 0, version: 1 };
  return JSON.stringify({
    root: {
      ...node,
      type: "root",
      children: [
        {
          ...node,
          type: "list",
          listType: "bullet",
          start: 1,
          tag: "ul",
          children: items.map((text, i) => ({
            ...node,
            type: "listitem",
            value: i + 1,
            children: [{ detail: 0, format: 0, mode: "normal", style: "", text, type: "text", version: 1 }],
          })),
        },
      ],
    },
  });
}
