import { getStore } from './store';
import { recoverAndCleanup } from './orchestrator';

/** Compatibility entry point for the earlier coordinator, using durable cleanup. */
export async function recoverCoordinator(){
  await recoverAndCleanup(getStore());
}
