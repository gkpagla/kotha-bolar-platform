import './globals.css';
import type { Metadata } from 'next';
import { AuthProvider } from '@/lib/auth-context';
import { ServiceWorkerRegistrar } from '@/components/service-worker-registrar';

export const metadata: Metadata = {
  title: 'অপূর্নতা অ্যাডমিন',
  applicationName: 'Opurnota Admin',
  description: 'রিয়েল-টাইম ভয়েস কল মার্কেটপ্লেস',
  manifest: '/manifest.json',
  icons: {
    icon: { url: '/opurnota-app-192.png', sizes: '192x192', type: 'image/png' },
    apple: '/opurnota-app-192.png',
  },
  viewport: {
    width: 'device-width',
    initialScale: 1,
    maximumScale: 1,
    userScalable: false,
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'অপূর্নতা অ্যাডমিন',
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="bn">
      <head>
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        className="bg-background text-foreground antialiased"
        style={{ fontFamily: "'Noto Sans Bengali', sans-serif" }}
      >
        <AuthProvider>{children}</AuthProvider>
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
