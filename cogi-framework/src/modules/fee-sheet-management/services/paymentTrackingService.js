import api from '../../../api/axios'

function toText(value) {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}

function readFeeItemPaymentStatus(raw) {
  return toText(raw?.feeItemPaymentStatus || raw?.status) || 'unpaid'
}

function normalizePaymentRow(raw) {
  if (!raw || typeof raw !== 'object') return null

  return {
    id: raw.id,
    code: toText(raw.code),
    externalRef: toText(raw.externalRef),
    transferContent: toText(raw.transferContent),
    source: toText(raw.source) || 'manual',
    status: toText(raw.status) || 'received',
    allocationStatus: toText(raw.allocationStatus) || 'unallocated',
    recordedBy: toText(raw.recordedBy),
    recordedAt: raw.recordedAt || null,
    cancelledAt: raw.cancelledAt || null,
    cancelledBy: toText(raw.cancelledBy),
    cancellationReason: toText(raw.cancellationReason),
    receivedBankCode: toText(raw.receivedBankCode),
    receivedBankName: toText(raw.receivedBankName),
    receivedAccountNumber: toText(raw.receivedAccountNumber),
    receivedAccountHolder: toText(raw.receivedAccountHolder),
    receivedPaymentProfileId: Number(raw.receivedPaymentProfileId || 0) || null,
    editHistory: Array.isArray(raw.editHistory) ? raw.editHistory : [],
    externalRefAliases: Array.isArray(raw.externalRefAliases) ? raw.externalRefAliases : [],
    bankStatementTransactionId: Number(raw.bankStatementTransactionId || 0) || null,
    bankStatementBatchId: Number(raw.bankStatementBatchId || 0) || null,
    learner: raw.learner && typeof raw.learner === 'object'
      ? { id: raw.learner.id, name: toText(raw.learner.name) }
      : { id: null, name: '' },
    amount: Number(raw.amount || 0),
    paymentDate: raw.paymentDate || null,
    method: toText(raw.method) || 'cash',
    note: toText(raw.note),
    allocationCount: Number(raw.allocationCount || 0),
    allocatedAmount: Number(raw.allocatedAmount || 0),
    unallocatedAmount: Number(raw.unallocatedAmount || 0),
  }
}

function normalizeAllocationRow(raw) {
  if (!raw || typeof raw !== 'object') return null

  return {
    id: raw.id,
    amount: Number(raw.amount || 0),
    status: toText(raw.status) || 'active',
    allocatedAt: raw.allocatedAt || null,
    allocatedBy: toText(raw.allocatedBy),
    reversedAt: raw.reversedAt || null,
    reversedBy: toText(raw.reversedBy),
    reversalReason: toText(raw.reversalReason),
    feeItem: raw.feeItem && typeof raw.feeItem === 'object'
      ? {
          id: raw.feeItem.id,
          learnerName: toText(raw.feeItem.learnerName),
          className: toText(raw.feeItem.className),
          feeSheetName: toText(raw.feeItem.feeSheetName),
          feeItemAmount: Number(raw.feeItem.feeItemAmount || 0),
          feeItemPaidAmount: Number(raw.feeItem.feeItemPaidAmount || 0),
          feeItemRemaining: Number(raw.feeItem.feeItemRemaining || 0),
          feeItemPaymentStatus: readFeeItemPaymentStatus(raw.feeItem),
          status: readFeeItemPaymentStatus(raw.feeItem),
        }
      : null,
  }
}

