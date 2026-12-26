import type { Metadata } from 'next';
import './globals.css';
export const metadata:Metadata={title:'Proof — repairs you can verify',description:'A personal AI release engineer. Reproduce the bug, compare independent repairs, and review the evidence before publishing.'};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>;}
