"use client";

import { useState } from "react";
import type { Category } from "@/convex/lib/categories";
import { ToolArt } from "./Icon";

/** The tool's photo when it has one; its line drawing otherwise, or if the photo fails to load. */
export function ToolImage({ category, photoUrl }: { category: Category; photoUrl: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!photoUrl || failed === photoUrl) return <ToolArt category={category} />;
  return (
    // A plain <img>: /photos/[toolId] redirects to a short-lived bucket link,
    // which next/image's optimizer would fetch and cache server-side instead.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="photo"
      src={photoUrl}
      alt=""
      loading="lazy"
      onError={() => setFailed(photoUrl)}
    />
  );
}
