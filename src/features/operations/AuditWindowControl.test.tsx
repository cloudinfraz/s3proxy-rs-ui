// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuditWindow } from './audit-window'
import AuditWindowControl from './AuditWindowControl'

const now = () => new Date('2026-09-07T10:30:45.678Z')

function setup(props: Partial<{ window: AuditWindow; pageSize: number }> = {}) {
  const onApply = vi.fn()
  const onPageSizeChange = vi.fn()
  const view = render(<AuditWindowControl window={props.window ?? {}} pageSize={props.pageSize ?? 50} now={now} onApply={onApply} onPageSizeChange={onPageSizeChange} />)
  const update = (next: Partial<{ window: AuditWindow; pageSize: number }>) => view.rerender(<AuditWindowControl window={next.window ?? props.window ?? {}} pageSize={next.pageSize ?? props.pageSize ?? 50} now={now} onApply={onApply} onPageSizeChange={onPageSizeChange} />)
  return { onApply, onPageSizeChange, update }
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement
const optionNames = (label: string) => Array.from(select(label).options).map(option => option.textContent)

const choose = (label: string, value: string) => fireEvent.change(select(label), { target: { value } })
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })
const apply = () => fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

afterEach(cleanup)

describe('AuditWindowControl', () => {
  it('offers the five presets and the three page sizes, labelled', () => {
    setup()
    expect(optionNames('Time window')).toEqual(['All time', 'Last hour', 'Last 24 hours', 'Last 7 days', 'Custom range'])
    expect(optionNames('Page size')).toEqual(['25', '50', '100'])
    expect(select('Time window').value).toBe('all')
    expect(select('Page size').value).toBe('50')
    expect(screen.getByRole('button', { name: 'Apply' })).toBeTruthy()
  })

  it('applies All time and a preset as an absolute window resolved once from now', () => {
    const { onApply } = setup()
    choose('Time window', 'last-24-hours')
    expect(onApply).not.toHaveBeenCalled()
    apply()
    expect(onApply).toHaveBeenCalledTimes(1)
    expect(onApply).toHaveBeenCalledWith({ from: '2026-09-06T10:30:45Z' })
    choose('Time window', 'all')
    apply()
    expect(onApply).toHaveBeenLastCalledWith({})
  })

  it('shows the From and Before UTC inputs only for a custom range', () => {
    setup()
    expect(screen.queryByLabelText('From (UTC, inclusive)')).toBeNull()
    choose('Time window', 'custom')
    expect(field('From (UTC, inclusive)').type).toBe('text')
    expect(field('Before (UTC, exclusive)').type).toBe('text')
    expect(screen.getAllByText(/YYYY-MM-DD HH:MM/).length).toBeGreaterThan(0)
  })

  it('is operable by keyboard: native controls in a logical tab order, submitted as one form (Enter or Apply)', () => {
    const { onApply } = setup()
    choose('Time window', 'custom')
    type('From (UTC, inclusive)', '2026-09-07 10:00')
    type('Before (UTC, exclusive)', '2026-09-08 10:00')
    const form = field('From (UTC, inclusive)').closest('form') as HTMLFormElement
    const order = Array.from(form.querySelectorAll('select, input, button')).map(element => element.id ? (document.querySelector(`label[for="${element.id}"]`)?.textContent ?? element.textContent) : element.textContent)
    expect(order.map(name => name?.replace(/\s+/g, ' ').trim())).toEqual(['Time window', 'From (UTC, inclusive)', 'Before (UTC, exclusive)', 'Apply'])
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).type).toBe('submit')
    expect(form.contains(select('Page size'))).toBe(false)
    // Enter in a text field submits its form natively; jsdom has no implicit submission, so submit the form itself.
    fireEvent.submit(form)
    expect(onApply).toHaveBeenCalledTimes(1)
    expect(onApply).toHaveBeenCalledWith({ from: '2026-09-07T10:00:00Z', before: '2026-09-08T10:00:00Z' })
  })

  it('does not apply an unparsable value: marks the field invalid with a linked, announced message and keeps focus in the form', () => {
    const { onApply } = setup({ window: { from: '2026-09-01T00:00:00Z' } })
    type('From (UTC, inclusive)', 'yesterday')
    apply()
    expect(onApply).not.toHaveBeenCalled()
    const from = field('From (UTC, inclusive)')
    expect(from.getAttribute('aria-invalid')).toBe('true')
    expect(field('Before (UTC, exclusive)').getAttribute('aria-invalid')).toBeNull()
    const message = document.getElementById(from.getAttribute('aria-describedby')?.split(' ').find(id => document.getElementById(id)?.textContent?.includes('From')) ?? '')
    expect(message?.textContent).toBe('From must be a UTC date and time as YYYY-MM-DD HH:MM.')
    expect(message?.closest('[role="alert"]')).toBeTruthy()
    expect(document.activeElement).toBe(from)
  })

  it('rejects from at or after before, marks both fields and links one announced message', () => {
    const { onApply } = setup({ window: { from: '2026-09-01T00:00:00Z', before: '2026-09-02T00:00:00Z' } })
    type('From (UTC, inclusive)', '2026-09-02 00:00')
    fireEvent.submit(field('From (UTC, inclusive)').closest('form') as HTMLFormElement)
    expect(onApply).not.toHaveBeenCalled()
    for (const label of ['From (UTC, inclusive)', 'Before (UTC, exclusive)']) {
      expect(field(label).getAttribute('aria-invalid')).toBe('true')
      const ids = (field(label).getAttribute('aria-describedby') ?? '').split(' ')
      expect(ids.map(id => document.getElementById(id)?.textContent).join(' ')).toContain('From must be earlier than Before.')
    }
    expect(screen.getByRole('alert').textContent).toContain('From must be earlier than Before.')
  })

  it('keeps every aria-describedby target in the document, with and without errors', () => {
    setup({ window: { from: '2026-09-01T00:00:00Z' } })
    const targets = () => ['From (UTC, inclusive)', 'Before (UTC, exclusive)'].flatMap(label => (field(label).getAttribute('aria-describedby') ?? '').split(' '))
    expect(targets().length).toBeGreaterThan(0)
    expect(targets().every(id => document.getElementById(id))).toBe(true)
    type('From (UTC, inclusive)', 'x')
    apply()
    expect(targets().every(id => document.getElementById(id))).toBe(true)
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('clears the errors after a valid apply and applies it', () => {
    const { onApply } = setup({ window: { from: '2026-09-01T00:00:00Z' } })
    type('From (UTC, inclusive)', 'x')
    apply()
    expect(field('From (UTC, inclusive)').getAttribute('aria-invalid')).toBe('true')
    type('From (UTC, inclusive)', '2026-09-03 08:15')
    apply()
    expect(onApply).toHaveBeenCalledWith({ from: '2026-09-03T08:15:00Z' })
    expect(field('From (UTC, inclusive)').getAttribute('aria-invalid')).toBeNull()
    expect(screen.getByRole('alert').textContent).toBe('')
  })

  it('keeps the previous (applied) window displayed after an invalid apply', () => {
    const { onApply } = setup({ window: { from: '2026-09-01T00:00:00Z' } })
    expect(screen.getByText('Showing events from 2026-09-01 00:00 UTC (inclusive).')).toBeTruthy()
    type('From (UTC, inclusive)', 'x')
    apply()
    expect(onApply).not.toHaveBeenCalled()
    expect(screen.getByText('Showing events from 2026-09-01 00:00 UTC (inclusive).')).toBeTruthy()
  })

  it('describes the active window in words, and shows it in the custom fields', () => {
    setup({ window: { from: '2026-09-07T10:00:00Z', before: '2026-09-08T10:00:30.5Z' } })
    expect(screen.getByText('Showing events from 2026-09-07 10:00 UTC (inclusive) until 2026-09-08 10:00:30.5 UTC (exclusive).')).toBeTruthy()
    expect(select('Time window').value).toBe('custom')
    expect(field('From (UTC, inclusive)').value).toBe('2026-09-07 10:00')
    expect(field('Before (UTC, exclusive)').value).toBe('2026-09-08 10:00:30.5')
  })

  it('follows an external window change (Back/Forward, Clear): resets the draft and errors', () => {
    const { update } = setup({ window: { from: '2026-09-01T00:00:00Z' } })
    type('From (UTC, inclusive)', 'x')
    apply()
    update({ window: {} })
    expect(select('Time window').value).toBe('all')
    expect(screen.getByText('Showing all events.')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('')
    update({ window: { before: '2026-09-09T00:00:00Z' } })
    expect(field('Before (UTC, exclusive)').value).toBe('2026-09-09 00:00')
    expect(field('From (UTC, inclusive)').value).toBe('')
  })

  it('reports a page size change immediately and shows the current size', () => {
    const { onPageSizeChange, update } = setup({ pageSize: 25 })
    expect(select('Page size').value).toBe('25')
    choose('Page size', '100')
    expect(onPageSizeChange).toHaveBeenCalledWith(100)
    update({ pageSize: 100 })
    expect(select('Page size').value).toBe('100')
  })

  it('can be disabled while a request is pending without losing the labels', () => {
    render(<AuditWindowControl window={{}} pageSize={50} now={now} disabled onApply={vi.fn()} onPageSizeChange={vi.fn()} />)
    expect(select('Time window').disabled).toBe(true)
    expect(select('Page size').disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
