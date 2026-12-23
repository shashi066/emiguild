export default function AscensionSeal({ index, face = false }: { index: number; face?: boolean }) {
  return <svg viewBox="0 0 100 150" aria-hidden="true">
    <path d="M10 19L19 10H81L90 19V131L81 140H19L10 131Z M5 12L12 5H88L95 12V138L88 145H12L5 138Z" opacity=".55"/>
    <path d="M50 11L56 19L50 27L44 19Z M50 139L56 131L50 123L44 131Z" fill="currentColor"/>
    <g transform="translate(50 75)">
      <path d="M-25 -26Q0 -49 25 -26 M-25 26Q0 49 25 26" opacity=".65"/>
      <path d="M0 -45V-35 M0 45V35 M-12 -40L-10 -34 M12 -40L10 -34 M-12 40L-10 34 M12 40L10 34"/>
      <circle r="31" strokeDasharray="1 3" strokeWidth="2"/>
      <circle r="27"/>
      {face ? <path d="M0 -28l3 4-3 4-3-4Z M0 28l3-4-3-4-3 4Z" fill="currentColor"/> : index === 1 ? <path d="M0 -39L6 -9L17 -17L9 -6L36 0L9 6L17 17L6 9L0 39L-6 9L-17 17L-9 6L-36 0L-9 -6L-17 -17L-6 -9Z" fill="currentColor"/> :
        <g transform={index === 0 ? 'scale(-1 1)' : undefined}><path d="M-4 -23A24 24 0 1 1 -4 23Q26 0 -4 -23" fill="currentColor"/><path d="M-10 -13L-7 -3L2 0L-7 3L-10 13L-13 3L-22 0L-13 -3Z" fill="currentColor"/></g>}
    </g>
  </svg>;
}
