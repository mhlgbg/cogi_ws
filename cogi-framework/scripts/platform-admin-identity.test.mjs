import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeVerifiedAuthUser, resolvePlatformAdminFlag } from '../src/auth/platformAdminIdentity.js'

test('mergeVerifiedAuthUser keeps false from backend and clears stale true', () => {
  const currentUser = { id: 1, username: 'admin', isPlatformAdmin: true }
  const backendUser = { id: 1, username: 'admin', isPlatformAdmin: false }
  const merged = mergeVerifiedAuthUser(currentUser, backendUser)
  assert.equal(merged.isPlatformAdmin, false)
})

test('mergeVerifiedAuthUser treats missing flag as false-safe', () => {
  const currentUser = { id: 1, username: 'admin', isPlatformAdmin: true }
  const backendUser = { id: 1, username: 'admin' }
  const merged = mergeVerifiedAuthUser(currentUser, backendUser)
  assert.equal(merged.isPlatformAdmin, false)
})

test('resolvePlatformAdminFlag accepts only explicit true and never tenant admin role text', () => {
  assert.equal(resolvePlatformAdminFlag({ user: { isPlatformAdmin: true } }), true)
  assert.equal(resolvePlatformAdminFlag({ user: { isPlatformAdmin: false } }), false)
  assert.equal(resolvePlatformAdminFlag({ user: { isPlatformAdmin: 'tenant-admin' } }), false)
  assert.equal(resolvePlatformAdminFlag({ tenantContext: { user: { isPlatformAdmin: true } } }), true)
})
