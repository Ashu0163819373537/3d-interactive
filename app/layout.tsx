import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DREAMFRAME — Interactive 3D Studio",
  description:
    "Explore, customize, and play with interactive 3D models in the Dreamframe studio.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
