import AscensionSeal from './rewards/AscensionSeal';
import styles from './armory-loader.module.css';

export const ARMORY_LOADING_DURATION_MS = 5000;

export default function ArmoryLoader({ complete = false }: { complete?: boolean }) {
  return <div className={styles.loader} data-complete={complete}>
    <div className={styles.hand} aria-hidden="true">
      {[0, 1, 2].map(index => (
        <div key={index} className={styles.card}>
          <AscensionSeal index={index} />
        </div>
      ))}
    </div>
    <p className={styles.caption} role="status">Preparing your cards…</p>
  </div>;
}
