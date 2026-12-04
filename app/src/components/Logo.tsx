export function Logo({ variant = 'wordmark', size = 24, label = 'Shroud' }: {
  variant?: 'mark' | 'wordmark'
  size?: number
  label?: string | null
}) {
  return (
    <span className="shroud-logo" role={label ? 'img' : undefined} aria-label={label ?? undefined} aria-hidden={label ? undefined : true}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path fill="currentColor" d="M4 20 7.7 7.3C8.3 5.2 10 4 12 4s3.7 1.2 4.3 3.3L20 20h-3l-3.3-11.4C13.4 7.6 12.8 7 12 7s-1.4.6-1.7 1.6L7 20H4ZM1 12h2.9l-.7 2.5H1V12Zm22 0h-2.9l.7 2.5H23V12Z" />
      </svg>
      {variant === 'wordmark' && <span>Shroud</span>}
    </span>
  )
}
