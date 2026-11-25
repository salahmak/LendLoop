import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

/**
 * Only the landing page and photo links are public; every other page needs a
 * signed-in member. Convex decides which photos a visitor may see (ADR 0007).
 */
const isPublic = createRouteMatcher(["/", "/photos/(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (!isPublic(req)) await auth.protect();
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
