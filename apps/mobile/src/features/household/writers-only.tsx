import { type Href, Redirect } from 'expo-router'
import type { ReactNode } from 'react'

import { useFormWriteAccess } from './use-form-write-access'

/** A form only for someone the API lets save it: a direct link takes a viewer and the demo to what they can see. */
export function WritersOnly({ elsewhere, children }: { elsewhere: Href; children: ReactNode }) {
  const access = useFormWriteAccess()
  if (access === 'checking') return null
  return access === 'refused' ? <Redirect href={elsewhere} /> : children
}
