export function Logo({ variant = 'wordmark', size = 24, label = 'Shroud' }: {
  variant?: 'mark' | 'wordmark'
  size?: number
  label?: string | null
}) {
  return (
    <span className="shroud-logo" role={label ? 'img' : undefined} aria-label={label ?? undefined} aria-hidden={label ? undefined : true}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        {/* Keep the two layers in sync with public/favicon.svg. */}
        <path fill="currentColor" opacity=".61" d="M0 10.75H24v2.5H0Z" />
        <path fill="currentColor" d="M8 3H20L16 20 5 21Z" />
      </svg>
      {variant === 'wordmark' && <span>Shroud</span>}
    </span>
  )
}
