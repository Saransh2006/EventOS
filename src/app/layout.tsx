import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "EventOS", template: "%s · EventOS" },
  description: "A clear path from campus proposal to measurable impact.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
