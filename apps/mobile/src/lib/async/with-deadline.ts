/** The longest the app waits for a server that took a request and says nothing, before it offers a retry. */
export const SERVER_ANSWER_DEADLINE_MS = 20_000

export class DeadlineExceededError extends Error {
  constructor() {
    super('The deadline passed before an answer came.')
    this.name = 'DeadlineExceededError'
  }
}

/**
 * Settles as `work` does, or rejects with `DeadlineExceededError` after `ms`. Android sets no
 * limit of its own on a request, so without this a silent server is waited for forever. The work
 * itself is not cancelled: a caller that keeps it can still take a late answer.
 */
export function withDeadline<Value>(work: Promise<Value>, ms: number = SERVER_ANSWER_DEADLINE_MS): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new DeadlineExceededError()), ms)
  })
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer))
}
