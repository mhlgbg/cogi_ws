import api from '../../../api/axios'

function unwrap(payload) {
  return payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
}

export async function listVoteCampaigns(params = {}) {
  const res = await api.get('/vote/campaigns', { params })
  return unwrap(res.data)
}

export async function listMyVoteCampaigns(params = {}) {
  const res = await api.get('/vote/my-campaigns', { params })
  return unwrap(res.data)
}

export async function createVoteCampaign(payload) {
  const res = await api.post('/vote/campaigns', payload)
  return unwrap(res.data)
}

export async function getVoteCampaignDetail(id) {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(id)}`)
  return unwrap(res.data)
}

export async function getVoteCampaignPreview(id) {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(id)}/preview`)
  return unwrap(res.data)
}

export async function updateVoteCampaign(id, payload) {
  const res = await api.put(`/vote/campaigns/${encodeURIComponent(id)}`, payload)
  return unwrap(res.data)
}

export async function openVoteCampaign(id) {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(id)}/open`)
  return unwrap(res.data)
}

export async function closeVoteCampaign(id) {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(id)}/close`)
  return unwrap(res.data)
}

export async function addVoteOption(campaignId, payload) {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(campaignId)}/options`, payload)
  return unwrap(res.data)
}

export async function addVoteCategory(campaignId, payload) {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(campaignId)}/categories`, payload)
  return unwrap(res.data)
}

export async function updateVoteCategory(campaignId, categoryId, payload) {
  const res = await api.put(`/vote/campaigns/${encodeURIComponent(campaignId)}/categories/${encodeURIComponent(categoryId)}`, payload)
  return unwrap(res.data)
}

export async function deleteVoteCategory(campaignId, categoryId) {
  const res = await api.delete(`/vote/campaigns/${encodeURIComponent(campaignId)}/categories/${encodeURIComponent(categoryId)}`)
  return unwrap(res.data)
}

export async function updateVoteOption(campaignId, optionId, payload) {
  const res = await api.put(`/vote/campaigns/${encodeURIComponent(campaignId)}/options/${encodeURIComponent(optionId)}`, payload)
  return unwrap(res.data)
}

export async function deleteVoteOption(campaignId, optionId) {
  const res = await api.delete(`/vote/campaigns/${encodeURIComponent(campaignId)}/options/${encodeURIComponent(optionId)}`)
  return unwrap(res.data)
}

export async function addVoteParticipant(campaignId, userId) {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(campaignId)}/participants`, { userId })
  return unwrap(res.data)
}

export async function removeVoteParticipant(campaignId, participantId) {
  const res = await api.delete(`/vote/campaigns/${encodeURIComponent(campaignId)}/participants/${encodeURIComponent(participantId)}`)
  return unwrap(res.data)
}

export async function getVoteSubmitContext(campaignId) {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(campaignId)}/submit-context`)
  return unwrap(res.data)
}

export async function getVoteParticipantView(campaignId) {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(campaignId)}/participant-view`)
  return unwrap(res.data)
}

export async function getVoteOwnDraft(campaignId) {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(campaignId)}/draft`)
  return unwrap(res.data)
}

export async function saveVoteOwnDraft(campaignId, payload) {
  const res = await api.put(`/vote/campaigns/${encodeURIComponent(campaignId)}/draft`, payload)
  return unwrap(res.data)
}

export async function submitVote(campaignId, payload) {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(campaignId)}/submit`, payload)
  return unwrap(res.data)
}

export async function getVoteTenantUsers(campaignId, search = '') {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(campaignId)}/tenant-users`, { params: { search } })
  return unwrap(res.data)
}

export async function addVoteManager(campaignId, userId) {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(campaignId)}/managers`, { userId })
  return unwrap(res.data)
}

export async function removeVoteManager(campaignId, userId) {
  const res = await api.delete(`/vote/campaigns/${encodeURIComponent(campaignId)}/managers/${encodeURIComponent(userId)}`)
  return unwrap(res.data)
}

export async function listVoteBallots(campaignId) {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(campaignId)}/ballots`)
  return unwrap(res.data)
}

export async function invalidateVoteBallot(campaignId, ballotId, reason) {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(campaignId)}/ballots/${encodeURIComponent(ballotId)}/invalidate`, { reason })
  return unwrap(res.data)
}

export async function grantVoteRetry(campaignId, userId, reason) {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(campaignId)}/retry-grants`, { userId, reason })
  return unwrap(res.data)
}

export async function revokeVoteRetry(campaignId, grantId, reason = '') {
  const res = await api.post(`/vote/campaigns/${encodeURIComponent(campaignId)}/retry-grants/${encodeURIComponent(grantId)}/revoke`, { reason })
  return unwrap(res.data)
}

export async function getVoteResults(campaignId) {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(campaignId)}/results`)
  return unwrap(res.data)
}

export async function getVoteAuditLogs(campaignId) {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(campaignId)}/audit-logs`)
  return unwrap(res.data)
}

export async function exportVoteCampaign(campaignId) {
  const res = await api.get(`/vote/campaigns/${encodeURIComponent(campaignId)}/export`, { responseType: 'blob' })
  return res.data
}
