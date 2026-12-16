import type { ReactNode } from 'react'

/** The component mock every Bucket policies test file installs with `vi.mock('../../components/control', ...)`. */
export const controlMock = {
  RefreshButton: ({ refresh }: { refresh: () => void }) => <button onClick={refresh}>Refresh</button>,
  ErrorBanner: ({ error, retry, retryLabel = 'Retry' }: { error: Error; retry?: () => void; retryLabel?: string }) => <div role="alert">{error.message}{retry && <button onClick={retry}>{retryLabel}</button>}</div>,
  Modal: ({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) => <section role="dialog" aria-label={title}>{actions}{children}</section>,
  DestructiveDialog: ({ title, children }: { title: string; children: ReactNode }) => <section role="alertdialog" aria-label={title}>{children}</section>,
  DialogFlow: ({ children }: { children: ReactNode }) => <>{children}</>,
  DataTable: ({ rows, loading, columns }: { rows: unknown[]; loading: boolean; columns: Array<{ label: string; value: (row: never) => ReactNode }> }) => loading ? <p role="status">Loading...</p> : <div>{rows.map((row, index) => <div key={index}>{columns.map(column => <span key={column.label}>{column.value(row as never)}</span>)}</div>)}</div>,
}

