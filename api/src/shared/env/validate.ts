export const REQUIRED_ENV_NAMES = [
  'DATABASE_URL',
  'PAYOUT_ENCRYPTION_KEY',
  'BETTER_AUTH_SECRET',
  'BETTER_AUTH_URL',
  'FRONTEND_URL',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_PLACES_API_KEY',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'SPOT_API_URL',
  'S3_ENDPOINT',
  'S3_REGION',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'S3_BUCKET',
  'FEDEX_CLIENT_ID',
  'FEDEX_CLIENT_SECRET',
  'FEDEX_TRACKING_CLIENT_ID',
  'FEDEX_TRACKING_CLIENT_SECRET',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_API_KEY_SID',
  'TWILIO_API_KEY_SECRET',
  'TWILIO_TWIML_APP_SID',
  'TWILIO_FROM_NUMBER',
  'MOOV_PUBLIC_KEY',
  'MOOV_SECRET_KEY',
  'MOOV_ACCOUNT_ID',
  'MOOV_WALLET_PAYMENT_METHOD_ID',
  'PLAID_CLIENT_ID',
  'PLAID_SECRET',
  'PLAID_TRUIST_ACCESS_TOKEN',
]

export const PRODUCTION_ONLY_ENV_NAMES = [
  'TURNSTILE_SECRET_KEY',
  'RESEND_FROM_DOMAIN',
  'EMAIL_FROM',
  'AUTH_COOKIE_DOMAIN',
]

export function missingEnvNames(env: NodeJS.ProcessEnv = process.env): string[] {
  const required =
    env.NODE_ENV === 'production'
      ? [...REQUIRED_ENV_NAMES, ...PRODUCTION_ONLY_ENV_NAMES]
      : REQUIRED_ENV_NAMES
  return required.filter((name) => !env[name])
}

export function mailRedirectUnsafe(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' && Boolean((env.MAIL_REDIRECT_TO ?? '').trim())
}

export const READBACK_KEY_MIN_LENGTH = 32

// The fake only records a text. A production process that picked it would tell
// a customer a code was sent and send nothing.
export function smsFakeInProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' && env.SMS_PROVIDER !== 'twilio'
}

// An empty value is "not set". A value that is set must be long enough to
// resist guessing; the process never prints it.
export function readbackKeyTooShort(env: NodeJS.ProcessEnv = process.env): boolean {
  const key = env.READBACK_KEY ?? ''
  return key !== '' && key.length < READBACK_KEY_MIN_LENGTH
}

const AUTH_URL_ORIGIN = /^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?\/?$/

// An empty value is "not set": missingEnvNames names that fault.
function authUrlOrigin(env: NodeJS.ProcessEnv): URL | null {
  const value = env.BETTER_AUTH_URL ?? ''
  return AUTH_URL_ORIGIN.test(value) && URL.canParse(value) ? new URL(value) : null
}

export function authUrlNotAnOrigin(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.BETTER_AUTH_URL) && authUrlOrigin(env) === null
}

export function authUrlNotHttpsInProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' && authUrlOrigin(env)?.protocol === 'http:'
}

export function validateEnv(env: NodeJS.ProcessEnv = process.env): void {
  const missing = missingEnvNames(env)
  if (missing.length > 0) {
    console.error(
      `Refusing to start: missing required environment variable(s): ${missing.join(', ')}`
    )
    process.exit(1)
  }
  if (authUrlNotAnOrigin(env)) {
    console.error(
      'Refusing to start: BETTER_AUTH_URL must be a plain origin: http or https, a host name ' +
        'and an optional port.'
    )
    process.exit(1)
  }
  if (authUrlNotHttpsInProduction(env)) {
    console.error('Refusing to start: BETTER_AUTH_URL must be an https URL in production.')
    process.exit(1)
  }
  if (mailRedirectUnsafe(env)) {
    console.error(
      'Refusing to start: MAIL_REDIRECT_TO is set in production. It exists to keep staging ' +
        'mail off real inboxes, and must never touch a production send.'
    )
    process.exit(1)
  }
  if (smsFakeInProduction(env)) {
    console.error(
      'Refusing to start: SMS_PROVIDER must be twilio in production. Without it the SMS ' +
        'fake would take every text and send none.'
    )
    process.exit(1)
  }
  if (readbackKeyTooShort(env)) {
    console.error(
      `Refusing to start: READBACK_KEY is set but shorter than ${READBACK_KEY_MIN_LENGTH} ` +
        'characters. Use a longer key, or leave it unset.'
    )
    process.exit(1)
  }
}
