import type { Metadata } from 'next';
import { IBM_Plex_Sans, IBM_Plex_Mono } from 'next/font/google';
import { ClientErrorTracker } from '@/components/ClientErrorTracker';
import { DocumentTitle } from '@/components/DocumentTitle';
import { SiteTickerBanner } from '@/components/SiteTickerBanner';
import { DeferredSupportChatbot } from '@/components/DeferredSupportChatbot';
import { ThemeProvider } from '@/components/ThemeProvider';
import './globals.css';

const plexSans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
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
    <html lang="en" suppressHydrationWarning className={`${plexSans.variable} ${plexMono.variable}`}>
      <body className="min-h-screen bg-[#fafafa] font-[family-name:var(--font-sans)] text-[#171717] antialiased selection:bg-[#111111] selection:text-white">
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('zoiko-theme');if(t==='dark'){document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark';}}catch(e){}})();`,
          }}
        />
        <ThemeProvider>
          <ClientErrorTracker />
          <DocumentTitle />
          <SiteTickerBanner />
          {children}
          <DeferredSupportChatbot />
        </ThemeProvider>
      </body>
    </html>
  );
}
