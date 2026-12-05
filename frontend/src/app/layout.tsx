import type { Metadata } from 'next';
import { IBM_Plex_Sans, IBM_Plex_Mono } from 'next/font/google';
import { DocumentTitle } from '@/components/DocumentTitle';
import './globals.css';

const plexSans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Zoiko Domains',
  description: 'Manage domain registrations, DNS zones, and renewals on Zoiko Domains.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable}`}>
      <body className="min-h-screen bg-[#fafafa] font-[family-name:var(--font-sans)] text-[#171717] antialiased selection:bg-[#111111] selection:text-white">
        <DocumentTitle />
        {children}
      </body>
    </html>
  );
}
