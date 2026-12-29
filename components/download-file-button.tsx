"use client";

import { Button } from "@/components/ui/button";
import { localDay } from "@/lib/local-day";
import { filenameFromDisposition } from "@/lib/filename";
import { cn, downloadObject } from "@/lib/utils";
import { Download, Loader2 } from "lucide-react";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { toast } from "sonner";

/** The files a resume can be downloaded as, each made on the server from what's saved. */
export const DOWNLOAD_FILES = {
  resume: {
    url: (id: string) => `/api/resumes/${id}/pdf`,
    fallbackName: "resume.pdf",
    noun: "PDF",
  },
  resumeWord: {
    url: (id: string) => `/api/resumes/${id}/docx`,
    fallbackName: "resume.docx",
    noun: "Word file",
  },
  coverLetter: {
    // The viewer's date, so the letter is dated the day the preview shows.
    // `id` is the job's: letters belong to jobs.
    url: (id: string) => `/api/applications/${id}/cover-letter/pdf?date=${localDay()}`,
    fallbackName: "cover-letter.pdf",
    noun: "PDF",
  },
} as const;

export type DownloadFile = keyof typeof DOWNLOAD_FILES;

const NOTHING_YET_ERROR =
  "There's nothing to download yet. Add some details to your resume first.";

/**
 * Fetches one file for a saved resume and saves it, with the toasts: what the
 * server says for a 429 or a 404 (such as a letter not written yet), and a
 * retry message for anything else. Resolves to whether the file was saved.
 */
export async function downloadResumeFile(file: DownloadFile, resumeId: string): Promise<boolean> {
  const { url, fallbackName, noun } = DOWNLOAD_FILES[file];
  try {
    const response = await fetch(url(encodeURIComponent(resumeId)));
    if (response.status === 429) {
      // Too many downloads in a short time: the server says when to retry.
      const body = await response.json().catch(() => null);
      toast.warning(body?.error || "Too many downloads. Try again in a minute.");
      return false;
    }
    if (response.status === 404) {
      const body = await response.json().catch(() => null);
      if (body?.error) {
        toast.error(body.error);
        return false;
      }
    }
    if (!response.ok) throw new Error(`Couldn't make the ${noun} (${response.status})`);

    const blob = await response.blob();
    const filename =
      filenameFromDisposition(response.headers.get("Content-Disposition")) ?? fallbackName;
    downloadObject(filename, blob);
    toast.success(`${noun} downloaded`);
    return true;
  } catch (error) {
    console.error(`Error downloading the ${noun}:`, error);
    toast.error(`Couldn't create the ${noun}. Check your connection and download again.`);
    return false;
  }
}

type DownloadSource =
  | { resumeId: string; prepare?: never }
  | {
      /**
       * Runs before the download and resolves to the id the file's address
       * takes: the resume's, or the job's for a cover letter. The editor
       * passes its `flush`, so the file includes edits not yet auto-saved.
       */
      prepare: () => Promise<string | null>;
      resumeId?: never;
    };

/**
 * Downloads a resume's files, one at a time: saves first when given
 * `prepare`, then fetches. `downloading` is the file in progress, if any.
 */
export function useFileDownload(source: DownloadSource) {
  const [downloading, setDownloading] = useState<DownloadFile | null>(null);
  const busy = useRef(false);

  const download = async (file: DownloadFile) => {
    if (busy.current) return;
    busy.current = true;
    setDownloading(file);
    try {
      let id: string | null | undefined = source.resumeId;
      if (source.prepare) {
        try {
          id = await source.prepare();
        } catch (error) {
          console.error("Error saving before the download:", error);
          const { noun } = DOWNLOAD_FILES[file];
          toast.error(`Couldn't save your latest changes, so the ${noun} wasn't created. Try again.`);
          return;
        }
      }
      if (!id) {
        toast.error(NOTHING_YET_ERROR);
        return;
      }
      await downloadResumeFile(file, id);
    } finally {
      busy.current = false;
      setDownloading(null);
    }
  };

  return { download, downloading };
}

/** Lets a button keep its width while it loads: content and spinner share one grid cell. */
export const DOWNLOAD_BUTTON_CLASS =
  "inline-grid [grid-template-areas:'stack'] relative justify-items-center items-center overflow-hidden";

/** A download button's content, swapped for a spinner while it loads. */
export function DownloadLabel({ loading, children }: { loading: boolean; children: ReactNode }) {
  return (
    <>
      <Loader2
        aria-hidden="true"
        className={cn(
          "[grid-area:stack] transition-opacity",
          loading ? "visible animate-spin" : "invisible opacity-0",
        )}
      />
      <span
        className={cn(
          "inline-flex items-center gap-2 [grid-area:stack] transition-opacity",
          loading ? "invisible opacity-0" : "visible opacity-100",
        )}
      >
        {children}
      </span>
    </>
  );
}

type DownloadFileButtonProps = Omit<ComponentProps<typeof Button>, "onClick"> & {
  /** Which file: the resume PDF (the default), its Word file, or its cover letter. */
  file?: DownloadFile;
} & DownloadSource;

/** One button that downloads one of a resume's files. */
export function DownloadFileButton({
  resumeId,
  prepare,
  file = "resume",
  className,
  children,
  disabled,
  ...props
}: DownloadFileButtonProps) {
  const { download, downloading } = useFileDownload(
    prepare ? { prepare } : { resumeId: resumeId as string },
  );
  const loading = downloading !== null;

  return (
    <Button
      {...props}
      onClick={() => download(file)}
      disabled={loading || disabled}
      aria-busy={loading || undefined}
      className={cn(DOWNLOAD_BUTTON_CLASS, className)}
    >
      <DownloadLabel loading={loading}>
        {children ? children : <Download aria-hidden="true" />}
      </DownloadLabel>
    </Button>
  );
}
