// Verifies safe locale-aware decimal parsing used by mobile load entry controls.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseLocalizedDecimal } from '../src/security/input-validation.ts'

describe('parseLocalizedDecimal', () => {
  // Accepts comma and point decimal separators without transforming values during text entry.
  it('parses decimal comma and point values', () => {
    assert.equal(parseLocalizedDecimal('82,5'), 82.5)
    assert.equal(parseLocalizedDecimal('82.5'), 82.5)
    assert.equal(parseLocalizedDecimal(',5'), 0.5)
  })

  // Rejects grouping symbols, signs, and non-finite numeric strings.
  it('rejects ambiguous or unsafe numeric syntax', () => {
    assert.equal(parseLocalizedDecimal('1,234.5'), null)
    assert.equal(parseLocalizedDecimal('Infinity'), null)
    assert.equal(parseLocalizedDecimal('-2'), null)
    assert.equal(parseLocalizedDecimal(''), null)
  })
})