function normalizePaymentDetail(raw) {
  if (!raw || typeof raw !== 'object') return null

  return {
    id: raw.id,
    code: toText(raw.code),
    externalRef: toText(raw.externalRef),
    transferContent: toText(raw.transferContent),
    source: toText(raw.source) || 'manual',
    status: toText(raw.status) || 'received',
    recordedBy: toText(raw.recordedBy),
    recordedAt: raw.recordedAt || null,
    cancelledAt: raw.cancelledAt || null,
    cancelledBy: toText(raw.cancelledBy),
    cancellationReason: toText(raw.cancellationReason),
    receivedBankCode: toText(raw.receivedBankCode),
    receivedBankName: toText(raw.receivedBankName),
    receivedAccountNumber: toText(raw.receivedAccountNumber),
    receivedAccountHolder: toText(raw.receivedAccountHolder),
    receivedPaymentProfileId: Number(raw.receivedPaymentProfileId || 0) || null,
    allocationStatus: toText(raw.allocationStatus) || 'unallocated',
    editHistory: Array.isArray(raw.editHistory) ? raw.editHistory : [],
    externalRefAliases: Array.isArray(raw.externalRefAliases) ? raw.externalRefAliases : [],
    bankStatementTransactionId: Number(raw.bankStatementTransactionId || 0) || null,
    bankStatementBatchId: Number(raw.bankStatementBatchId || 0) || null,
    learner: raw.learner && typeof raw.learner === 'object'
      ? { id: raw.learner.id, name: toText(raw.learner.name) }
      : { id: null, name: '' },
    amount: Number(raw.amount || 0),
    paymentDate: raw.paymentDate || null,
    method: toText(raw.method) || 'cash',
    note: toText(raw.note),
    allocatedAmount: Number(raw.allocatedAmount || 0),
    unallocatedAmount: Number(raw.unallocatedAmount || 0),
    allocations: (Array.isArray(raw.allocations) ? raw.allocations : []).map(normalizeAllocationRow).filter(Boolean),
  }
}

export async function getPaymentTrackingPage({ page = 1, pageSize = 20, keyword = '', method = '', dateFrom = '', dateTo = '', status = '', account = '', allocationStatus = '', source = '' } = {}) {
  const response = await api.get('/payments/tracking', {
    params: {
      page,
      pageSize,
      keyword: String(keyword || '').trim(),
      method: String(method || '').trim(),
      dateFrom: String(dateFrom || '').trim(),
      dateTo: String(dateTo || '').trim(),
      status: String(status || '').trim(),
      account: String(account || '').trim(),
      allocationStatus: String(allocationStatus || '').trim(),
      source: String(source || '').trim(),
    },
  })

  return {
    rows: (Array.isArray(response?.data?.data) ? response.data.data : []).map(normalizePaymentRow).filter(Boolean),
    pagination: response?.data?.pagination || { page: 1, pageSize, total: 0 },
    summary: response?.data?.summary || { totalAmount: 0, totalAllocated: 0, totalUnallocated: 0 },
  }
}

export async function getPaymentTrackingById(id) {
  const response = await api.get(`/payments/tracking/${id}`)
  return normalizePaymentDetail(response?.data?.data || null)
}

export async function updatePaymentInformation(id, payload) {
  await api.put(`/payments/${id}/information`, { data: payload })
  return getPaymentTrackingById(id)
}

export async function getLearnerPaymentDebt(learnerId) {
  const response = await api.get(`/payments/learners/${learnerId}/debt`)
  return response?.data?.data || null
}

export async function createManualPayment(payload) {
  const response = await api.post('/payments/manual', { data: payload })
  return response?.data?.data || null
}

export async function allocatePayment(paymentId, payload) {
  const response = await api.post(`/payments/${paymentId}/allocations`, { data: payload })
  return response?.data?.data || null
}

export async function reversePaymentAllocation(paymentId, allocationId, reason) {
  await api.post(`/payments/${paymentId}/allocations/${allocationId}/reverse`, { data: { reason } })
  return getPaymentTrackingById(paymentId)
}

export async function cancelPayment(paymentId, reason) {
  await api.post(`/payments/${paymentId}/cancel`, { data: { reason } })
  return getPaymentTrackingById(paymentId)
}

export async function getFeeCollectionConfig() {
  const response = await api.get('/fee-collection/config')
  return response?.data?.data || null
}

export async function getFeeCollectionPaymentProfiles() {
  const response = await api.get('/fee-collection/payment-profiles')
  return Array.isArray(response?.data?.data) ? response.data.data : []
}

export async function updateFeeCollectionConfig(payload) {
  const response = await api.put('/fee-collection/config', { data: payload })
  return response?.data?.data || null
}

export async function getReceivedPaymentProfiles() {
  const response = await api.get('/payments/received-payment-profiles')
  return Array.isArray(response?.data?.data) ? response.data.data : []
}