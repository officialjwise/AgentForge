import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { ThemeScript } from "@/components/shell/ThemeScript";
import { messages } from "@/messages/en";
import "./globals.css";

// Fonts are self-hosted from the pinned @fontsource packages (SIL OFL 1.1). No request leaves this origin.
const inter = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2",
  variable: "--font-inter",
  weight: "100 900",
  display: "swap",
  adjustFontFallback: "Arial",
});

const jetbrains = localFont({
  src: "../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  variable: "--font-jetbrains",
  weight: "100 800",
  display: "swap",
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: {
    default: `${messages.product.name} ${messages.product.surface}`,
    template: `%s · ${messages.product.surface}`,
  },
  description: "AgentForge Platform Administration Console. Staff only.",
  robots: { index: false, follow: false, nocache: true },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#121418" },
    { media: "(prefers-color-scheme: light)", color: "#f8f7f4" },
  ],
  colorScheme: "dark light",
};

/**
 * Reading the request headers makes every route dynamically rendered, which a per-request CSP nonce
 * requires (src/proxy.ts). Without a nonce from the proxy the theme script carries none, and the
 * policy blocks it: the console fails closed rather than allowing inline scripts.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html
      lang="en"
      data-theme="dark"
      data-surface="workspace"
      data-density="comfortable"
      data-sidebar="expanded"
      data-app="staff-console"
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrains.variable}`}
    >
      <head>
        <ThemeScript nonce={nonce} />
      </head>
      <body>{children}</body>
    </html>
  );
}
