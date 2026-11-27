import api from '../../../api/axios'

function unwrap(payload) {
  if (payload?.data !== undefined) return payload.data
  return payload
}

export async function listLearnerExamSessions() {
  const response = await api.get('/learner/exam-sessions')
  const payload = response?.data || {}
  return {
    data: Array.isArray(payload?.data) ? payload.data : [],
    meta: payload?.meta || null,
  }
}

export async function getLearnerExamSession(sessionId) {
  const response = await api.get(`/learner/exam-sessions/${sessionId}`)
  return unwrap(response.data)
}

export async function enterLearnerExamSession(sessionId) {
  const response = await api.post(`/learner/exam-sessions/${sessionId}/enter`)
  return unwrap(response.data)
}
