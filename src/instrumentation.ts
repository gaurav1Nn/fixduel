export async function register(){if(process.env.NEXT_RUNTIME==='nodejs'&&process.env.NEXT_PHASE!=='phase-production-build'){
 const state=globalThis as unknown as {proofRecovered?:boolean};if(state.proofRecovered)return;state.proofRecovered=true;
 const {recoverCoordinator}=await import('./core/recovery');await recoverCoordinator();
}}
