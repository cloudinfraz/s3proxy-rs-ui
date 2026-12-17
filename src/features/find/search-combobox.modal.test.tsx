// @vitest-environment jsdom
// T014 round 1: Escape inside a real Modal closes the popup first, clears the field second, and only then closes the dialog.
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Modal } from '../../components/control'
import { SearchCombobox } from './search-combobox'

afterEach(cleanup)
function Host({ onClose }: { onClose: () => void }) {
  const [value, setValue] = useState('')
  return <Modal title="Dialog" description="d" onClose={onClose}>
    <SearchCombobox label="Search" value={value} options={value ? [{ id: 'a', label: 'alpha' }] : []} onChange={setValue} onCommit={() => {}} onSelect={() => {}} onClear={() => setValue('')} status="" />
  </Modal>
}
it('Escape: popup, then text, then the dialog', () => {
  const onClose = vi.fn()
  render(<Host onClose={onClose} />)
  const input = screen.getByRole('combobox') as HTMLInputElement
  input.focus()
  fireEvent.change(input, { target: { value: 'al' } })
  expect(screen.getByRole('listbox')).toBeTruthy()
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(input.value).toBe('al')
  expect(document.activeElement).toBe(input)
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(input.value).toBe('')
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
})
