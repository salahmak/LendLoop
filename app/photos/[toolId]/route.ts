import { auth } from "@clerk/nextjs/server";
import { fetchAction } from "convex/nextjs";
import type { NextRequest } from "next/server";
import { api } from "@/convex/_generated/api";

/**
 * A tool photo, `?p=<photo>&size=full|thumb` (ADR 0007). Convex decides
 * whether this visitor may see it (the cover is public unless the owner opted
 * out, everything else is for members) and returns a short-lived bucket link,
 * which we redirect to. Image URLs in the app stay stable while the links
 * behind them expire.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/photos/[toolId]">) {
  const { toolId } = await ctx.params;
  const photo = req.nextUrl.searchParams.get("p") ?? "";
  const size = req.nextUrl.searchParams.get("size") === "thumb" ? "thumb" : "full";
  const session = await auth();
  // Same token choice as ConvexProviderWithClerk: Clerk's native Convex
  // integration issues it directly, older setups use a "convex" JWT template.
  const token =
    session.sessionClaims?.aud === "convex"
      ? await session.getToken()
      : await session.getToken({ template: "convex" }).catch(() => null);

  let url: string | null = null;
  try {
    url = await fetchAction(
      api.photos.signedPhotoUrl,
      { toolId, photo, size },
      {
        token: token ?? undefined,
        url: process.env.CONVEX_INTERNAL_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL,
      },
    );
  } catch {
    // Unreachable Convex or bucket: the page falls back to the tool drawing.
  }
  if (!url) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(null, {
    status: 302,
    headers: { Location: url, "Cache-Control": "private, max-age=60" },
  });
}
