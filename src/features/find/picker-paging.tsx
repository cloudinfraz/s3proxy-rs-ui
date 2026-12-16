import { ChevronLeft, ChevronRight } from 'lucide-react'
import './find.css'

/** Order text of a picker whose operation does not declare an order in the pinned contract (listBackendOptions, listRolePolicyOptions). */
export const serverOrder = 'in server order (the contract does not state the order)'

export type PickerPagingTextInput = {
  /** Plural noun with a capital, for example "Policies". */
  plural: string
  /** 1-based page number from the cursor history. */
  page: number
  /** The requested page size; pages are full except the last. */
  pageSize: number
  /** Number of items on the shown page (from the response, not a count request). */
  shown: number
  /** True when the response carries a next cursor. */
  hasNext: boolean
  /** The declared order, for example "ordered by id (not by name)". */
  order: string
}

/** "Policies 101–200, ordered by id (not by name). More on the next page." (009 B2, FR-120). */
function pickerPagingText({ plural, page, pageSize, shown, hasNext, order }: PickerPagingTextInput) {
  const more = hasNext ? ' More on the next page.' : ''
  if (shown === 0) return `No ${plural.toLowerCase()} on this page.${more}`
  const first = (page - 1) * pageSize + 1
  return `${plural} ${first}–${first + shown - 1}, ${order}.${more}`
}

/** Range and order text of a picker that shows one page; nothing while loading or disabled (US2-4). */
export function PickerPagingText({ loading, disabled = false, ...input }: PickerPagingTextInput & { loading: boolean; disabled?: boolean }) {
  return <p className="picker-paging-text">{loading || disabled ? null : pickerPagingText(input)}</p>
}

/** The existing three-part option pager, with buttons named "Previous/Next {noun} options page". */
export function PickerPager({ noun, page, previous, next, canPrevious, canNext, pending }: { noun: string; page: number; previous: () => void; next: () => void; canPrevious: boolean; canNext: boolean; pending: boolean }) {
  const label = noun.charAt(0).toUpperCase() + noun.slice(1)
  return <div className="policy-pagination"><button type="button" className="icon-button" aria-label={`Previous ${noun} options page`} title="Previous page" disabled={!canPrevious || pending} onClick={previous}><ChevronLeft size={16} /></button><span>{label} option page {page}</span><button type="button" className="icon-button" aria-label={`Next ${noun} options page`} title="Next page" disabled={!canNext || pending} onClick={next}><ChevronRight size={16} /></button></div>
}
