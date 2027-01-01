import { resolve } from 'node:path';
process.env.PROOF_DATA_DIR=resolve(process.env.PROOF_DATA_DIR||'.proof');
if(process.env.PROOF_REPOSITORY_PROFILES)process.env.PROOF_REPOSITORY_PROFILES=resolve(process.env.PROOF_REPOSITORY_PROFILES);
if(process.env.PROOF_PR_REVIEW_MANIFEST)process.env.PROOF_PR_REVIEW_MANIFEST=resolve(process.env.PROOF_PR_REVIEW_MANIFEST);
process.env.PORT||='3100';
process.env.HOSTNAME||='127.0.0.1';
process.env.PROOF_ORIGIN||=`http://${process.env.HOSTNAME}:${process.env.PORT}`;
await import('../.next/standalone/server.js');
