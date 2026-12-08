import './globals.css';
import type { Metadata } from 'next';
import { AuthProvider } from '@/lib/auth-context';
import { ServiceWorkerRegistrar } from '@/components/service-worker-registrar';
import PermissionSetup from '@/components/permission-setup';

export const metadata: Metadata = {
  title: 'অপূর্নতা',
  applicationName: 'Opurnota',
  description: 'রিয়েল-টাইম ভয়েস কল মার্কেটপ্লেস',
  manifest: '/manifest.json',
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
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        className="bg-background text-foreground antialiased"
        style={{ fontFamily: "'Noto Sans Bengali', sans-serif" }}
      >
        <AuthProvider><PermissionSetup />{children}</AuthProvider>
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
