import Image from 'next/image';
import { LoaderCircle } from 'lucide-react';
import type { Run } from '@/core/types';
import type { RepositoryReview } from '@/repository/review';
import { progressFor, resultFor, type Pose, type Scene } from './progress';
import mechanics from './mechanics.webp';
import results from './results.webp';
import scanner from './scanner.webp';
import styles from './duel-scene.module.css';

function Mechanic({ id, pose }: { id: 'a' | 'b'; pose: Pose }) {
  const finished = pose === 'present' || pose === 'broken';
  return (
    <div className={styles.mechanic} data-id={id} data-pose={pose}>
      <div className={styles.cell}>
        <Image src={finished ? results : mechanics} alt="" unoptimized draggable={false} />
      </div>
    </div>
  );
}

export function DuelArt({ a, b, scan }: Scene) {
  return (
    <div className={styles.scene} aria-hidden="true" data-scan={scan}>
      <Mechanic id="a" pose={a} />
      {scan && (
        <div className={styles.machine}>
          <Image className={styles.base} src={scanner} alt="" unoptimized draggable={false} />
          <div className={styles.carriage}>
            <Image className={styles.head} src={scanner} alt="" unoptimized draggable={false} />
          </div>
        </div>
      )}
      <Mechanic id="b" pose={b} />
    </div>
  );
}

export function DuelProgress({ run }: { run: Run }) {
  const progress = progressFor(run);
  if (!progress) return null;
  return (
    <div className={styles.progress} role="status" aria-label="Duel progress" aria-atomic="true">
      <div>
        <h2><LoaderCircle className="spin" aria-hidden />{progress.heading}</h2>
        <p>{progress.detail}</p>
        {progress.note && <p className={styles.note}>{progress.note}</p>}
      </div>
      <DuelArt {...progress.art} />
    </div>
  );
}

export function DuelResult({ run, review }: { run: Run; review?: RepositoryReview }) {
  const result = resultFor(run, review);
  return result && <div className={styles.result}><DuelArt {...result} /></div>;
}
