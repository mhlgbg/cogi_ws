let sessionGeneration = 0
let currentToken = ''
let invalidSessionVerifier = null
let verificationInFlight = null

export function beginSession(token) {
  const nextToken = String(token || '').trim()
  if (nextToken !== currentToken) {
    sessionGeneration += 1
    currentToken = nextToken
    verificationInFlight = null
  }
  return sessionGeneration
}

export function endSessionGeneration() {
  sessionGeneration += 1
  currentToken = ''
  verificationInFlight = null
}

export function getSessionGeneration() {
  return sessionGeneration
}

export function isCurrentSessionToken(token) {
  return Boolean(currentToken) && String(token || '').trim() === currentToken
}

export function setInvalidSessionVerifier(verifier) {
  invalidSessionVerifier = typeof verifier === 'function' ? verifier : null
}

export function clearInvalidSessionVerifier() {
  invalidSessionVerifier = null
}

export function startSessionVerification(token, task) {
  if (!isCurrentSessionToken(token)) return null
  if (verificationInFlight) return verificationInFlight

  verificationInFlight = Promise.resolve()
    .then(() => task())
    .finally(() => {
      verificationInFlight = null
    })

  return verificationInFlight
}

export function requestUnauthorizedVerification(token) {
  if (!isCurrentSessionToken(token)) return false
  if (!invalidSessionVerifier) return false

  if (verificationInFlight) {
    return true
  }

  Promise.resolve(invalidSessionVerifier({
    token,
    generation: sessionGeneration,
  })).catch(() => {})

  return true
}
