import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { controlQueries } from '../../api/control'
import { useCursorHistory } from '../lifecycle/use-cursor-history'

export function useBackendSelectorPage(enabled = true) {
  const history = useCursorHistory()
  const query = useQuery({ ...controlQueries.backendOptionPage(history.cursor), enabled })
  return {
    query,
    page: history.page,
    previous: history.previous,
    next: () => { history.advance(query.data?.next_after_id) },
    canPrevious: history.canPrevious,
    canNext: history.canAdvance(query.data?.next_after_id),
  }
}

export function BackendSelectorPagination({ page, pending, canPrevious, canNext, previous, next }: {
  page: number
  pending: boolean
  canPrevious: boolean
  canNext: boolean
  previous: () => void
  next: () => void
}) {
  return <div className="role-pagination">
    <button type="button" className="icon-button" aria-label="Previous backend page" title="Previous backend page" disabled={!canPrevious || pending} onClick={previous}><ChevronLeft size={16} /></button>
    <span>Backend page {page}</span>
    <button type="button" className="icon-button" aria-label="Next backend page" title="Next backend page" disabled={!canNext || pending} onClick={next}><ChevronRight size={16} /></button>
  </div>
}