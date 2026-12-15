const crypto = require('node:crypto')

function text(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

function normalizeExternalRef(value) {
  return text(value).normalize('NFKC').replace(/\s+/g, ' ').trim().toUpperCase()
}

function normalizeBankCode(value) {
  return text(value).normalize('NFKC').replace(/\s+/g, '').trim().toUpperCase()
}

function normalizeAccountNumber(value) {
  return text(value).normalize('NFKC').replace(/[\s-]/g, '').trim()
}

function buildIdempotencyFingerprint(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

function assertEditablePaymentFields(payload) {
  const allowed = new Set(['paymentDate', 'method', 'receivedPaymentProfileId', 'externalRef', 'transferContent', 'note', 'reason'])
  const unknown = Object.keys(payload || {}).filter((key) => !allowed.has(key))
  if (unknown.length) {
    const error = new Error('Payload contains fields that cannot be edited')
    error.status = 400
    error.code = 'PAYMENT_INFO_UNKNOWN_FIELDS'
    error.details = { fields: unknown }
    throw error
  }
}

function deriveAllocationStatus(amount, allocatedAmount, status = '') {
  if (status === 'cancelled') return 'cancelled'
  const total = Number(amount || 0)
  const allocated = Number(allocatedAmount || 0)
  if (allocated <= 0) return 'unallocated'
  return allocated >= total ? 'allocated' : 'partial'
}

module.exports = {
  normalizeExternalRef,
  normalizeBankCode,
  normalizeAccountNumber,
  buildIdempotencyFingerprint,
  assertEditablePaymentFields,
  deriveAllocationStatus,
}
