import { env } from "@/env";
import { runWithDom } from "@/lib/dom";
import type { ReactElement } from "react";

export function renderReactToHtml(css: string, content: string) {
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <style>${css}</style>
        <meta charset="utf-8" />
      </head>
      <body style="background-color: oklch(1 0 0); color: oklch(0.145 0 0)">
        ${content}
      </body>
    </html>
  `;
}

/**
 * A page rendered on the server as a whole HTML document with the app's
 * stylesheet inlined, ready for `generatePdf`. The PDF routes call it after
 * their own checks.
 */
export async function printableHtml(page: ReactElement): Promise<string> {
  const { renderToString } = await import("react-dom/server");
  const css = await fetch(`${env.NEXT_PUBLIC_APP_URL}/css/main.css`).then((res) => res.text());
  return runWithDom(() => renderReactToHtml(css, renderToString(page)));
}
