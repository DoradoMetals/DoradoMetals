import withTransaction from '#shared/db/withTransaction.ts'
import { attempt } from '#shared/attempt.ts'
import { padTo } from '#shared/time/floor.ts'
import * as captcha from '#providers/cloudflare/index.ts'
import * as sms from '#providers/twilio/index.ts'
import * as fakeSms from '#providers/twilio/fake.ts'
import * as fakeEmail from '#providers/resend/fake.ts'
import { isFake as emailIsFake } from '#providers/resend/index.ts'
import * as throttles from '#db/auth/throttles/repo.ts'
import * as pendingChanges from '#db/auth/pending-changes/repo.ts'
import * as pendingSignups from '#db/auth/pending-signups/repo.ts'
import * as verifications from '#db/auth/verification/repo.ts'
import * as users from '#db/auth/users/repo.ts'
import * as authSessions from '#db/auth/sessions/repo.ts'
import * as smsService from '#crm/sms/service.ts'
import * as rules from '#accounts/auth/rules.ts'
import { auth } from '#accounts/auth/client.ts'
import {
  sendAccountCreated,
  sendDetailsChanged,
  sendSignInCode,
} from '#documents/emails/service.ts'
import { detailsChangedRows } from '#documents/emails/rules.ts'
import type {
  AccountProfile,
  AccountProfilePatch,
  AuthFakesView,
  AuthOtpThrottle,
  ChangeConfirmedView,
  ConfirmChangeBody,
  Factor,
  OtpChannel,
  SendCodeBody,
  SessionView,
  SignUpBody,
  ThrottleKind,
  User,
  VerificationStatus,
  VerificationView,
  VerifyCodeBody,
} from '@dorado/contracts'

async function reserveSend(
  subject: string,
  kind: ThrottleKind,
  ip: string | null,
  limit: number,
  windowSeconds: number
): Promise<[AuthOtpThrottle, boolean]> {
  const now = Date.now()
  const ipSubject = ip ? rules.subjectOf('ip', ip) : null
  const wanted = ipSubject && ipSubject !== subject ? [subject, ipSubject].sort() : [subject]

  return await withTransaction(async (tx): Promise<[AuthOtpThrottle, boolean]> => {
    let own: AuthOtpThrottle | undefined
    let byIp: AuthOtpThrottle | undefined
    for (const each of wanted) {
      const seeded = await throttles.create(each, each === subject ? kind : 'ip', tx)
      const row = (await throttles.lock(each, tx)) ?? seeded
      if (each === subject) own = row
      else byIp = row
    }
    rules.assertThrottle(own)

    const may =
      !rules.isLocked(own, now) &&
      rules.withinSendLimit(own, now, limit, windowSeconds) &&
      (!byIp || rules.withinSendLimit(byIp, now, rules.SENDS_PER_IP, rules.IP_WINDOW_SECONDS))

    if (!may) return [own, false]

    const counted = await throttles.update(subject, rules.nextSend(own, now, windowSeconds), tx)
    if (byIp) {
      await throttles.update(byIp.subject, rules.nextSend(byIp, now, rules.IP_WINDOW_SECONDS), tx)
    }
    return [counted ?? own, true]
  })
}

async function dispatchSignIn(channel: OtpChannel, destination: string): Promise<void> {
  if (channel === 'sms') {
    await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: destination } })
    return
  }
  await auth.api.sendVerificationOTP({
    body: { email: destination, type: rules.SIGN_IN_OTP_TYPE },
  })
}

async function mintCode(
  type: 'change-email' | 'email-verification',
  destination: string
): Promise<string> {
  return await auth.api.createVerificationOTP({ body: { email: destination, type } })
}

async function deliverCode(
  channel: OtpChannel,
  destination: string,
  user: User,
  code: string
): Promise<void> {
  if (channel === 'sms') {
    await sms.send(
      destination,
      `${code} is your Dorado Metals code. It expires in ` +
        `${rules.OTP_EXPIRES_SECONDS / 60} minutes.`
    )
    return
  }
  await sendSignInCode({
    order_id: null,
    user_id: user.id,
    email: destination,
    name: user.name,
    code,
    expires_in_minutes: rules.OTP_EXPIRES_SECONDS / 60,
  })
}

