export function Logo({ variant = 'wordmark', size = 24, label = 'Shroud' }: {
  variant?: 'mark' | 'wordmark'
  size?: number
  label?: string | null
}) {
  return (
    <span className="shroud-logo" role={label ? 'img' : undefined} aria-label={label ?? undefined} aria-hidden={label ? undefined : true}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path fill="currentColor" d="M5 19 8 8a5 5 0 0 1 9.6.1L21 19h-3l-3.1-10a2.1 2.1 0 0 0-4 .1L8 19H5ZM1 13h4.1l-.7 2.5H1V13Zm18.8 0H23v2.5h-2.4l-.8-2.5Z" />
      </svg>
      {variant === 'wordmark' && <span>Shroud</span>}
    </span>
  )
}
