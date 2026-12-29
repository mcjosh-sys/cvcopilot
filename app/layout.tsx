import { env } from "@/env";
import { AppClerkProvider } from "@/providers/app-clerk-provider";
import { ThemeProvider } from "@/providers/theme-provider";
import type { Metadata } from "next";
import { Bodoni_Moda, Hanken_Grotesk, Kalam } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";

const uiFont = Hanken_Grotesk({
  variable: "--font-hanken",
  subsets: ["latin"],
});

const displayFont = Bodoni_Moda({
  variable: "--font-bodoni",
  subsets: ["latin"],
  axes: ["opsz"],
});

const chalkFont = Kalam({
  variable: "--font-kalam",
  subsets: ["latin"],
  weight: "700",
});

export const metadata: Metadata = {
  // Relative URLs below resolve against the app's own address, so previews
  // and a custom domain point at themselves.
  metadataBase: new URL(env.NEXT_PUBLIC_APP_URL),
  title: {
    template: "%s - CV Copilot",
    default: "CV Copilot",
  },
  description:
    "Build better resumes with an AI CV Copilot. Generate bullet points, improve experience descriptions, and tailor your CV for any job using intelligent suggestions.",

  openGraph: {
    title: "CV Copilot - AI Resume Builder",
    description:
      "Create job-winning resumes faster with AI. Improve bullet points and tailor your CV effortlessly.",
    url: "/",
    siteName: "CV Copilot",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "CV Copilot Preview",
      },
    ],
    locale: "en_US",
    type: "website",
  },

  twitter: {
    card: "summary_large_image",
    title: "CV Copilot - AI Resume Builder",
    description: "Your AI copilot for writing standout resumes and CVs.",
    images: ["/og-image.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <AppClerkProvider>
      <html lang="en" suppressHydrationWarning>
        <body
          className={`${uiFont.variable} ${displayFont.variable} ${chalkFont.variable} antialiased`}
        >
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
          >
            {children}
            {/* Below the top bar's row of buttons (the bar is 64px; the phone editor's
                grows to about 110px with its ATS and job rows, but its buttons are in
                the top 48px), so a toast never covers Download right after a download. */}
            <Toaster position="top-right" offset={{ top: 76 }} mobileOffset={{ top: 88 }} />
          </ThemeProvider>
        </body>
      </html>
    </AppClerkProvider>
  );
}
