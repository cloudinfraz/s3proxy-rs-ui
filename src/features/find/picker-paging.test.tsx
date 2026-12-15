// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PickerPager, PickerPagingText, type PickerPagingTextInput } from './picker-paging'

function pickerPagingText(input: PickerPagingTextInput) {
  const { container, unmount } = render(<PickerPagingText {...input} loading={false} />)
  const text = container.textContent
  unmount()
  return text
}

const order = 'ordered by id (not by name)'
afterEach(cleanup)

describe('pickerPagingText', () => {
  it('states the range, the order and that more exist on the first and a middle page', () => {
    expect(pickerPagingText({ plural: 'Policies', page: 1, pageSize: 100, shown: 100, hasNext: true, order })).toBe('Policies 1–100, ordered by id (not by name). More on the next page.')
    expect(pickerPagingText({ plural: 'Policies', page: 4, pageSize: 100, shown: 100, hasNext: true, order })).toBe('Policies 301–400, ordered by id (not by name). More on the next page.')
  })

  it('does not say "more" on the last page and uses the shown count for the range', () => {
    expect(pickerPagingText({ plural: 'Policies', page: 7, pageSize: 100, shown: 40, hasNext: false, order })).toBe('Policies 601–640, ordered by id (not by name).')
    expect(pickerPagingText({ plural: 'Policies', page: 1, pageSize: 100, shown: 1, hasNext: false, order })).toBe('Policies 1–1, ordered by id (not by name).')
  })

  it('says an empty page is empty without a range', () => {
    expect(pickerPagingText({ plural: 'Policies', page: 1, pageSize: 100, shown: 0, hasNext: false, order })).toBe('No policies on this page.')
  })
})

describe('PickerPagingText', () => {
  it('renders the text when the page is loaded', () => {
    render(<PickerPagingText plural="Policies" page={2} pageSize={100} shown={100} hasNext order={order} loading={false} />)
    expect(screen.getByText('Policies 101–200, ordered by id (not by name). More on the next page.')).toBeTruthy()
  })

  it('renders nothing from stale data while loading or disabled (US2-4)', () => {
    const { container, rerender } = render(<PickerPagingText plural="Policies" page={2} pageSize={100} shown={100} hasNext order={order} loading />)
    expect(container.textContent).toBe('')
    rerender(<PickerPagingText plural="Policies" page={2} pageSize={100} shown={100} hasNext order={order} loading={false} disabled />)
    expect(container.textContent).toBe('')
  })
})

describe('PickerPager', () => {
  it('names its buttons "Previous/Next {noun} options page" and keeps the page label', () => {
    const previous = vi.fn()
    const next = vi.fn()
    render(<PickerPager noun="policy" page={3} previous={previous} next={next} canPrevious canNext={false} pending={false} />)
    expect(screen.getByText('Policy option page 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Previous policy options page' }))
    expect(previous).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Next policy options page' })).toHaveProperty('disabled', true)
  })

  it('disables both buttons while the page is loading', () => {
    render(<PickerPager noun="policy" page={2} previous={vi.fn()} next={vi.fn()} canPrevious canNext pending />)
    expect(screen.getByRole('button', { name: 'Previous policy options page' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Next policy options page' })).toHaveProperty('disabled', true)
  })
})
