import './globals.css';
import type { Metadata } from 'next';
import { AuthProvider } from '@/lib/auth-context';
import { ServiceWorkerRegistrar } from '@/components/service-worker-registrar';
import PermissionSetup from '@/components/permission-setup';
import InstallStrip from '@/components/install-strip';

export const metadata: Metadata = {
  title: 'অপূর্নতা',
  applicationName: 'Opurnota',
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
    title: 'অপূর্নতা',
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
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        className="bg-background text-foreground antialiased"
        style={{ fontFamily: "'Hind Siliguri', 'Noto Sans Bengali', sans-serif" }}
      >
        <AuthProvider><InstallStrip /><PermissionSetup />{children}</AuthProvider>
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
