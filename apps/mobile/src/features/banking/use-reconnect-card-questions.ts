import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { isAccountDeleteAffectedQuery } from '@/features/accounts/use-account-delete-mutation'
import { ApiError } from '@/lib/api/errors'

import { bankConnectionsKey, reconnectCardQuestionsKey } from './query-keys'
import {
  answerReconnectCardQuestionRequestSchema,
  createAnswerReconnectCardQuestionEndpoint,
  RECONNECT_CARD_CONNECTION_ENDED,
  RECONNECT_CARD_UNAVAILABLE,
  type ReconnectCardAnswer,
  type ReconnectCardQuestionDto,
  reconnectCardQuestionsEndpoint,
} from './reconnect-card-questions-contract'

const NO_QUESTIONS: readonly ReconnectCardQuestionDto[] = []

export type ReconnectCardQuestionFailure = 'unavailable' | 'connection-ended' | 'read-only' | 'not-found' | 'general'

export function classifyReconnectCardQuestionFailure(error: unknown): ReconnectCardQuestionFailure {
  if (!(error instanceof ApiError)) return 'general'
  if (error.serverCode === RECONNECT_CARD_UNAVAILABLE) return 'unavailable'
  if (error.serverCode === RECONNECT_CARD_CONNECTION_ENDED) return 'connection-ended'
  if (error.code === 'household-read-only' || error.code === 'demo-forbidden') return 'read-only'
  if (error.code === 'http' && error.status === 404) return 'not-found'
  return 'general'
}

/**
 * The person's unanswered questions. Every failure, an older server's 404 included, reads as "none":
 * the list is a prompt beside the connections, never a reason to fail the screen.
 */
export function useReconnectCardQuestions() {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useReconnectCardQuestions requires an authenticated runtime')
  const query = useQuery({
    queryKey: reconnectCardQuestionsKey(runtime.epochId),
    queryFn: () => runtime.apiClient.read(reconnectCardQuestionsEndpoint),
    retry: false,
  })
  return {
    questions: query.isError ? NO_QUESTIONS : (query.data?.questions ?? NO_QUESTIONS),
    refetch: query.refetch,
  }
}

export type AnswerReconnectCardQuestionInput = Readonly<{ questionId: number; answer: ReconnectCardAnswer }>

/**
 * Carries out the answer. Either way an account changes (one moves onto the new connection, or a new
 * one is added), and an old connection left with nothing is removed, so the questions, the
 * connections and every account read refresh.
 */
export function useAnswerReconnectCardQuestion() {
  const { runtime, blockAccess } = useProductRuntime()
  if (!runtime) throw new Error('useAnswerReconnectCardQuestion requires an authenticated runtime')
  const queryClient = useQueryClient()

  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: ({ questionId, answer }: AnswerReconnectCardQuestionInput) => {
      const body = answerReconnectCardQuestionRequestSchema.parse(answer)
      return runtime.apiClient.write(createAnswerReconnectCardQuestionEndpoint(questionId), {
        body,
        commit: () => {
          void queryClient.invalidateQueries({ queryKey: reconnectCardQuestionsKey(runtime.epochId), exact: true })
          void queryClient.invalidateQueries({ queryKey: bankConnectionsKey(runtime.epochId), exact: true })
          void queryClient.invalidateQueries({ predicate: (query) => isAccountDeleteAffectedQuery(query.queryKey, runtime.epochId) })
        },
      })
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return
      if (error.code === 'mfa-required') blockAccess('mfa-required')
      // Gone, answered elsewhere, or the account was taken: the list is stale either way.
      void queryClient.invalidateQueries({ queryKey: reconnectCardQuestionsKey(runtime.epochId), exact: true })
    },
  })
}
