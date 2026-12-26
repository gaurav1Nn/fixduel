import type { Metadata } from 'next';
import './globals.css';
export const metadata:Metadata={title:'Fixduel — may the best fix win',description:'Fixduel reproduces bugs, compares two AI-generated repairs against the same checks, and lets you approve what goes to GitHub.'};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>;}
