import test from 'node:test'
import assert from 'node:assert/strict'
import {
  beginSession,
  endSessionGeneration,
  isCurrentSessionToken,
  startSessionVerification,
  requestUnauthorizedVerification,
  setInvalidSessionVerifier,
} from '../src/authSession.js'

test('shares verification for concurrent requests in the same session', async () => {
  beginSession('token-a')
  let calls = 0
  let resolveTask

  const task = new Promise((resolve) => {
    resolveTask = resolve
  })
  const first = startSessionVerification('token-a', () => {
    calls += 1
    return task
  })
  const second = startSessionVerification('token-a', () => {
    calls += 1
    return task
  })

  assert.equal(first, second)
  resolveTask(true)
  await Promise.all([first, second])
  assert.equal(calls, 1)
})

test('old session cannot trigger or verify against new session', async () => {
  beginSession('token-old')
  let verifierCalls = 0
  setInvalidSessionVerifier(async () => {
    verifierCalls += 1
    return true
  })

  assert.equal(requestUnauthorizedVerification('token-old'), true)
  assert.equal(isCurrentSessionToken('token-old'), true)

  endSessionGeneration()
  beginSession('token-new')

  assert.equal(requestUnauthorizedVerification('token-old'), false)
  assert.equal(isCurrentSessionToken('token-new'), true)
  assert.equal(isCurrentSessionToken('token-old'), false)
  assert.equal(verifierCalls, 1)
})
