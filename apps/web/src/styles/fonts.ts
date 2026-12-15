import { clsx } from 'clsx';
import { Inter, Lexend } from 'next/font/google';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

const lexend = Lexend({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-lexend',
});

/** The site's fonts, as CSS variables on `<html>`: its root layout and the 404 page. */
export const fontVariables = clsx(inter.variable, lexend.variable);
