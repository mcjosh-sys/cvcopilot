"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useState } from "react";
import { letterParagraphs, wordCount } from "../letter-fields";

/**
 * The AI's draft, read before it goes anywhere. Keeping it replaces the
 * letter in the editor (with an undo); discarding leaves the letter as it was.
 */
export function LetterReviewDialog({
  draft,
  replacing,
  onKeep,
  onDiscard,
}: {
  draft: string | null;
  /** Whether keeping it replaces a letter the user already has. */
  replacing: boolean;
  onKeep: (body: string) => void;
  onDiscard: () => void;
}) {
  // Kept while the dialog animates closed, so its text doesn't vanish first.
  const [shown, setShown] = useState(draft);
  if (draft !== null && draft !== shown) setShown(draft);
  const words = wordCount(shown ?? "");

  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && onDiscard()}>
      <DialogContent
        className="flex max-h-[92dvh] flex-col gap-0 p-0 sm:max-w-2xl"
        // The draft cost a credit, so a stray click or Escape doesn't throw it
        // away: it goes only with Discard or the close button.
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle className="text-xl">Your new cover letter</DialogTitle>
          <DialogDescription>
            Read it through and check every claim is yours.{" "}
            {replacing
              ? "Keeping it replaces the letter you have; you can undo that."
              : "Keeping it puts it in the editor, where you can change anything."}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="max-w-[65ch] space-y-3 text-sm leading-relaxed">
            {letterParagraphs(shown ?? "").map((paragraph, i) => (
              <p key={i}>{paragraph}</p>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-3 border-t px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs tabular-nums text-muted-foreground">
            {words} {words === 1 ? "word" : "words"}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button type="button" variant="outline" onClick={onDiscard}>
              Discard
            </Button>
            <Button type="button" onClick={() => shown && onKeep(shown)}>
              Keep this letter
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
