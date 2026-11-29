import { ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

import { AuthField, AuthFooter, AuthLayout, AuthLink, AuthNotice, AuthTextInput } from './auth-form-styles'

export type SignInOutcome = 'accepted' | 'invalid-credentials' | 'unavailable' | 'mfa-pending'

export type SignInScreenProps = {
  onSubmit: (email: string, password: string) => Promise<SignInOutcome>
  notice?: string
  /** `default` for good news ("Password updated"); errors stay destructive. */
  noticeTone?: 'default' | 'destructive'
  /** The page title, "Welcome back". Defaults to "Sign in". */
  title?: string
  /** The muted line under the title ("Not a member? Create an account"). */
  lead?: ReactNode
  /** Sits right-aligned under the password, as web's "Forgot your password?". */
  forgotPasswordLink?: ReactNode
  /**
   * Passkey, single sign-on, Apple and Google, and the self-hosting link: the other ways in,
   * under the email step's Continue. The password step leaves them out.
   */
  footer?: ReactNode
  /**
   * False when the server signs in through its identity provider only (`OIDC_ONLY`): the email
   * and password form is left out and the footer's single sign-on button is the way in.
   */
  passwordSignIn?: boolean
  /** "← Back" on the email step, to the intro when sign-in was opened from it. */
  onBack?: () => void
}

/**
 * Email first, then the password on its own step (#799), so the first screen asks for one thing
 * and "Forgot your password?" sits next to the field it is about. Continue checks only that the
 * address looks like one: it never asks the server whether an account exists or how it signs in.
 */
export function SignInScreen({ onSubmit, notice, noticeTone = 'destructive', title, lead, forgotPasswordLink, footer, passwordSignIn = true, onBack }: SignInScreenProps) {
  const { t } = useTranslation()
  const [step, setStep] = useState<'email' | 'password'>('email')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const emailRef = useRef('')
  const passwordRef = useRef('')
  const [errors, setErrors] = useState<{ email?: string; password?: string; submit?: string }>({})
  const [submitting, setSubmitting] = useState(false)

  const continueWithEmail = () => {
    const normalizedEmail = emailRef.current.trim()
    if (!normalizedEmail) setErrors({ email: t('auth.validation.emailRequired') })
    else if (!/^\S+@\S+\.\S+$/.test(normalizedEmail)) setErrors({ email: t('auth.validation.emailInvalid') })
    else {
      setErrors({})
      setStep('password')
    }
  }

  const changeEmail = () => {
    passwordRef.current = ''
    setPassword('')
    setErrors({})
    setStep('email')
  }

  const submit = () => {
    if (submitting) return
    if (!passwordRef.current) {
      setErrors({ password: t('auth.validation.passwordRequired') })
      return
    }

    setSubmitting(true)
    setErrors({})
    void onSubmit(emailRef.current.trim(), passwordRef.current)
      .then((outcome) => {
        if (outcome === 'invalid-credentials') setErrors({ submit: t('auth.errors.invalidCredentials') })
        if (outcome === 'unavailable') setErrors({ submit: t('auth.errors.unavailable') })
      })
      .catch(() => setErrors({ submit: t('auth.errors.unavailable') }))
      .finally(() => setSubmitting(false))
  }

  const onPasswordStep = passwordSignIn && step === 'password'
  const back = onPasswordStep
    ? { label: t('auth.intro.back'), onPress: changeEmail }
    : onBack ? { label: t('auth.intro.back'), onPress: onBack } : undefined

  return (
    <AuthLayout
      back={back}
      footer={footer && !onPasswordStep ? <AuthFooter>{footer}</AuthFooter> : undefined}
      notice={notice ? <AuthNotice message={notice} tone={noticeTone} /> : undefined}
      lead={onPasswordStep ? (
        <View style={localStyles.account}>
          <Text tone="muted" variant="meta">{email.trim()}</Text>
          <AuthLink label={t('auth.signInSteps.changeEmail')} onPress={changeEmail} />
        </View>
      ) : lead}
      title={onPasswordStep ? t('auth.signInSteps.passwordTitle') : title ?? t('auth.title')}
    >
      {!passwordSignIn ? null : step === 'email' ? (
        <>
          <AuthField error={errors.email} label={t('auth.email')}>
            <AuthTextInput
              accessibilityLabel={t('auth.email')}
              autoCapitalize="none"
              autoComplete="email"
              invalid={Boolean(errors.email)}
              keyboardType="email-address"
              onChangeText={(value) => {
                emailRef.current = value
                setEmail(value)
              }}
              onSubmitEditing={continueWithEmail}
              placeholder={t('auth.email')}
              returnKeyType="next"
              textContentType="username"
              value={email}
            />
          </AuthField>

          <Button block label={t('auth.signInSteps.continue')} onPress={continueWithEmail} />
        </>
      ) : (
        <>
          <AuthField error={errors.password} label={t('auth.password')}>
            <AuthTextInput
              accessibilityLabel={t('auth.password')}
              autoCapitalize="none"
              autoComplete="password"
              autoFocus
              invalid={Boolean(errors.password)}
              onChangeText={(value) => {
                passwordRef.current = value
                setPassword(value)
              }}
              onSubmitEditing={submit}
              placeholder={t('auth.password')}
              returnKeyType="done"
              secureTextEntry
              textContentType="password"
              value={password}
            />
          </AuthField>

          {forgotPasswordLink ? <View style={localStyles.forgot}>{forgotPasswordLink}</View> : null}

          {errors.submit ? (
            <Text accessible accessibilityLabel={errors.submit} accessibilityRole="alert" tone="destructive" variant="meta">
              {errors.submit}
            </Text>
          ) : null}

          <Button
            block
            disabled={submitting}
            label={submitting ? t('auth.submitting') : t('auth.submit')}
            onPress={submit}
          />
        </>
      )}
    </AuthLayout>
  )
}

const localStyles = StyleSheet.create({
  // Web: `flex items-center justify-end`, the link on the right under the password.
  // A row, so AuthLink's alignSelf only sets its vertical position and the link sits right, as on web.
  forgot: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: -themeTokens.spacing[2] },
  account: { gap: themeTokens.spacing[1] },
})
