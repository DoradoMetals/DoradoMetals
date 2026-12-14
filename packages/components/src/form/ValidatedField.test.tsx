import { describe, expect, it } from 'vitest'
import { render, fireEvent, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as React from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'

import { ValidatedField } from './ValidatedField'
import { expectNoAxeViolations } from '../test/axe'
import { expectNotAllowedEverywhere } from '../test/disabledClasses'

type Values = { email: string }

function EmailHarness({
  formRef,
}: {
  formRef: React.MutableRefObject<UseFormReturn<Values> | null>
}) {
  const form = useForm<Values>({ defaultValues: { email: '' } })
  formRef.current = form
  return <ValidatedField control={form.control} name="email" label="Email" type="email" />
}

function PasswordHarness({ disabled = false }: { disabled?: boolean }) {
  const form = useForm<{ password: string }>({ defaultValues: { password: '' } })
  return (
    <ValidatedField
      control={form.control}
      name="password"
      label="Password"
      type="password"
      showPasswordButton
      disabled={disabled}
    />
  )
}

describe('ValidatedField', () => {
  it('label reaches the input, and axe finds nothing', async () => {
    const formRef: React.MutableRefObject<UseFormReturn<Values> | null> = { current: null }
    const { getByLabelText, container } = render(<EmailHarness formRef={formRef} />)
    expect(getByLabelText('Email')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('an error paints the field only once it has been touched', () => {
    const formRef: React.MutableRefObject<UseFormReturn<Values> | null> = { current: null }
    const { getByLabelText, queryByText } = render(<EmailHarness formRef={formRef} />)
    const input = getByLabelText('Email') as HTMLInputElement

    act(() => {
      formRef.current!.setError('email', { type: 'manual', message: 'Required' })
    })
    expect(input.getAttribute('aria-invalid')).not.toBe('true')
    expect(queryByText('Required')).toBeNull()

    fireEvent.blur(input)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(queryByText('Required')).toBeTruthy()
  })

  it('the password toggle reveals the value and relabels itself', async () => {
    const { getByRole, getByLabelText, container } = render(<PasswordHarness />)
    const input = getByLabelText('Password') as HTMLInputElement
    expect(input.type).toBe('password')
    const toggle = getByRole('button', { name: 'Show password' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(toggle)
    expect(input.type).toBe('text')
    expect(getByRole('button', { name: 'Hide password' }).getAttribute('aria-pressed')).toBe('true')
    await expectNoAxeViolations(container)
  })
})

// docs/waves/disabled-cursor.md: a disabled control does nothing. The Show password button sits in
// the Input's trailing slot, where the slot hides it from the pointer while the field is disabled.
// The pointer is not the keyboard: the button stayed in the tab order, and Enter showed the value of
// a field that is disabled. It takes `disabled` with the field.
describe('a disabled ValidatedField of the password kind', () => {
  it('disables its Show password button', () => {
    const { getByRole } = render(<PasswordHarness disabled />)
    expect(getByRole('button', { name: 'Show password' })).toHaveProperty('disabled', true)
  })

  it('the keyboard reaches no part of it, and the value stays hidden', async () => {
    const user = userEvent.setup()
    const { getByLabelText, queryByRole } = render(<PasswordHarness disabled />)
    await user.tab()
    await user.keyboard('{Enter}{ }')
    expect(document.activeElement).toBe(document.body)
    expect((getByLabelText('Password') as HTMLInputElement).type).toBe('password')
    expect(queryByRole('button', { name: 'Hide password' })).toBeNull()
  })

  it('a pointer over the field or its Show password button shows not-allowed', () => {
    const { getByLabelText } = render(<PasswordHarness disabled />)
    expectNotAllowedEverywhere(getByLabelText('Password').parentElement!, 'disabled password field')
  })

  it('an enabled one keeps its Show password button in the tab order', async () => {
    const user = userEvent.setup()
    const { getByRole } = render(<PasswordHarness />)
    await user.tab()
    await user.tab()
    expect(document.activeElement).toBe(getByRole('button', { name: 'Show password' }))
  })
})
