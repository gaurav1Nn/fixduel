import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';

const sans = localFont({ src: '../fonts/schibsted-grotesk.woff2', weight: '400 800', variable: '--font-sans', display: 'swap' });

export const metadata: Metadata = {
  title: 'Fixduel — may the best fix win',
  description: 'Fixduel reproduces bugs, compares two AI-generated repairs against the same checks, and lets you approve what goes to GitHub.',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={sans.variable}><body>{children}</body></html>;
}
