import '#env'
import { betterAuth } from 'better-auth'
import { admin, anonymous, emailOTP, phoneNumber } from 'better-auth/plugins'
import { assignNewCustomer } from '#accounts/auth/assign.ts'
import { adminAc, userAc } from 'better-auth/plugins/admin/access'
import { stripe as stripePlugin } from '@better-auth/stripe'
import { Pool } from 'pg'

import stripeClient from '#providers/stripe/stripe-client.ts'
import * as sms from '#providers/twilio/index.ts'
import { fillMissingRole, withoutAnonymousCustomers } from '#accounts/auth/anonymous.ts'
import { advancedCookieOptions } from '#accounts/auth/cookies.ts'
import { sessionLifetime } from '#accounts/auth/lifetime.ts'
import * as rules from '#accounts/auth/rules.ts'
import { adoptAnonymousCheckoutQuietly } from '#checkout/adopt.ts'
import { sendSignInCode } from '#documents/emails/service.ts'

export const auth = betterAuth({
  database: new Pool({
    connectionString: process.env.DATABASE_URL,
  }),
  user: {
    modelName: 'auth.users',
    additionalFields: {
      role: { type: 'string', required: false, defaultValue: 'user', input: false },
      stripeCustomerId: { type: 'string', required: false, input: false },
      dorado_funds: { type: 'number', required: false, defaultValue: 0, input: false },
    },
  },
  session: {
    modelName: 'auth.sessions',
    additionalFields: {
      impersonatedBy: { type: 'string', required: false, defaultValue: null, input: false },
    },
    ...sessionLifetime,
  },
  account: { modelName: 'auth.account' },
  verification: { modelName: 'auth.verification' },
  advanced: { database: { generateId: false }, ...advancedCookieOptions() },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => fillMissingRole(user),
        after: async (user) => assignNewCustomer(user.id, Boolean(user.isAnonymous)),
      },
    },
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID as string,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
    },
  },

  trustedOrigins: [process.env.FRONTEND_URL as string],
  plugins: [
    phoneNumber({
      otpLength: rules.OTP_LENGTH,
      expiresIn: rules.OTP_EXPIRES_SECONDS,
      allowedAttempts: rules.PLUGIN_ALLOWED_ATTEMPTS,
      phoneNumberValidator: (value: string) => rules.isUsPhone(value),
      sendOTP: async ({ phoneNumber: to, code }) => {
        await sms.send(
          to,
          `${code} is your Dorado Metals code. It expires in ` +
            `${rules.OTP_EXPIRES_SECONDS / 60} minutes.`
        )
      },
      signUpOnVerification: {
        getTempEmail: (value: string) => rules.temporaryEmailFor(value),
      },
      schema: {
        user: {
          fields: {
            phoneNumber: 'phone_number',
            phoneNumberVerified: 'phone_number_verified',
          },
        },
      },
    }),

    emailOTP({
      otpLength: rules.OTP_LENGTH,
      expiresIn: rules.OTP_EXPIRES_SECONDS,
      allowedAttempts: rules.PLUGIN_ALLOWED_ATTEMPTS,
      disableSignUp: false,
      sendVerificationOTP: async ({ email, otp }) => {
        await sendSignInCode({
          order_id: null,
          user_id: null,
          email,
          name: null,
          code: otp,
          expires_in_minutes: rules.OTP_EXPIRES_SECONDS / 60,
        })
      },
    }),

    // The plugin's own endpoints (impersonate, set-role, ban) are owner-only
    // (ruling 155); its default adminRoles is ['admin'], a role no one holds
    // after migration 311.
    admin({
      roles: { user: userAc, verified_user: userAc, employee: userAc, owner: adminAc },
      adminRoles: ['owner'],
    }),

    anonymous({
      emailDomainName: 'anonymous.dorado.invalid',

      onLinkAccount: async ({ anonymousUser, newUser }) => {
        await adoptAnonymousCheckoutQuietly(anonymousUser.user.id, newUser.user.id)
      },

      disableDeleteAnonymousUser: true,
    }),

    withoutAnonymousCustomers(
      stripePlugin({
        stripeClient,
        stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET as string,
        createCustomerOnSignUp: true,
      })
    ),
  ],
})
