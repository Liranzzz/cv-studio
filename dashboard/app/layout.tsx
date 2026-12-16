import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ReviewJobsProvider } from "@/components/ReviewJobs";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "CV Studio",
  description: "Local job scouting and CV generation dashboard",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="min-h-full font-sans">
        {/* Interview Review jobs live here so transcription/analysis survive navigating between jobs and tabs. */}
        <ReviewJobsProvider>{children}</ReviewJobsProvider>
      </body>
    </html>
  );
}
