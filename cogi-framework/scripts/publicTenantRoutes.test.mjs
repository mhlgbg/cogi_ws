import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isPublicTenantRoute,
  stripTenantPathPrefix,
} from '../src/utils/publicTenantRoutes.js'

test('normalizes tenant paths before checking public routes', () => {
  assert.equal(stripTenantPathPrefix('/t/dhcd/community/?tab=one#top'), '/community')
  assert.equal(stripTenantPathPrefix('/login?redirect=%2Fdashboard'), '/login')
  assert.equal(stripTenantPathPrefix('/t/dhcd'), '/')
})

test('accepts published root and tenant-prefixed public routes', () => {
  const publicPaths = [
    '/',
    '/login',
    '/forgot-password',
    '/reset-password',
    '/activate',
    '/set-password',
    '/community',
    '/community/public',
    '/fee-lookup/CLASS-1',
    '/fee-lookup/CLASS-1/learner/LEARNER-1',
    '/dang-ky-tuyen-sinh/CAMPAIGN-1',
    '/dang-ky-tuyen-sinh-v1/CAMPAIGN-1/nguoi-khai',
    '/join/verify',
    '/campaign/CAMPAIGN-1/test',
    '/assessment-runner/ATTEMPT-1/result',
    '/t/dhcd/login',
    '/t/dhcd/community',
    '/t/dhcd/fee-lookup/CLASS-1',
    '/t/dhcd/dang-ky-tuyen-sinh-v1/CAMPAIGN-1/ho-so',
    '/t/dhcd/campaign/CAMPAIGN-1/result',
  ]

  publicPaths.forEach((path) => {
    assert.equal(isPublicTenantRoute(path), true, path)
  })
})

test('does not classify protected routes as public', () => {
  [
    '/dashboard',
    '/classes',
    '/platform',
    '/choose-tenant',
    '/t/dhcd/dashboard',
    '/t/dhcd/classes',
    '/admission/candidate-exams/1/exam-card',
    '/lucky-wheels/1/presentation',
  ].forEach((path) => {
    assert.equal(isPublicTenantRoute(path), false, path)
  })
})
