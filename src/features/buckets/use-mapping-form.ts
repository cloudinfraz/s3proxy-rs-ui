import { useState } from 'react'
import type { Schema } from '../../api/control'
import { mappingDraft, type Mapping, type MappingDraft } from './routing'

export type MappingOperation = 'create' | 'edit' | 'detail' | 'delete'

/** Plain form state of the mapping dialogs: which operation is open, the loaded mapping and the editable draft. */
export function useMappingForm() {
  const [operation, setOperation] = useState<MappingOperation | null>(null)
  const [selected, setSelected] = useState<Mapping | null>(null)
  const [draft, setDraft] = useState<MappingDraft>(mappingDraft())
  const [knownOwner, setKnownOwner] = useState<Schema['IdentityProjection'] | null>(null)
  return {
    operation, selected, draft, knownOwner,
    setOperation, setDraft, setKnownOwner,
    update: (field: keyof MappingDraft, value: string | boolean) => setDraft(current => ({ ...current, [field]: value })),
    /** Closes the dialog; the draft is intentionally kept as today. */
    close: () => { setOperation(null); setSelected(null) },
    load: (current: Mapping) => { setSelected(current); setDraft(mappingDraft(current)) },
    startCreate: (initial: MappingDraft = mappingDraft()) => { setSelected(null); setDraft(initial); setOperation('create') },
  }
}

export type MappingForm = ReturnType<typeof useMappingForm>
