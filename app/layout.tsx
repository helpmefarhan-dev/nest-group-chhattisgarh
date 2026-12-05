import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Nest Group — Chhattisgarh Property Platform',
  description: 'Residential, commercial and industrial property across Chhattisgarh. One stop for buying, selling, leasing and renting.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
