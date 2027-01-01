import { existsSync } from 'node:fs';
import { command } from '../core/process';

/** A bounded hold lets an active Sprite job finish after its browser disconnects. */
export async function holdCoordinatorAwake(): Promise<() => Promise<void>> {
  if (!existsSync('/.sprite/api.sock')) return async () => {};
  const held = await command('sprite-env', ['keep-awake', '--for', '20m'], { timeout: 15_000 });
  if (held.code !== 0) throw new Error('The coordinator could not stay awake for this run.');
  return async () => {
    const released = await command('sprite-env', ['keep-awake', '--release'], { timeout: 15_000 });
    if (released.code !== 0) throw new Error('The coordinator keep-awake hold could not be released. It expires automatically.');
  };
}
