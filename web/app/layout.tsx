import type { Metadata, Viewport } from 'next';
import './styles.css';
import './agent-tools.css';

export const metadata: Metadata = {
  title: 'Genisi — محادثة ذكية',
  description: 'مساحة Genisi للمحادثة والبحث والبرمجة.',
  applicationName: 'Genisi',
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#090b10',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ar" dir="rtl"><body>{children}</body></html>;
}
