import { useEffect, useRef, useState, type Ref } from 'react'

/**
 * Polite progress status shown inside the confirmation (the rest of the page is inert while it is open, so a
 * page-level region would not be announced). It is always rendered, empty when idle, so a screen reader sees the text change.
 */
export function CleanupProgress({ text }: { text: string }) {
  return <p role="status" className="cleanup-progress">{text}</p>
}

/**
 * Bounded server total of a filtered cleanup view (policies, identities). The visible text may read "10000+"; the accessible
 * text then reads "more than 10000". The caller decides whether a total is shown at all (only after a successful, valid count).
 */
export function CleanupTotal({ total }: { total: { visible: string; accessible: string; rest: string } }) {
  return <p className="cleanup-total"><strong>{total.visible === total.accessible ? total.visible : <><span aria-hidden="true">{total.visible}</span><span className="visually-hidden">{total.accessible}</span></>}{total.rest}</strong></p>
}

/**
 * The always-present result region of a cleanup page: a polite status that is also the focus target after a run
 * (FR-039). It stays in the page in every state, so announcements and the focus target survive a failed refresh.
 */
export function CleanupResult({ result, guidance, failures, regionRef, className }: {
  result: string | null
  guidance: string | null
  failures: readonly string[]
  regionRef: Ref<HTMLDivElement>
  className?: string
}) {
  return <div ref={regionRef} aria-live="polite" role={result ? 'status' : undefined} tabIndex={-1} className={result ? className : undefined}>
    {result && <p>{result}</p>}
    {result && guidance && <p>{guidance}</p>}
    {result && failures.length > 0 && <ul>{failures.map(item => <li key={item}>{item}</li>)}</ul>}
  </div>
}

/** Moves focus to the result region after a run ends (and the confirmation has closed). A trigger that is still enabled may take focus afterwards. */
export function useResultFocus() {
  const regionRef = useRef<HTMLDivElement>(null)
  const [runs, setRuns] = useState(0)
  useEffect(() => { if (runs > 0) regionRef.current?.focus() }, [runs])
  return { regionRef, focusResult: () => setRuns(count => count + 1) }
}
