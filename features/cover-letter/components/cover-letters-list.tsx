"use client";

import { DownloadFileButton } from "@/components/download-file-button";
import { Button } from "@/components/ui/button";
import { STATUS_LABELS } from "@/features/applications/application-fields";
import { useFromNow } from "@/hooks/use-from-now";
import { Download, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { CoverLettersPage, LetterRow } from "../actions/cover-letter.actions";
import { coverLetterHref } from "../letter-links";
import { NewLetterDialog } from "./new-letter-dialog";

/** Every written cover letter, newest edit first, and the way to start another. */
export function CoverLettersList({ letters, jobsWithoutLetter, resumes }: CoverLettersPage) {
  const [newOpen, setNewOpen] = useState(false);
  const count = letters.length;

  return (
    <>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <h1 className="font-display text-3xl font-bold leading-tight sm:text-4xl [font-variation-settings:'opsz'_48]">
            Cover letters
          </h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {count === 0 ? "None written yet" : `${count} ${count === 1 ? "letter" : "letters"}`}
          </p>
        </div>
        <Button variant="tape" className="shrink-0" onClick={() => setNewOpen(true)}>
          <Plus aria-hidden="true" />
          New cover letter
        </Button>
      </header>

      {count === 0 ? (
        <div className="rounded-lg border border-dashed border-mark/35 px-6 py-10 sm:px-10 sm:py-14">
          <h2 className="text-lg font-semibold">A letter for each job you apply to</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Each cover letter belongs to a job on your board and takes its look from that job&apos;s
            resume. Start one here, or from a job&apos;s menu on{" "}
            <Link href="/applications" className="font-medium text-mark underline-offset-4 hover:underline">
              Applications
            </Link>
            .
          </p>
        </div>
      ) : (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {letters.map((letter) => (
            <LetterItem key={letter.jobId} letter={letter} />
          ))}
        </ul>
      )}

      <NewLetterDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        jobs={jobsWithoutLetter}
        resumes={resumes}
      />
    </>
  );
}

function LetterItem({ letter }: { letter: LetterRow }) {
  const edited = useFromNow(letter.updatedAt);
  const href = coverLetterHref(letter.jobId);

  return (
    <li className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-6 sm:px-5">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="break-words">
          <Link href={href} className="rounded-sm font-semibold underline-offset-4 hover:underline">
            {letter.role}
          </Link>{" "}
          <span className="text-muted-foreground">at {letter.company}</span>
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {STATUS_LABELS[letter.status]} · {letter.words} {letter.words === 1 ? "word" : "words"}
          {edited && ` · Edited ${edited}`}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {letter.resumeTitle ? `Uses ${letter.resumeTitle}` : "No resume: open it to choose one"}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link href={href} aria-label={`Open the letter for ${letter.role} at ${letter.company}`}>
            Open
          </Link>
        </Button>
        <DownloadFileButton
          file="coverLetter"
          variant="ghost"
          size="sm"
          // Letters go by job: the PDF route takes the job's id.
          prepare={async () => letter.jobId}
          disabled={!letter.resumeTitle}
          aria-label={`Download the letter for ${letter.role} at ${letter.company}`}
        >
          <Download aria-hidden="true" />
          Download
        </DownloadFileButton>
      </div>
    </li>
  );
}
