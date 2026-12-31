"use client";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/logo";
import {
  MobileMenu,
  MobileMenuContent,
  MobileMenuItem,
  MobileMenuTrigger,
} from "@/components/ui/mobile-menu";
import { getCurrentPlan } from "@/features/ai/actions/usage.action";
import { PLAN_CHANGED_EVENT } from "@/lib/plans";
import { UserButton } from "@clerk/nextjs";
import { CreditCard } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ThemeToggle } from "./theme-toggle";
import { cn } from "@/lib/utils";

/** The signed-in sections, and the paths each one covers. */
const NAV = [
  { name: "Resumes", href: "/dashboard", paths: ["/dashboard", "/resumes"] },
  { name: "Applications", href: "/applications", paths: ["/applications"] },
  { name: "Cover letters", href: "/cover-letters", paths: ["/cover-letters"] },
];

const isCurrent = (pathname: string, paths: string[]) =>
  paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));

function PlanBadge() {
  const [plan, setPlan] = useState<"FREE" | "PRO" | "TEAM" | null>(null);

  useEffect(() => {
    const load = () =>
      getCurrentPlan()
        .then((p) => setPlan(p as "FREE" | "PRO" | "TEAM"))
        .catch(() => {});
    load();
    // A trial started in this tab changes the plan without a reload.
    window.addEventListener(PLAN_CHANGED_EVENT, load);
    return () => window.removeEventListener(PLAN_CHANGED_EVENT, load);
  }, []);

  if (!plan) return null;

  if (plan === "FREE") {
    return (
      <Button asChild variant="chalk" size="sm">
        <Link href="/#pricing">Upgrade</Link>
      </Button>
    );
  }

  return (
    <span className="rounded-sm border border-chalk/30 px-1.5 py-0.5 text-xs font-semibold text-chalk-muted">
      <span className="sr-only">Current plan: </span>
      {plan === "TEAM" ? "Team" : "Pro"}
    </span>
  );
}

export function Topbar() {
  const pathname = usePathname();
  const isEditorRoute = pathname.startsWith("/editor");
  if (isEditorRoute) return null;
  return (
    // Above the mobile menu's backdrop (z-40), as the site nav is, so the
    // menu panel inside the header can be tapped.
    <header className="bg-cloth sticky top-0 z-50 border-b border-cloth-line">
      <nav
        aria-label="Main"
        className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:h-16 sm:px-6"
      >
        <div className="flex items-center gap-8">
          <Logo link="/dashboard" className="text-chalk" />
          <ul className="hidden items-center gap-6 md:flex">
            {NAV.map((item) => {
              const current = isCurrent(pathname, item.paths);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={current ? "page" : undefined}
                    className={cn(
                      "text-[0.95rem] font-medium underline-offset-[6px] hover:text-chalk hover:underline",
                      current ? "text-chalk underline" : "text-chalk-muted",
                    )}
                  >
                    {item.name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <PlanBadge />
          <ThemeToggle className="text-chalk hover:bg-chalk/10 hover:text-chalk dark:hover:bg-chalk/10" />
          <UserButton
            appearance={{
              elements: {
                userButtonTrigger: {
                  borderRadius: "9999px",
                  "&:focus": { boxShadow: "none" },
                  "&:focus-visible": {
                    outline: "2px solid var(--chalk-blue)",
                    outlineOffset: "2px",
                  },
                },
                avatarBox: {
                  width: 32,
                  height: 32,
                  boxShadow:
                    "0 0 0 1px color-mix(in oklch, var(--chalk) 40%, transparent)",
                },
              },
            }}
          >
            <UserButton.MenuItems>
              <UserButton.Link
                label="Billing"
                labelIcon={<CreditCard size={16} />}
                href="/billing"
              />
            </UserButton.MenuItems>
          </UserButton>
          <MobileMenu>
            <MobileMenuTrigger className="text-chalk hover:bg-chalk/10 hover:text-chalk" />
            <MobileMenuContent>
              <div className="space-y-1">
                {NAV.map((item) => {
                  const current = isCurrent(pathname, item.paths);
                  return (
                    <MobileMenuItem key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={current ? "page" : undefined}
                        className={cn(
                          "block rounded-md px-3 py-2 hover:bg-accent",
                          current && "bg-accent font-semibold",
                        )}
                      >
                        {item.name}
                      </Link>
                    </MobileMenuItem>
                  );
                })}
              </div>
            </MobileMenuContent>
          </MobileMenu>
        </div>
      </nav>
    </header>
  );
}
