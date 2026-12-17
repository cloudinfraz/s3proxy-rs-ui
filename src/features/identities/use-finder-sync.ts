import { useRef, useState } from 'react'
import type { ExactFinderControl } from '../find/exact-finder'

/**
 * Keeps the exact finder and the typeahead of one identity picker in step (T016): a choice made anywhere but the finder
 * cancels an in-flight find and remounts the finder, so its old "found and selected" status is dropped with the choice it described.
 * The typeahead's own hint follows the picker's selected id and needs no counterpart here.
 */
export function useFinderSync() {
  const ref = useRef<ExactFinderControl>(null)
  const [epoch, setEpoch] = useState(0)
  return { ref, epoch, drop: () => { ref.current?.cancel(); setEpoch(value => value + 1) } }
}