export async function sendCode(body: SendCodeBody, ip: string | null): Promise<VerificationView> {
  const started = Date.now()

  const destination = rules.destinationOf(
    body.channel,
    body.phone_number ?? null,
    body.email ?? null
  )
  const kind = rules.kindOf(body.channel)
  const subject = rules.subjectOf(kind, destination)

  const throttleRow = await throttles.getOne(subject)
  if (rules.captchaRequired(throttleRow, Date.now())) {
    rules.assertCaptcha(await captcha.verify(body.captcha_token ?? '', ip))
  }

  const known =
    body.channel === 'sms' ? await users.byPhone(destination) : await users.byEmail(destination)

  const [row, may] = await reserveSend(
    subject,
    kind,
    ip,
    rules.SENDS_PER_NUMBER,
    rules.NUMBER_WINDOW_SECONDS
  )

  if (may && known) {
    await attempt('auth.sendCode', () => dispatchSignIn(body.channel, destination))
  }
  await padTo(started, rules.SEND_FLOOR_MS)

  const now = Date.now()
  const status: VerificationStatus = rules.isLocked(row, now) ? 'locked' : 'sent'
  return rules.verificationView('sign_in', body.channel, destination, row, status, now)
}

export async function signUp(body: SignUpBody, ip: string | null): Promise<VerificationView> {
  const started = Date.now()
  rules.assertCaptcha(await captcha.verify(body.captcha_token, ip))
  if (body.phone_number) rules.assertUsPhone(body.phone_number)

  const email = body.email.toLowerCase()
  const channel: OtpChannel = body.phone_number ? 'sms' : 'email'
  const destination = body.phone_number ?? email
  const kind = rules.kindOf(channel)

  const takenPhone = body.phone_number ? await users.byPhone(body.phone_number) : undefined
  const takenEmail = await users.byEmail(email)

  const [row, may] = await reserveSend(
    rules.subjectOf(kind, destination),
    kind,
    ip,
    rules.SENDS_PER_NUMBER,
    rules.NUMBER_WINDOW_SECONDS
  )

  await withTransaction(async (tx) =>
    pendingSignups.create(
      {
        phone_number: body.phone_number ?? null,
        email,
        name: body.name,
        expires_at: rules.otpExpiresAt(Date.now()),
        sms_consent: body.sms_consent ?? false,
      },
      tx
    )
  )

  if (may && !takenPhone && !takenEmail) {
    await attempt('auth.signUp', () => dispatchSignIn(channel, destination))
  }
  await padTo(started, rules.SEND_FLOOR_MS)

  const now = Date.now()
  const status: VerificationStatus = rules.isLocked(row, now) ? 'locked' : 'sent'
  return rules.verificationView('sign_up', channel, destination, row, status, now)
}

async function checkCode(
  subject: string,
  kind: ThrottleKind,
  identifier: string,
  code: string
): Promise<[AuthOtpThrottle, VerificationStatus]> {
  return await withTransaction(async (tx): Promise<[AuthOtpThrottle, VerificationStatus]> => {
    const seeded = await throttles.create(subject, kind, tx)
    const row = (await throttles.lock(subject, tx)) ?? seeded
    const now = Date.now()

    if (rules.isLocked(row, now)) return [row, 'locked']

    const minted = await verifications.byIdentifier(identifier, tx)
    if (rules.codeMatches(minted, code, now)) {
      const cleared = await throttles.update(subject, rules.clearedAttempts(), tx)
      return [cleared ?? row, 'verified']
    }

    const missed = await throttles.update(subject, rules.nextAttempt(row, now), tx)
    const after = missed ?? row
    return [after, rules.isLocked(after, now) ? 'locked' : 'invalid']
  })
}

async function sessionUser(session_id: string, required: boolean): Promise<User | undefined> {
  const session = await authSessions.getOne(session_id)
  if (required) rules.assertSession(session)
  const user = session ? await users.getOne(session.userId) : undefined
  if (required) rules.assertUser(user)
  return user
}

