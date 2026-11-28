export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" role="progressbar" aria-label="Loading">
      <circle cx="8" cy="8" r="6" fill="none" stroke="#2846a8" strokeWidth="2" strokeDasharray="28 10" />
    </svg>
  )
}
