import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_FEE_LOOKUP_VIEW_MODE,
  FEE_LOOKUP_VIEW_MODE_KEY,
  buildFeeLookupDetailPath,
  filterFeeLookupLearners,
  readFeeLookupViewMode,
  saveFeeLookupViewMode,
} from '../src/modules/fee-sheet-management/utils/feeLookupViewMode.js'

test('defaults to grid when no valid saved preference exists', () => {
  const storage = {
    getItem() {
      return null
    },
  }

  assert.equal(readFeeLookupViewMode(storage), DEFAULT_FEE_LOOKUP_VIEW_MODE)
  assert.equal(DEFAULT_FEE_LOOKUP_VIEW_MODE, 'grid')
})

test('uses valid saved preference and persists new selections', () => {
  let savedValue = 'list'
  const storage = {
    getItem(key) {
      assert.equal(key, FEE_LOOKUP_VIEW_MODE_KEY)
      return savedValue
    },
    setItem(key, value) {
      assert.equal(key, FEE_LOOKUP_VIEW_MODE_KEY)
      savedValue = value
    },
  }

  assert.equal(readFeeLookupViewMode(storage), 'list')
  assert.equal(saveFeeLookupViewMode(storage, 'grid'), true)
  assert.equal(savedValue, 'grid')
})

test('falls back to grid when storage throws or saved value is invalid', () => {
  assert.equal(readFeeLookupViewMode({
    getItem() {
      return 'cards'
    },
  }), 'grid')
  assert.equal(readFeeLookupViewMode({
    getItem() {
      throw new Error('storage blocked')
    },
  }), 'grid')
  assert.equal(saveFeeLookupViewMode({
    setItem() {
      throw new Error('storage blocked')
    },
  }, 'list'), false)
})

test('rejects unsupported modes without writing storage', () => {
  let writes = 0
  const storage = {
    setItem() {
      writes += 1
    },
  }

  assert.equal(saveFeeLookupViewMode(storage, 'table'), false)
  assert.equal(writes, 0)
})

test('search is shared across learner name and code fields', () => {
  const learners = [
    { code: 'HS001', fullName: 'Nguyễn An' },
    { code: 'HS002', fullName: 'Trần Bình' },
  ]

  assert.deepEqual(filterFeeLookupLearners(learners, 'nguyễn'), [learners[0]])
  assert.deepEqual(filterFeeLookupLearners(learners, 'hs002'), [learners[1]])
  assert.deepEqual(filterFeeLookupLearners(learners, '  '), learners)
})

test('detail path preserves learner code and access token', () => {
  assert.equal(
    buildFeeLookupDetailPath('HS 001', 'token/a+b'),
    'learner/HS%20001?accessToken=token%2Fa%2Bb',
  )
  assert.equal(buildFeeLookupDetailPath('HS002'), 'learner/HS002')
})
