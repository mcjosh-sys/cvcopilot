import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { oldLetterLinkTarget } from '@/features/cover-letter/letter-links';

// '/r/(.*)' is the shared resume page and its PDF. Not '/r(.*)': that would
// also open '/resumes'.
const isPublicRoute = createRouteMatcher(['/sign-in(.*)', '/sign-up(.*)', '/', '/api/paystack/webhook', '/r/(.*)'])

export default clerkMiddleware(async (auth, req) => {
    if (!isPublicRoute(req)) {
        await auth.protect()
    }

    // Cover letters used to open in the editor; they have their own page now.
    // Here rather than in the page, which streams after the loading screen
    // and would load the whole editor first.
    if (req.nextUrl.pathname === '/editor') {
        const target = oldLetterLinkTarget(Object.fromEntries(req.nextUrl.searchParams));
        if (target) return NextResponse.redirect(new URL(target, req.url));
    }

    return NextResponse.next();
});

export const config = {
    matcher: [
        '/((?!_next|sign-in|sign-up|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
        '/(api|trpc)(.*)',
    ],
};