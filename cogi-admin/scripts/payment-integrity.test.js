'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  normalizeExternalRef,
  normalizeBankCode,
  normalizeAccountNumber,
  buildIdempotencyFingerprint,
  assertEditablePaymentFields,
  deriveAllocationStatus,
} = require('../src/api/payment/services/payment-integrity')

test('normalizes external references without removing meaningful characters', () => {
  assert.equal(normalizeExternalRef('  ft- 001 / 2026  '), 'FT- 001 / 2026')
})

test('normalizes bank code and preserves leading account zeroes', () => {
  assert.equal(normalizeBankCode(' tech '), 'TECH')
  assert.equal(normalizeAccountNumber(' 0011-2244 88 '), '0011224488')
})

test('idempotency fingerprint is stable for the same payload', () => {
  const payload = { amount: 990000, learnerId: 42 }
  assert.equal(buildIdempotencyFingerprint(payload), buildIdempotencyFingerprint({ amount: 990000, learnerId: 42 }))
})

test('payment edit allow-list rejects financial and identity fields', () => {
  assert.doesNotThrow(() => assertEditablePaymentFields({ paymentDate: '2026-12-15', reason: 'wrong date' }))
  assert.throws(
    () => assertEditablePaymentFields({ amount: 1000, learnerId: 12, reason: 'invalid attempt' }),
    (error) => error.code === 'PAYMENT_INFO_UNKNOWN_FIELDS',
  )
})

test('allocation status is derived from active allocation amount', () => {
  assert.equal(deriveAllocationStatus(1000, 0), 'unallocated')
  assert.equal(deriveAllocationStatus(1000, 400), 'partial')
  assert.equal(deriveAllocationStatus(1000, 1000), 'allocated')
  assert.equal(deriveAllocationStatus(1000, 1000, 'cancelled'), 'cancelled')
})
