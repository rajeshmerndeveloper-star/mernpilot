// MERNPilot mark: a heading arrow inside a compass ring
export default function Logo({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="var(--accent)" />
      <path d="M16 6.5 24 24l-8-4.2L8 24z" fill="var(--on-accent)" />
    </svg>
  )
}