async function verifyTarget(
  body: VerifyCodeBody,
  session_id: string | null
): Promise<[OtpChannel, string, boolean]> {
  const given =
    body.phone_number || body.email
      ? rules.destinationOf(body.channel, body.phone_number ?? null, body.email ?? null)
      : null
  const user = session_id ? await sessionUser(session_id, given === null) : undefined
  if (user && rules.isStepUp(user, given)) {
    return [rules.stepUpChannel(user), rules.stepUpDestination(user), true]
  }
  return [body.channel, given ?? rules.destinationOf(body.channel, null, null), false]
}

export async function verifyCode(
  body: VerifyCodeBody,
  session_id: string | null
): Promise<[VerificationView, string[]]> {
  const [channel, destination, stepUp] = await verifyTarget(body, session_id)
  const kind = rules.kindOf(channel)
  const subject = rules.subjectOf(kind, destination)

  const stepUpIdentifier = rules.identifierFor(rules.STEP_UP_OTP_TYPE, destination)
  const stepUpOutstanding = stepUp ? await verifications.byIdentifier(stepUpIdentifier) : undefined

  const pending =
    channel === 'sms'
      ? await pendingSignups.byPhone(destination)
      : await pendingSignups.byEmail(destination)

  const stepping = Boolean(stepUpOutstanding)
  const identifier = stepping
    ? stepUpIdentifier
    : channel === 'sms'
      ? destination
      : rules.identifierFor(rules.SIGN_IN_OTP_TYPE, destination)

  const [row, status] = await checkCode(subject, kind, identifier, body.code)
  const now = Date.now()
  if (status !== 'verified') {
    const missed = stepping ? 'step_up' : pending ? 'sign_up' : 'sign_in'
    return [rules.verificationView(missed, channel, destination, row, status, now), []]
  }

  if (stepping && session_id) {
    await withTransaction(async (tx) => {
      const spent = await verifications.remove(identifier, tx)
      rules.assertApplied(spent, 'the step-up code')
      const stepped = await authSessions.update(session_id, { stepped_up_at: rules.stamp(now) }, tx)
      rules.assertApplied(stepped, 'the step-up stamp')
    })
    return [rules.verificationView('step_up', channel, destination, row, status, now), []]
  }

  const known =
    channel === 'sms' ? await users.byPhone(destination) : await users.byEmail(destination)
  const purpose = known || !pending ? 'sign_in' : 'sign_up'
  const cookies = await mintSession(channel, destination, body.code, pending?.name)

  if (purpose === 'sign_up' && pending) {
    const created =
      channel === 'sms' ? await users.byPhone(destination) : await users.byEmail(destination)
    if (created) {
      await withTransaction(async (tx) => {
        if (pending.sms_consent) {
          const consented = await users.recordSmsConsent(
            created.id,
            rules.stamp(Date.now()),
            'web_form',
            tx
          )
          rules.assertApplied(consented, 'the sms consent stamp')
        }
        if (channel === 'sms') {
          const named = await users.update(
            created.id,
            { email: pending.email, name: pending.name, emailVerified: true },
            tx
          )
          rules.assertApplied(named, "the new account's own name and email")
          const cleared = await pendingSignups.remove(destination, tx)
          rules.assertApplied(cleared, 'the held sign-up answers')
        } else {
          const cleared = await pendingSignups.removeByEmail(destination, tx)
          rules.assertApplied(cleared, 'the held sign-up answers')
        }
      })
      await attempt('auth.accountCreated', () =>
        sendAccountCreated({
          order_id: null,
          user_id: created.id,
          email: pending.email,
          name: pending.name,
          url: `${process.env.FRONTEND_URL ?? ''}/`,
        })
      )
      if (pending.sms_consent && created.phone_number) {
        await attempt('auth.smsConsentWelcome', () =>
          smsService.sendConsentWelcome(created.phone_number!)
        )
      }
    }
  }

  return [rules.verificationView(purpose, channel, destination, row, status, Date.now()), cookies]
}

async function mintSession(
  channel: OtpChannel,
  destination: string,
  code: string,
  name?: string
): Promise<string[]> {
  if (channel === 'sms') {
    const answered = await auth.api.verifyPhoneNumber({
      body: { phoneNumber: destination, code },
      returnHeaders: true,
    })
    return answered.headers.getSetCookie()
  }
  const answered = await auth.api.signInEmailOTP({
    body: { email: destination, otp: code, name },
    returnHeaders: true,
  })
  return answered.headers.getSetCookie()
}

