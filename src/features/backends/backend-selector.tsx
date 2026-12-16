import { useQuery } from '@tanstack/react-query'
import { backendOptionPageSize, controlQueries } from '../../api/control'
import { PickerPager, PickerPagingText, serverOrder } from '../find/picker-paging'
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

/** Range, order (not declared by the contract) and pager of a backend picker. */
export function BackendSelectorPagination({ selector, pending, disabled = false }: { selector: ReturnType<typeof useBackendSelectorPage>; pending: boolean; /** The picker it belongs to is disabled: no range or "more" hint. */ disabled?: boolean }) {
  const { query } = selector
  return <>
    <PickerPagingText plural="Backends" order={serverOrder} page={selector.page} pageSize={backendOptionPageSize} shown={query.data?.items.length ?? 0} hasNext={Boolean(query.data?.next_after_id)} loading={query.isFetching || !query.data || query.isError} disabled={disabled} />
    <PickerPager noun="backend" page={selector.page} previous={selector.previous} next={selector.next} canPrevious={selector.canPrevious} canNext={selector.canNext} pending={pending} />
  </>
}
