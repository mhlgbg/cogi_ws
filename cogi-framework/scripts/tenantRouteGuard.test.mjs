import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveTenantRouteGuard } from '../src/utils/tenantRouteGuard.js'

test('protected unauthenticated route redirects without waiting for tenant resolution', () => {
  assert.equal(resolveTenantRouteGuard({
    requireAuth: true,
    authStatus: 'unauthenticated',
    isChecking: false,
    isAuthenticated: false,
  }), 'redirect-login')
})

test('authentication verification has priority over tenant resolution', () => {
  assert.equal(resolveTenantRouteGuard({
    requireAuth: true,
    authStatus: 'checking',
    isChecking: false,
    isAuthenticated: false,
  }), 'checking-auth')
})

test('public routes resolve tenant regardless of authentication', () => {
  assert.equal(resolveTenantRouteGuard({
    requireAuth: false,
    authStatus: 'unauthenticated',
    isChecking: false,
    isAuthenticated: false,
  }), 'resolve-tenant')
})

test('authenticated routes continue to tenant resolution', () => {
  assert.equal(resolveTenantRouteGuard({
    requireAuth: true,
    authStatus: 'authenticated',
    isChecking: false,
    isAuthenticated: true,
  }), 'resolve-tenant')
})
