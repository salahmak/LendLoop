import type { AuthConfig } from "convex/server";

// Clerk's native Convex integration issues tokens for applicationID "convex".
// CLERK_JWT_ISSUER_DOMAIN is set in the Convex deployment env by convex-init.
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
