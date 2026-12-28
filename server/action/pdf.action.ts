import "server-only";

import { env } from "@/env";
import { Page } from "puppeteer-core";
import { getBrowser } from "./browser.action";

// Server-only, not a server action: route handlers call it after their own
// checks. The HTML is rendered from a saved resume but holds the user's text
// and photo URL, so the page may load nothing but photos and inline data.

const PHOTO_HOSTS = ["utfs.io"];

/** How long to wait for photos before printing without them. */
const IMAGE_WAIT_MS = 15_000;

/** Whether the PDF page may load this URL. Everything else is blocked. */
export function isAllowedPdfResource(url: string, appUrl: string = env.NEXT_PUBLIC_APP_URL): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (["data:", "blob:", "about:"].includes(parsed.protocol)) return true;
  try {
    if (parsed.origin === new URL(appUrl).origin) return true;
  } catch {
    // No usable app URL: only the photo hosts below.
  }
  if (parsed.protocol !== "https:") return false;
  return parsed.hostname.endsWith(".ufs.sh") || PHOTO_HOSTS.includes(parsed.hostname);
}

/** Locks a page down before untrusted HTML is set on it. */
export async function preparePdfPage(page: Page): Promise<void> {
  // The markup is static; scripts could only do harm.
  await page.setJavaScriptEnabled(false);
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (isAllowedPdfResource(request.url())) {
      request.continue();
    } else {
      request.abort("blockedbyclient");
    }
  });
}

/**
 * Page margins. Resumes print close to the edge (templates with their own
 * edges print with none); a letter gets the margins of a letter.
 */
const MARGINS = { none: "0cm", resume: "0.6cm", letter: "2cm" } as const;
export type PdfMargins = keyof typeof MARGINS;

export async function generatePdf(html: string, margins: PdfMargins) {
  const started = Date.now();
  const browser = await getBrowser();
  const browserMs = Date.now() - started;
  let page: Page | null = null;

  try {
    page = await browser.newPage();
    await preparePdfPage(page);

    await page.emulateMediaType("print");

    // JavaScript is off, so the page can't report when its images finish:
    // onload handlers never run. The load event fires once every image has
    // loaded or failed (blocked ones fail at once). If a photo host stalls,
    // print what has arrived rather than hang the request.
    await page
      .setContent(html, { waitUntil: "load", timeout: IMAGE_WAIT_MS })
      .catch((error) => {
        // By name: puppeteer's CJS and ESM builds each have their own class.
        if (!(error instanceof Error && error.name === "TimeoutError")) throw error;
        console.warn(`Images still loading after ${IMAGE_WAIT_MS} ms; printing without them`);
      });

    const margin = MARGINS[margins];

    const pdfBuffer = await page.pdf({
      format: "A4",
      margin: {
        top: margin,
        right: margin,
        bottom: margin,
        left: margin,
      },
      printBackground: true,
    });

    console.info(
      `[pdf] Generated in ${Date.now() - started} ms (browser ready in ${browserMs} ms)`,
    );

    return new Blob([pdfBuffer.buffer as ArrayBuffer], {
      type: "application/pdf",
    });
  } finally {
    await page?.close().catch(() => {});
  }
}
