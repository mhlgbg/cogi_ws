import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeInternalRedirect } from '../src/utils/internalRedirect.js'

test('accepts internal paths with query and hash', () => {
  assert.equal(
    normalizeInternalRedirect('/tenant/page?tab=one#section'),
    '/tenant/page?tab=one#section',
  )
})

test('rejects external, protocol-relative and scheme URLs', () => {
  assert.equal(normalizeInternalRedirect('https://evil.example/page'), '')
  assert.equal(normalizeInternalRedirect('//evil.example/page'), '')
  assert.equal(normalizeInternalRedirect('javascript:alert(1)'), '')
  assert.equal(normalizeInternalRedirect('http:%2f%2fevil.example'), '')
})

test('rejects encoded external variants and backslashes', () => {
  assert.equal(normalizeInternalRedirect('%2F%2Fevil.example%2Fpage'), '')
  assert.equal(normalizeInternalRedirect('/%5cevil.example/page'), '')
  assert.equal(normalizeInternalRedirect('/safe%0d%0aLocation:%20evil.example'), '')
  assert.equal(normalizeInternalRedirect('/safe\\evil.example'), '')
})
