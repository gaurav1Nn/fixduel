import type {Metadata} from 'next';
import {JudgeDemo} from '@/components/demo/judge-demo';

export const metadata: Metadata = {
  title: 'The checkout repair · Fixduel',
  description: 'Explore a recorded Codex repair, compare eight pricing checks and inspect the verified patch.',
};

export default function DemoPage(){
  return <JudgeDemo/>;
}
