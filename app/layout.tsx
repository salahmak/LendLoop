import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { Suspense } from "react";
import "./globals.css";
import { ConvexClientProvider } from "./ConvexClientProvider";
import { IconSprite } from "@/components/Icon";
import { ToastProvider } from "@/components/Toast";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "LendLoop",
  description: "Borrow what you need. Lend what you don't.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <IconSprite />
        <ClerkProvider>
          <ConvexClientProvider>
            <ToastProvider>
              {/* Client pages read URL params, which suspend under cacheComponents. */}
              <Suspense fallback={null}>{children}</Suspense>
            </ToastProvider>
          </ConvexClientProvider>
        </ClerkProvider>
      </body>
    </html>
  );
}
