import { useRef } from 'react'

/**
 * Hands a typed password to a mutation without passing it as the mutation's variables, which React
 * Query keeps in its cache after the request. `take` empties it, so it is gone once the request
 * has it.
 */
export function usePasswordOnce() {
  const held = useRef('')
  const hold = (password: string) => { held.current = password }
  const take = () => {
    const password = held.current
    held.current = ''
    return password
  }
  return { hold, take }
}
