"use client";

import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Fragment, useId } from "react";
import type { AnswerStatus } from "../hooks/use-prep-answers";
import { MAX_ANSWER_LENGTH, type PrepQuestion, type StarPrompts } from "../prep-fields";

const STATUS_TEXT: Record<AnswerStatus, string> = {
  unsaved: "Unsaved",
  saving: "Saving…",
  saved: "Saved",
  error: "Not saved",
};

const STAR_STEPS: [keyof StarPrompts, string][] = [
  ["situation", "Situation"],
  ["task", "Task"],
  ["action", "Action"],
  ["result", "Result"],
];

/** The counter shows once an answer is this close to the limit. */
const COUNT_FROM = MAX_ANSWER_LENGTH - 200;

/** One likely question: why it's asked, the user's own bullets, prompts and their answer. */
export function QuestionCard({
  question,
  value,
  status,
  error,
  onChange,
}: {
  question: PrepQuestion;
  value: string;
  status?: AnswerStatus;
  error?: string;
  onChange: (text: string) => void;
}) {
  const id = useId();
  const { star } = question;

  return (
    <Card className="gap-5 p-5 sm:p-6">
      <div className="space-y-2">
        <h3 className="text-lg font-semibold leading-snug text-balance">{question.question}</h3>
        {question.why && (
          <p className="text-sm leading-relaxed text-muted-foreground">
            <span className="font-medium text-foreground">Why they ask:</span> {question.why}
          </p>
        )}
      </div>

      {question.evidence.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">From your resume</p>
          <ul className="space-y-2">
            {question.evidence.map((evidence) => (
              <li key={evidence.ref}>
                <figure className="rounded-md border bg-muted/50 px-3 py-2.5">
                  <blockquote className="text-sm leading-relaxed">{evidence.text}</blockquote>
                  <figcaption className="mt-1 text-xs text-muted-foreground">{evidence.source}</figcaption>
                </figure>
              </li>
            ))}
          </ul>
        </div>
      )}

      {star && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Tell it as a story</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm leading-relaxed">
            {STAR_STEPS.map(([key, label]) => (
              <Fragment key={key}>
                <dt className="font-semibold">{label}</dt>
                <dd className="text-muted-foreground">{star[key]}</dd>
              </Fragment>
            ))}
          </dl>
        </div>
      )}

      {question.hint && (
        <p className="text-sm leading-relaxed">
          <span className="font-medium">How to answer:</span> {question.hint}
        </p>
      )}

      <div className="space-y-2 border-t pt-4">
        <div className="flex items-baseline justify-between gap-3">
          <Label htmlFor={id}>Your answer</Label>
          <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
            {status ? STATUS_TEXT[status] : ""}
          </span>
        </div>
        <Textarea
          id={id}
          value={value}
          maxLength={MAX_ANSWER_LENGTH}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Notes for your answer: what happened, what you did, what changed."
          aria-describedby={error && status === "error" ? `${id}-error` : undefined}
          className="min-h-24 leading-relaxed"
        />
        {value.length >= COUNT_FROM && (
          <p className="text-xs tabular-nums text-muted-foreground">
            {value.length.toLocaleString("en")} of {MAX_ANSWER_LENGTH.toLocaleString("en")} characters
          </p>
        )}
        {error && status === "error" && (
          <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </Card>
  );
}
