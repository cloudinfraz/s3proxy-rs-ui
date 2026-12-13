import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { controlQueries } from '../../api/control'
import type { useBackendSelectorPage } from '../backends/backend-selector'
import { identityBackendOptions } from './payloads'

/** The default backend selected in the create/edit/replace form, with the options that may be submitted. */
export function useBackendChoice(backendSelector: ReturnType<typeof useBackendSelectorPage>) {
  const [selectedBackendId, setSelectedBackendId] = useState('')
  const backendFromPage = backendSelector.query.data?.items.find(backend => backend.id === selectedBackendId)
  const selectedBackend = useQuery({ ...controlQueries.backendOption(selectedBackendId), enabled: Boolean(selectedBackendId && !backendFromPage) })
  const items = [...(backendSelector.query.data?.items ?? []), ...(selectedBackend.data ? [selectedBackend.data] : [])]
    .filter((backend, index, all) => all.findIndex(candidate => candidate.id === backend.id) === index)
  const options = identityBackendOptions(backendSelector.query.isError || selectedBackend.isError ? undefined : items, selectedBackendId)
  return { selectedBackendId, setSelectedBackendId, backendFromPage, selectedBackend, options }
}

export type BackendChoice = ReturnType<typeof useBackendChoice>
