"use client";

import type { TemplateResume } from "@/features/editor/components/templates/shared";
import type { ResumeTemplate } from "@/features/editor/resource/templates";
import { useDimensions } from "@/hooks/use-dimensions";
import { useToday } from "@/hooks/use-today";
import { LetterDocument, letterDate, type LetterContent } from "./letter-document";

/** The letter on an A4 page, scaled to the width it has, like the resume preview. */
export function LetterPreview({
  template,
  colorHex,
  header,
  letter,
}: {
  template: ResumeTemplate;
  colorHex: string;
  header: TemplateResume;
  letter: LetterContent;
}) {
  const { targetRef, dimensions } = useDimensions();
  // The viewer's own date; blank until hydrated, as the server doesn't know it.
  const today = useToday();

  return (
    <div ref={targetRef} className="relative aspect-210/297 h-fit w-full bg-white text-black shadow-sm ring-1 ring-border">
      <div
        style={{ zoom: (1 / 794) * dimensions.width }}
        // The PDF's page margins, so the preview breaks lines where the PDF does.
        className="resume-preview-container light h-fit w-full p-[2cm]"
      >
        <LetterDocument
          template={template}
          colorHex={colorHex}
          header={header}
          letter={letter}
          date={today ? letterDate(new Date(`${today}T12:00:00`)) : " "}
          placeholder="Your letter appears here as you write it."
        />
      </div>
    </div>
  );
}
