import { useState } from 'react'

import { mayHaveBeenSaved } from './errors'

/**
 * The fields of a form that were sent in a save without an answer: nobody knows which value the
 * server holds. The form sends them with every save until one is answered, even when they are back
 * at what it opened with. Only for saves that set something, which are safe to repeat. The last save
 * wins: it also replaces a change made to the field meanwhile on another device.
 */
export function useUnansweredFields<Field extends string>() {
  const [fields, setFields] = useState<readonly Field[]>([])
  return {
    any: fields.length > 0,
    has: (field: Field) => fields.includes(field),
    /** Runs a save that sends `sent`. A refusal says nothing about an earlier save, so it clears nothing. */
    watch: async (sent: readonly Field[], save: () => Promise<void>) => {
      try {
        await save()
        setFields((current) => current.filter((field) => !sent.includes(field)))
      } catch (error: unknown) {
        if (mayHaveBeenSaved(error)) setFields((current) => [...new Set([...current, ...sent])])
        throw error
      }
    },
  }
}
