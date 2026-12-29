"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { ApplicationCard } from "../actions/applications.actions";

export function DeleteApplicationDialog({
  card,
  onCancel,
  onConfirm,
}: {
  card: ApplicationCard | null;
  onCancel: () => void;
  onConfirm: (card: ApplicationCard) => void;
}) {
  return (
    <AlertDialog open={card !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this job?</AlertDialogTitle>
          <AlertDialogDescription>
            {card && (
              <>
                {card.role} at {card.company} comes off your board, with its notes and job
                description, and any cover letter or interview prep written for it.
                {card.resume && " The resume you linked stays in your resumes."}
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => card && onConfirm(card)}>
            Delete job
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
