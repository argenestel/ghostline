import { lazy, Suspense, type ComponentType } from 'react'

/**
 * Hero concepts for side-by-side comparison: `/?concept=1..5`. Concept 1 is the rendered video in Hero.tsx;
 * 2–5 are lazy chunks so the default landing never loads them (three.js stays out of the main bundle).
 */
type SceneProps = { mobile: boolean; still: boolean }
export const CONCEPTS: { id: number; name: string }[] = [
  { id: 1, name: 'Rendered video' },
  { id: 2, name: 'Real-time 3D' },
  { id: 3, name: 'Generative 2D' },
  { id: 4, name: 'Animated art' },
  { id: 5, name: '3D film' },
]
const scenes: Record<number, React.LazyExoticComponent<ComponentType<SceneProps>>> = {
  2: lazy(() => import('./c2/Scene')),
  3: lazy(() => import('./c3/Scene')),
  4: lazy(() => import('./c4/Scene')),
  5: lazy(() => import('./c5/Scene')),
}

export function conceptFromUrl(): number | null {
  const n = Number(new URLSearchParams(window.location.search).get('concept'))
  return CONCEPTS.some((c) => c.id === n) ? n : null
}

export function ConceptScene({ id, ...props }: SceneProps & { id: number }) {
  const Scene = scenes[id]
  if (!Scene) return null
  return (
    <div className="sl-scene" aria-hidden="true">
      <Suspense fallback={null}><Scene {...props} /></Suspense>
    </div>
  )
}

export function ConceptSwitcher({ active }: { active: number }) {
  return (
    <nav className="sl-concepts" aria-label="Hero concepts">
      <span>Concept</span>
      {CONCEPTS.map((c) => (
        <a key={c.id} href={`/?concept=${c.id}`} aria-current={c.id === active ? 'page' : undefined} title={c.name}>
          {c.id}<span className="sl-concepts-name">{c.name}</span>
        </a>
      ))}
    </nav>
  )
}
