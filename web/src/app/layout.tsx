import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Runbook Case — Load Builder",
  description:
    "Fetch Walmart tenders, sanitize per SHV rules, push to SHV Logistics TMS",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