export async function stepUp(
  user_id: string,
  session_id: string,
  ip: string | null
): Promise<VerificationView> {
  const started = Date.now()
  const user = await users.getOne(user_id)
  rules.assertUser(user)
  rules.assertNotAnonymous(user)
  const session = await authSessions.getOne(session_id)
  rules.assertSession(session)

  const channel = rules.stepUpChannel(user)
  const destination = rules.stepUpDestination(user)
  const kind = rules.kindOf(channel)
  const [row, may] = await reserveSend(
    rules.subjectOf(kind, destination),
    kind,
    ip,
    rules.SENDS_PER_NUMBER,
    rules.NUMBER_WINDOW_SECONDS
  )

  if (may) {
    const code = await mintCode(rules.STEP_UP_OTP_TYPE, destination)
    await attempt('auth.stepUp', () => deliverCode(channel, destination, user, code))
  }
  await padTo(started, rules.SEND_FLOOR_MS)

  const now = Date.now()
  const status: VerificationStatus = rules.isLocked(row, now) ? 'locked' : 'sent'
  return rules.verificationView('step_up', channel, destination, row, status, now)
}

async function requestChange(
  factor: Factor,
  next_value: string,
  user_id: string,
  session_id: string,
  ip: string | null
): Promise<VerificationView> {
  const started = Date.now()
  const user = await users.getOne(user_id)
  rules.assertUser(user)
  rules.assertNotAnonymous(user)
  const session = await authSessions.getOne(session_id)
  rules.assertSession(session)
  rules.assertFactorNotChanged(session)
  rules.assertFresh(session, started)

  if (factor === 'phone') rules.assertUsPhone(next_value)
  rules.assertDifferent(rules.currentValueOf(user, factor), next_value)
  const taken =
    factor === 'email' ? await users.byEmail(next_value) : await users.byPhone(next_value)
  rules.assertAvailable(taken, user.id)
  rules.assertOtherFactorVerified(user, factor)

  const other = rules.otherFactorOf(factor)
  const channel = rules.channelOf(other)
  const carrier = rules.carrierFor(user, factor)
  const kind = rules.kindOf(channel)

  const [row, may] = await reserveSend(
    rules.subjectOf(kind, carrier),
    kind,
    ip,
    rules.SENDS_PER_NUMBER,
    rules.NUMBER_WINDOW_SECONDS
  )

  const abandoned = await pendingChanges.openFor(user.id)
  await withTransaction(async (tx) => {
    if (abandoned) {
      rules.assertApplied(await pendingChanges.removeOpen(user.id, tx), 'the abandoned change')
    }
    await pendingChanges.create(
      {
        user_id: user.id,
        factor,
        next_value,
        verified_via: channel,
        sent_to: carrier,
        expires_at: rules.otpExpiresAt(Date.now()),
      },
      tx
    )
  })

  if (may) {
    const code = await mintCode(rules.CHANGE_OTP_TYPE, carrier)
    await attempt('auth.requestChange', () => deliverCode(channel, carrier, user, code))
  }
  await padTo(started, rules.SEND_FLOOR_MS)

  const now = Date.now()
  const status: VerificationStatus = rules.isLocked(row, now) ? 'locked' : 'sent'
  return rules.verificationView(
    factor === 'email' ? 'change_email' : 'change_phone',
    channel,
    carrier,
    row,
    status,
    now
  )
}

export function changeEmail(
  user_id: string,
  session_id: string,
  email: string,
  ip: string | null
): Promise<VerificationView> {
  return requestChange('email', email.toLowerCase(), user_id, session_id, ip)
}

export function changePhone(
  user_id: string,
  session_id: string,
  phone_number: string,
  ip: string | null
): Promise<VerificationView> {
  return requestChange('phone', phone_number, user_id, session_id, ip)
}

