// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { CompleteListFilter } from './complete-list-filter'

type Row = { id: string; name: string; account: string }
const rows: Row[] = [
  { id: '1', name: 'archive-east', account: 'acctone' },
  { id: '2', name: 'logs', account: 'EastAccount' },
  { id: '3', name: 'west', account: 'acctthree' },
]

function view(list: readonly Row[] = rows) {
  return <CompleteListFilter rows={list} noun="backends" label="Filter backends" fields={row => [row.name, row.account]}>
    {visible => <ul aria-label="rows">{visible.map(row => <li key={row.id}>{row.name}</li>)}</ul>}
  </CompleteListFilter>
}
const names = () => screen.getAllByRole('listitem').map(item => item.textContent)
const type = (value: string) => fireEvent.change(screen.getByLabelText('Filter backends'), { target: { value } })
const status = () => screen.getByRole('status').textContent

afterEach(cleanup)

describe('CompleteListFilter', () => {
  it('shows every row and no count until the operator types', () => {
    render(view())
    expect(names()).toEqual(['archive-east', 'logs', 'west'])
    expect(status()).toBe('')
    expect(screen.queryByRole('button', { name: 'Clear filter' })).toBeNull()
  })

  it('matches name or account, as a case-insensitive contains, and reports "x of y"', () => {
    render(view())
    type('EAST')
    expect(names()).toEqual(['archive-east', 'logs'])
    expect(status()).toBe('2 of 3 backends shown')
    type('  chive ')
    expect(names()).toEqual(['archive-east'])
    expect(status()).toBe('1 of 3 backends shown')
  })

  it('says nothing matches, hides the list, and clearing restores every row', () => {
    render(view())
    type('nope')
    expect(screen.queryAllByRole('listitem')).toEqual([])
    expect(status()).toBe('No backends match "nope"')
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }))
    expect(names()).toEqual(['archive-east', 'logs', 'west'])
    expect(status()).toBe('')
    expect((screen.getByLabelText('Filter backends') as HTMLInputElement).value).toBe('')
    expect(document.activeElement).toBe(screen.getByLabelText('Filter backends'))
  })

  it('treats a blank value as no filter, and Escape clears', () => {
    render(view())
    type('   ')
    expect(names()).toHaveLength(3)
    expect(status()).toBe('')
    type('west')
    fireEvent.keyDown(screen.getByLabelText('Filter backends'), { key: 'Escape' })
    expect(names()).toHaveLength(3)
    expect((screen.getByLabelText('Filter backends') as HTMLInputElement).value).toBe('')
  })

  it('does not treat characters as a pattern', () => {
    render(view([{ id: '1', name: 'a.b', account: 'x' }, { id: '2', name: 'axb', account: 'x' }]))
    type('a.b')
    expect(names()).toEqual(['a.b'])
  })

  it('follows a refreshed list and offers no filter while there are no rows', () => {
    const { rerender } = render(view())
    type('west')
    rerender(view([...rows, { id: '4', name: 'far-west', account: 'q' }]))
    expect(names()).toEqual(['west', 'far-west'])
    expect(status()).toBe('2 of 4 backends shown')
    rerender(view([]))
    expect(screen.queryByLabelText('Filter backends')).toBeNull()
  })

  it('keeps one polite status region in the DOM and describes the input with it', () => {
    render(view())
    const region = screen.getByRole('status')
    expect(region.getAttribute('aria-live')).toBe('polite')
    expect(screen.getByLabelText('Filter backends').getAttribute('aria-describedby')).toContain(region.id)
    type('x')
    expect(screen.getByRole('status')).toBe(region)
  })
})
