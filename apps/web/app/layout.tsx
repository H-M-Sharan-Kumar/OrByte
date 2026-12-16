import type { Metadata } from 'next';
import { Hedvig_Letters_Serif, Rethink_Sans } from 'next/font/google';
import './globals.css';

// Self-hosted at build time by next/font: no requests to Google at runtime.
const rethink = Rethink_Sans({ subsets: ['latin'], variable: '--font-rethink', display: 'swap' });
const hedvig = Hedvig_Letters_Serif({ subsets: ['latin'], variable: '--font-hedvig', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'OrByte', template: '%s · OrByte' },
  description: 'Attendance, marks and academic progress for faculty.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${rethink.variable} ${hedvig.variable}`}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
