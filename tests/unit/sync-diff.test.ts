import { describe, expect, test } from 'bun:test'
import {
  ALLOWED_SYNC_FIELDS,
  compareStageField,
  compareTextField,
} from '@/lib/genius/sync-diff'

describe('Genius sync-diff helpers', () => {
  test('ALLOWED_SYNC_FIELDS covers all selective sync fields', () => {
    expect(ALLOWED_SYNC_FIELDS.has('clientOrg')).toBe(true)
    expect(ALLOWED_SYNC_FIELDS.has('stage')).toBe(true)
    expect(ALLOWED_SYNC_FIELDS.has('owner')).toBe(true)
    expect(ALLOWED_SYNC_FIELDS.has('dueDate')).toBe(true)
  })

  test('compareTextField returns null when local and remote match or remote is empty', () => {
    expect(compareTextField('owner', 'Alice', 'Alice')).toBeNull()
    expect(compareTextField('owner', 'Alice', '  ')).toBeNull()
  })

  test('compareTextField marks empty local value as non-conflicting fill', () => {
    const diff = compareTextField('clientOrg', '', 'BioPharma Inc.')
    expect(diff).not.toBeNull()
    expect(diff?.kind).toBe('fill')
    expect(diff?.defaultApply).toBe(true)
    expect(diff?.remoteValue).toBe('BioPharma Inc.')
  })

  test('compareTextField flags conflict when local and remote both have distinct values', () => {
    const diff = compareTextField('owner', '张三', '李四')
    expect(diff).not.toBeNull()
    expect(diff?.kind).toBe('conflict')
    expect(diff?.defaultApply).toBe(false)
    expect(diff?.localValue).toBe('张三')
    expect(diff?.remoteValue).toBe('李四')
  })

  test('compareStageField allows forward progression without conflict and flags rollback as conflict', () => {
    const forward = compareStageField('expression', 'purification')
    expect(forward).not.toBeNull()
    expect(forward?.kind).toBe('advance')
    expect(forward?.defaultApply).toBe(true)

    const rollback = compareStageField('structure_solved', 'expression')
    expect(rollback).not.toBeNull()
    expect(rollback?.kind).toBe('conflict')
    expect(rollback?.defaultApply).toBe(false)

    expect(compareStageField('delivered', 'delivered')).toBeNull()
  })
})
