import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyTenantResolutionError,
  createTenantResolutionTracker,
} from '../src/utils/tenantResolution.js'

test('same-key request can be reused while it is active', () => {
  const tracker = createTenantResolutionTracker()
  const request = tracker.begin('dhcd')

  assert.equal(tracker.canReuse(request), true)
  assert.equal(tracker.isCurrent(request), true)
  assert.equal(tracker.finish(request), true)
  assert.equal(tracker.isCurrent(request), false)
})

test('new tenant request makes the previous request stale', () => {
  const tracker = createTenantResolutionTracker()
  const first = tracker.begin('tenant-a')
  const second = tracker.begin('tenant-b')

  assert.equal(tracker.isCurrent(first), false)
  assert.equal(tracker.isCurrent(second), true)
  assert.equal(tracker.finish(first), false)
  assert.equal(tracker.isCurrent(second), true)
  assert.equal(tracker.finish(second), true)
})

test('invalidation protects against logout and stale completion', () => {
  const tracker = createTenantResolutionTracker()
  const request = tracker.begin('')
  const generation = tracker.generation

  tracker.invalidate()

  assert.equal(tracker.generation, generation + 1)
  assert.equal(tracker.isCurrent(request), false)
  assert.equal(tracker.canReuse(request), false)
  assert.equal(tracker.finish(request), false)
})

test('a later request remains active after an older request finishes', () => {
  const tracker = createTenantResolutionTracker()
  const first = tracker.begin('')
  const second = tracker.begin('dhcd')

  tracker.finish(first)

  assert.equal(tracker.isCurrent(second), true)
  assert.equal(tracker.finish(second), true)
})

test('classifies tenant resolution failure outcomes', () => {
  assert.equal(classifyTenantResolutionError({ response: { status: 404 } }), 'tenant_not_found')
  assert.equal(classifyTenantResolutionError({ response: { status: 403 } }), 'tenant_access_denied')
  assert.equal(classifyTenantResolutionError({ response: { status: 500 } }), 'system')
  assert.equal(classifyTenantResolutionError(new Error('network')), 'network')
  assert.equal(classifyTenantResolutionError({ code: 'ERR_CANCELED' }), 'canceled')
})
