import { TemplateAccentStyle } from "@/features/editor/components/resume-template-renderer";
import { ContactLine } from "@/features/editor/components/templates/shared";
import type { ResumeTemplate } from "@/features/editor/resource/templates";
import { cn } from "@/lib/utils";
import { greeting, letterParagraphs, signOff } from "../letter-fields";
import type { LetterHeader } from "../letter-resume";

export type LetterContent = {
  company: string;
  role: string;
  recipient: string;
  body: string;
};

/** "28 December 2026", the way the letter is dated. */
export function letterDate(date: Date = new Date()): string {
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/**
 * One page of cover letter in the resume's look: the same header (name, job
 * title, contact line) and accent colour as the chosen template, then the
 * date, the addressee, the body and the sign-off. The body is rendered as
 * text, never as HTML. Must be inside `.resume-preview-container`.
 */
export function LetterDocument({
  template,
  colorHex,
  header,
  letter,
  date,
  placeholder,
}: {
  template: ResumeTemplate;
  colorHex: string;
  /** The resume's name, job titles and contact details. */
  header: LetterHeader;
  letter: LetterContent;
  date: string;
  /** Shown in place of an empty body, in the editor's preview. */
  placeholder?: string;
}) {
  const fullName = [header.firstName, header.lastName].filter(Boolean).join(" ");
  const paragraphs = letterParagraphs(letter.body);
  const addressee = [letter.recipient.trim(), letter.company.trim()].filter(Boolean);

  return (
    // flow-root keeps margins inside: with no name above it, the accent rule's
    // margin would collapse up to <body>, push it past the page height and
    // print a blank second page.
    <article className="flow-root space-y-5 text-[13px] leading-relaxed">
      <TemplateAccentStyle template={template} colorHex={colorHex} />
      <header className="space-y-1">
        {fullName && <p className="text-2xl font-semibold">{fullName}</p>}
        {!!header.jobTitle?.length && (
          <p className="text-sm text-muted-foreground">{header.jobTitle.join(" · ")}</p>
        )}
        <ContactLine data={header} />
        <div aria-hidden="true" className={cn("mt-3 h-0.5 w-12", template.accent)} />
      </header>

      <p>{date}</p>

      {addressee.length > 0 && (
        <div>
          {addressee.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}

      {letter.role.trim() && <p className="font-semibold">Re: {letter.role.trim()}</p>}

      <p>{greeting(letter.recipient)}</p>

      {paragraphs.length > 0 ? (
        <div className="space-y-3">
          {paragraphs.map((paragraph, i) => (
            <p key={i}>{paragraph}</p>
          ))}
        </div>
      ) : (
        placeholder && <p className="italic text-muted-foreground">{placeholder}</p>
      )}

      <div className="break-inside-avoid">
        <p>{signOff(letter.recipient)}</p>
        {fullName && <p className="mt-6 font-semibold">{fullName}</p>}
      </div>
    </article>
  );
}