export async function confirmChange(
  user_id: string,
  session_id: string,
  body: ConfirmChangeBody
): Promise<ChangeConfirmedView> {
  const user = await users.getOne(user_id)
  rules.assertUser(user)
  const session = await authSessions.getOne(session_id)
  rules.assertSession(session)
  rules.assertFactorNotChanged(session)

  const pending = await pendingChanges.openFor(user_id)
  rules.assertOpenChange(pending, Date.now())

  const identifier = rules.identifierFor(rules.CHANGE_OTP_TYPE, pending.sent_to)
  const [, status] = await checkCode(
    rules.subjectOf(rules.kindOf(pending.verified_via), pending.sent_to),
    rules.kindOf(pending.verified_via),
    identifier,
    body.code
  )
  rules.assertCodeAccepted(status)

  const previous = rules.currentValueOf(user, pending.factor)
  const now = Date.now()
  await withTransaction(async (tx) => {
    const moved = await users.update(
      user.id,
      rules.confirmedUserPatch(pending.factor, pending.next_value),
      tx
    )
    rules.assertApplied(moved, 'the account')
    const closed = await pendingChanges.update(pending.id, { confirmed_at: rules.stamp(now) }, tx)
    rules.assertApplied(closed, 'the pending change')
    const marked = await authSessions.update(session_id, { factor_changed: pending.factor }, tx)
    rules.assertApplied(marked, 'the one-factor-per-session mark')
    await authSessions.removeOfUser(user.id, session_id, tx)
    const spent = await verifications.remove(identifier, tx)
    rules.assertApplied(spent, 'the confirmation code')
  })

  const notified = previous
    ? await attempt('auth.notifyPrevious', () =>
        notifyPrevious(user, pending.factor, previous, pending.next_value, now)
      )
    : undefined

  return rules.changeConfirmedView(pending.factor, pending.next_value, notified === true)
}

async function notifyPrevious(
  user: User,
  factor: Factor,
  previous: string,
  next_value: string,
  now: number
): Promise<boolean> {
  const label = rules.detailsChangedLabel(factor)
  if (factor === 'phone') {
    await sms.send(previous, `Your Dorado Metals ${label.toLowerCase()} was changed.`)
    return true
  }
  await sendDetailsChanged({
    order_id: null,
    user_id: user.id,
    email: previous,
    name: user.name,
    changed: label,
    changed_at: rules.changedAtLabel(now),
    rows: detailsChangedRows(label, previous, next_value),
  })
  return true
}

export async function sessionOf(user_id: string, session_id: string): Promise<SessionView> {
  const user = await users.getOne(user_id)
  rules.assertUser(user)
  const session = await authSessions.getOne(session_id)
  rules.assertSession(session)
  return rules.sessionView(user, session, Date.now())
}

export function lastCode(number: string | undefined, email: string | undefined): string | null {
  if (number) return fakeSms.lastCodeTo(number)
  if (email) return fakeEmail.lastCodeTo(email)
  return null
}

// A channel is reported as a fake only to a caller that could read it back.
export function authFakes(readableBack: boolean): AuthFakesView {
  return { sms: readableBack && sms.isFake(), email: readableBack && emailIsFake() }
}

export function readsBackCodes(): boolean {
  const fakes = authFakes(true)
  return (fakes.sms || fakes.email) && rules.readbackGate() !== 'closed'
}

export async function stepUpDestination(user_id: string): Promise<string> {
  const user = await users.getOne(user_id)
  rules.assertUser(user)
  return rules.stepUpDestination(user)
}

export async function changeOtpDestination(user_id: string, factor: Factor): Promise<string> {
  const user = await users.getOne(user_id)
  rules.assertUser(user)
  return rules.carrierFor(user, factor)
}

export async function profile(user_id: string): Promise<AccountProfile> {
  const row = await users.getProfile(user_id)
  return rules.assertProfile(user_id, row)
}

export async function updateProfile(
  user_id: string,
  patch: AccountProfilePatch
): Promise<AccountProfile> {
  const updated = await withTransaction((tx) => users.update(user_id, patch, tx))
  rules.assertApplied(updated, 'the account')
  return await profile(user_id)
}

export async function requestDeletion(user_id: string): Promise<AccountProfile> {
  const user = await users.getOne(user_id)
  rules.assertUser(user)
  rules.assertNotAnonymous(user)
  await withTransaction((tx) =>
    users.update(user_id, { deletion_requested_at: rules.stamp(Date.now()) }, tx)
  )
  return await profile(user_id)
}
