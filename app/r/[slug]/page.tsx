import { Button } from "@/components/ui/button";
import { findSharedResume, sharedName, sharedResumeHtml } from "@/features/share/public-resume";
import { countShareView } from "@/features/share/share-views";
import { getUserPlan } from "@/lib/subscription";
import { auth } from "@clerk/nextjs/server";
import { Download } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

// Every request reads the link fresh: turning it off, or replacing it, works
// at once, edits show at once, and each view is counted.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

/** One lookup per request, shared by the metadata and the page. */
const getShared = cache(findSharedResume);

/** Keeps the A4 page inside the screen, before the first paint. */
const FIT_PAGE = `(function(){var f=document.getElementById("shared-page");var p=f&&f.firstElementChild;if(!p)return;function fit(){p.style.zoom=String(Math.min(1,f.clientWidth/794))}fit();addEventListener("resize",fit)})();`;

const roleOf = (jobTitle: string[]) => jobTitle.map((t) => t.trim()).filter(Boolean).join(" · ");

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const shared = await getShared((await params).slug);
  const robots = { index: false, follow: false };
  if (!shared) return { title: "Not found", robots };
  const name = sharedName(shared.resume) || "Resume";
  const role = roleOf(shared.resume.jobTitle);
  const title = role ? `${name}, ${role}` : name;
  const description = `${name}'s resume. Read it here or download the PDF.`;
  return {
    title: { absolute: title },
    description,
    robots,
    // Replaces the site's preview: the shared resume, with no product image.
    openGraph: { title, description, type: "profile", url: `/r/${shared.share.slug}` },
    twitter: { card: "summary", title, description },
  };
}

export default async function SharedResumePage({ params }: Props) {
  const shared = await getShared((await params).slug);
  if (!shared) notFound();
  const { share, resume } = shared;

  const [{ userId: viewerId }, requestHeaders, plan, html] = await Promise.all([
    auth(),
    headers(),
    getUserPlan(share.userId),
    sharedResumeHtml(resume),
  ]);
  await countShareView(share, { headers: requestHeaders, viewerId }).catch((error) =>
    console.error("[share] Could not count a view", error),
  );

  const name = sharedName(resume);
  const role = roleOf(resume.jobTitle);

  return (
    <div className="flex min-h-dvh flex-col bg-pattern-paper">
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-[826px] items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <h1 className="truncate font-display text-lg leading-tight sm:text-xl">{name || "Resume"}</h1>
            {role && <p className="truncate text-xs text-muted-foreground sm:text-sm">{role}</p>}
          </div>
          <Button asChild variant="tape" className="shrink-0">
            <a href={`/r/${share.slug}/pdf`}>
              <Download aria-hidden="true" />
              Download PDF
            </a>
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[826px] flex-1 px-4 py-6">
        <div id="shared-page" className="w-full">
          {/* Markup rendered on the server from the resume; its zoom is set by FIT_PAGE.
              An A4 sheet at 96 dpi with the editor preview's padding. */}
          <div
            className="light min-h-[1123px] w-[794px] bg-white p-6 text-black shadow-sm ring-1 ring-border"
            suppressHydrationWarning
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
        <script dangerouslySetInnerHTML={{ __html: FIT_PAGE }} />
      </main>

      {plan === "FREE" && (
        <footer className="px-4 pb-6 text-center text-xs text-muted-foreground">
          Made with{" "}
          <Link href="/" className="font-medium text-mark underline-offset-4 hover:underline">
            CV Copilot
          </Link>
        </footer>
      )}
    </div>
  );
}
