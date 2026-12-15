import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { ConnectionsScreen } from '../connections-screen'
import { answerReconnectCardQuestionRequestSchema, answerReconnectCardQuestionResponseSchema, type ReconnectCardQuestionDto, reconnectCardQuestionsResponseSchema } from '../reconnect-card-questions-contract'
import { classifyReconnectCardQuestionFailure } from '../use-reconnect-card-questions'

/*
 * A Reconnect found a card it could not match for sure to one the person already has, and added
 * nothing for it. The connections screen asks whether it is the same card as one of the look-alikes,
 * and hands the answer on.
 */

const question: ReconnectCardQuestionDto = {
  connectionId: 7,
  currency: 'EUR',
  institutionName: 'Banco Exemplo',
  lookAlikes: [{ accountKey: 11, accountName: 'My Visa' }, { accountKey: 12, accountName: 'Visa Classic' }],
  questionId: 42,
  sessionAccountName: 'Visa Classic',
}

const renderScreen = async (props: Partial<Parameters<typeof ConnectionsScreen>[0]>) => {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <ConnectionsScreen onBack={jest.fn()} onRetry={jest.fn()} state={{ status: 'loaded', rows: [] }} {...props} />
    </I18nextProvider>,
  )
}

describe('a card a Reconnect could not match', () => {
  it('names the card and offers each look-alike as an answer', async () => {
    const view = await renderScreen({ reconnectCardQuestions: [question], onAnswerReconnectCardQuestion: jest.fn() })

    expect(view.getByText(/Visa Classic at Banco Exemplo/)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Same card as “My Visa”' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Same card as “Visa Classic”' })).toBeOnTheScreen()
  })

  it('hands on the account the person says it is, or that it is a different card', async () => {
    const onAnswer = jest.fn()
    const view = await renderScreen({ reconnectCardQuestions: [question], onAnswerReconnectCardQuestion: onAnswer })

    await fireEvent.press(view.getByRole('button', { name: 'Same card as “My Visa”' }))
    await fireEvent.press(view.getByRole('button', { name: 'Different card' }))

    expect(onAnswer.mock.calls).toEqual([[42, { choice: 'same_card', accountKey: 11 }], [42, { choice: 'different' }]])
  })

  it('holds every answer while one is on its way', async () => {
    const onAnswer = jest.fn()
    const view = await renderScreen({ reconnectCardQuestions: [question], onAnswerReconnectCardQuestion: onAnswer, answeringReconnectCardQuestion: { questionId: 42, answer: { choice: 'different' } } })

    await fireEvent.press(view.getByRole('button', { name: 'Same card as “My Visa”' }))

    expect(onAnswer).not.toHaveBeenCalled()
  })

  it('offers to add or dismiss the card once no look-alike is left', async () => {
    const onAnswer = jest.fn()
    const view = await renderScreen({ reconnectCardQuestions: [{ ...question, lookAlikes: [] }], onAnswerReconnectCardQuestion: onAnswer })

    await fireEvent.press(view.getByRole('button', { name: 'Add as new account' }))
    await fireEvent.press(view.getByRole('button', { name: 'Dismiss' }))

    expect(view.queryByRole('button', { name: /Same card/ })).not.toBeOnTheScreen()
    expect(onAnswer.mock.calls).toEqual([[42, { choice: 'different' }], [42, { choice: 'dismiss' }]])
  })

  it('does not offer to dismiss while a look-alike is left', async () => {
    const view = await renderScreen({ reconnectCardQuestions: [question], onAnswerReconnectCardQuestion: jest.fn() })

    expect(view.queryByRole('button', { name: 'Dismiss' })).not.toBeOnTheScreen()
  })

  it('says when the connection ended, so the person reconnects to be asked again', async () => {
    const view = await renderScreen({ reconnectCardQuestions: [question], onAnswerReconnectCardQuestion: jest.fn(), reconnectCardQuestionFailure: { questionId: 42, failure: 'connection-ended' } })

    expect(view.getByRole('alert')).toHaveTextContent(/asked again/)
  })

  it('says when the account was taken since, so the person can add the card', async () => {
    const view = await renderScreen({ reconnectCardQuestions: [question], onAnswerReconnectCardQuestion: jest.fn(), reconnectCardQuestionFailure: { questionId: 42, failure: 'unavailable' } })

    expect(view.getByRole('alert')).toHaveTextContent(/new account/)
  })

  it('offers a household viewer no choice', async () => {
    const view = await renderScreen({ reconnectCardQuestions: [question], onAnswerReconnectCardQuestion: jest.fn(), readOnly: true })

    expect(view.getByText(/Visa Classic at Banco Exemplo/)).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Different card' })).not.toBeOnTheScreen()
  })

  it('shows nothing with nothing to answer', async () => {
    const view = await renderScreen({ reconnectCardQuestions: [], onAnswerReconnectCardQuestion: jest.fn() })

    expect(view.queryByTestId('reconnect-card-questions')).not.toBeOnTheScreen()
  })

  it('reads the API list, sends only a valid answer, and knows the refusal for a taken account', () => {
    expect(reconnectCardQuestionsResponseSchema.parse({ questions: [{ ...question, extra: true }] }).questions[0]?.questionId).toBe(42)
    expect(() => answerReconnectCardQuestionRequestSchema.parse({ choice: 'same_card' })).toThrow()
    expect(classifyReconnectCardQuestionFailure(new ApiError('http', 409, { serverCode: 'reconnect_card_unavailable' }))).toBe('unavailable')
    expect(classifyReconnectCardQuestionFailure(new ApiError('http', 409, { serverCode: 'reconnect_card_connection_ended' }))).toBe('connection-ended')
    expect(answerReconnectCardQuestionResponseSchema.parse({ accountKey: null, choice: 'dismiss' }).accountKey).toBeNull()
  })
})
