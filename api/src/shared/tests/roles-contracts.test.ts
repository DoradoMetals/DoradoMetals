import { test } from 'vitest'
import assert from 'node:assert/strict'
import * as contracts from '@dorado/contracts'

// Ruling 155, group 7: Role, AssignmentRule and AssignmentRuleMember are
// composed from generated row schemas (lint:contracts-derived stays green).

const C = contracts as unknown as Record<string, any>

const SHAPE_KEYS = (name: string): string[] => {
  const schema = C[name]
  assert.ok(schema, `@dorado/contracts does not export ${name}`)
  return Object.keys(schema.shape ?? {})
}

test('Role is user < verified_user < employee < owner, and admin is gone', () => {
  assert.ok(C.Role, '@dorado/contracts does not export Role')
  assert.deepEqual([...C.Role.options], ['user', 'verified_user', 'employee', 'owner'])
  assert.equal(C.Role.safeParse('admin').success, false)
  assert.equal(C.Role.safeParse('owner').success, true)
})

test('AssignmentRule carries subject_kind, strategy and enabled, and fences both enums', () => {
  const keys = SHAPE_KEYS('AssignmentRule')
  for (const key of ['id', 'subject_kind', 'strategy', 'enabled']) {
    assert.ok(keys.includes(key), `AssignmentRule has no ${key}`)
  }
  const { subject_kind, strategy } = C.AssignmentRule.shape
  for (const kind of ['lead', 'order', 'customer']) {
    assert.equal(subject_kind.safeParse(kind).success, true, kind)
  }
  assert.equal(subject_kind.safeParse('refining_order').success, false)
  for (const s of ['round_robin', 'least_open', 'fixed']) {
    assert.equal(strategy.safeParse(s).success, true, s)
  }
  assert.equal(strategy.safeParse('random').success, false)
})

test('AssignmentRuleMember carries rule_id, employee_user_id and weight', () => {
  const keys = SHAPE_KEYS('AssignmentRuleMember')
  for (const key of ['rule_id', 'employee_user_id', 'weight']) {
    assert.ok(keys.includes(key), `AssignmentRuleMember has no ${key}`)
  }
})

test('the Assignment row gains order_id, refining_order_id and rule_id, all nullable', () => {
  const keys = SHAPE_KEYS('Assignment')
  for (const key of ['order_id', 'refining_order_id', 'rule_id']) {
    assert.ok(keys.includes(key), `Assignment has no ${key}`)
    assert.equal(C.Assignment.shape[key].safeParse(null).success, true, `${key} is not nullable`)
  }
})

test('the rule write shapes are derived and strict, with no audit keys', () => {
  for (const name of ['AssignmentRulePatch', 'AssignmentRuleMemberPatch']) {
    assert.ok(C[name], `@dorado/contracts does not export ${name}`)
    const keys = Object.keys(C[name].shape ?? {})
    for (const audit of ['created_at', 'updated_at', 'created_by_id', 'updated_by_id']) {
      assert.ok(!keys.includes(audit), `${name} takes the audit column ${audit}`)
    }
  }
})
