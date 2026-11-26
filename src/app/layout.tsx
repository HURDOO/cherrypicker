import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import ClientLayout from '@/components/layout/ClientLayout';
import { APP_INSTALL_NAME } from '@/utils/appInstall';

const nanumSquareNeo = localFont({
    src: [
        { path: './fonts/NanumSquareNeo-bRg.woff2', weight: '400', style: 'normal' },
        { path: './fonts/NanumSquareNeo-cBd.woff2', weight: '700', style: 'normal' },
        { path: './fonts/NanumSquareNeo-dEb.woff2', weight: '800', style: 'normal' },
        { path: './fonts/NanumSquareNeo-eHv.woff2', weight: '900', style: 'normal' },
    ],
    variable: '--font-nanum-square-neo',
    display: 'swap',
    // Hangul glyphs are large; preloading all four weights would delay first paint.
    preload: false,
});

export const metadata: Metadata = {
    title: 'Cherry Picker',
    description: 'Card Benefit Optimization',
    applicationName: APP_INSTALL_NAME,
    appleWebApp: {
        capable: true,
        title: APP_INSTALL_NAME,
        statusBarStyle: 'default',
    },
    icons: {
        icon: [
            { url: '/app-icon/icon.svg', type: 'image/svg+xml' },
            { url: '/app-icon/icon-192.png', type: 'image/png', sizes: '192x192' },
        ],
        apple: { url: '/app-icon/apple-touch-icon.png', sizes: '180x180' },
    },
};

export const viewport: Viewport = {
    themeColor: '#ffffff',
};

export default function RootLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <html lang="ko" className={nanumSquareNeo.variable} suppressHydrationWarning>
            <body>
                <ClientLayout>
                    {children}
                </ClientLayout>
            </body>
        </html>
    );
}
