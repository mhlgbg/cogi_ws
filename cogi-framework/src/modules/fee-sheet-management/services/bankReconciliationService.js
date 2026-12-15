import api from '../../../api/axios'

export async function previewBankStatement(file, paymentProfileId = null) {
  const formData = new FormData()
  formData.append('file', file)
  if (paymentProfileId) formData.append('paymentProfileId', String(paymentProfileId))
  const response = await api.post('/bank-reconciliation/preview', formData)
  return response?.data?.data || null
}

export async function saveBankStatementPreview(previewToken, paymentProfileId) {
  const response = await api.post('/bank-reconciliation/save', { data: { previewToken, paymentProfileId } })
  return response?.data?.data || null
}

export async function getPendingBankStatements(params = {}) {
  const response = await api.get('/bank-reconciliation/pending', { params })
  return response?.data || { rows: [], pagination: { page: 1, pageSize: 50, total: 0 } }
}

export async function getBankStatementBatches(params = {}) {
  const response = await api.get('/bank-reconciliation/batches', { params })
  return response?.data || { rows: [], pagination: { page: 1, pageSize: 20, total: 0 } }
}

export async function getBankStatementBatchDetail(id) {
  const response = await api.get(`/bank-reconciliation/batches/${id}`)
  return response?.data?.data || null
}

export async function downloadBankStatementFile(id) {
  const response = await api.get(`/bank-reconciliation/batches/${id}/download`, { responseType: 'blob' })
  const disposition = String(response.headers?.['content-disposition'] || '')
  const match = disposition.match(/filename="?([^";]+)"?/i)
  return { blob: response.data, fileName: match?.[1] || 'bank-statement.xlsx' }
}

export async function updateBankStatementSelection(ids, selected) {
  await api.put('/bank-reconciliation/selection', { data: { ids, selected } })
}

export async function confirmBankStatements(ids) {
  const response = await api.post('/bank-reconciliation/confirm', { data: { ids } })
  return response?.data?.data || null
}

export async function markBankStatementNotFee(id, reason) {
  await api.post(`/bank-reconciliation/transactions/${id}/not-fee`, { data: { reason } })
}

export async function linkBankStatementPayment(id, paymentId) {
  const response = await api.post(`/bank-reconciliation/transactions/${id}/link-payment`, { data: { paymentId } })
  return response?.data?.data || null
}

export async function processBankStatementManually(id, payload) {
  const response = await api.post(`/bank-reconciliation/transactions/${id}/process-manual`, { data: payload })
  return response?.data?.data || null
}

export async function recheckBankStatement(id) {
  const response = await api.post(`/bank-reconciliation/transactions/${id}/recheck`, {})
  return response?.data?.data || null
}

export async function restoreBankStatement(id) {
  await api.post(`/bank-reconciliation/transactions/${id}/restore`, {})
}
