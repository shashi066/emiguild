import styles from './psvr2-icon.module.css';

export default function Psvr2Icon({ size = 18 }: { size?: number }) {
  return <span aria-hidden="true" className={styles.headset} style={{ fontSize: size }} />;
}
