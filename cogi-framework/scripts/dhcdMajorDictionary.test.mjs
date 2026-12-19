import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildMajorNameMap,
  normalizeMajorDictionary,
  normalizeMajorCode,
  validateMajorCode,
  validateMajorName,
} from '../src/modules/survey-analysis/utils/dhcdMajorDictionary.js'
import { parseDhcdStudentCode } from '../src/modules/survey-analysis/services/dhcdStudentCodeParser.js'

test('major code stays a string and preserves leading zeroes', () => {
  assert.equal(normalizeMajorCode(' 001 '), '001')
  assert.equal(validateMajorCode('001'), '')
  assert.equal(validateMajorCode('01'), 'Mã ngành gồm đúng 3 chữ số.')
})

test('major name and duplicate code validation', () => {
  assert.equal(validateMajorName(''), 'Tên ngành không được trống.')
  assert.throws(
    () => normalizeMajorDictionary({
      version: 1,
      revision: 1,
      majors: [
        { code: '101', name: 'Ngành A' },
        { code: '101', name: 'Ngành B' },
      ],
    }),
    /bị trùng/,
  )
})

test('mapped major names differ while grouping remains keyed by code', () => {
  const map = buildMajorNameMap([
    { code: '101', name: 'Ngành mới' },
  ])
  assert.equal(map.get('101'), 'Ngành mới')
  assert.equal(map.get('999') || '999', '999')
})

test('empty major dictionary is valid', () => {
  const dictionary = normalizeMajorDictionary({
    version: 1,
    revision: 4,
    majors: [],
  })
  assert.equal(dictionary.majors.length, 0)
  assert.equal(dictionary.revision, 4)
})

test('DHCD parser keeps the existing regex and does not resolve major names', () => {
  const parsed = parseDhcdStudentCode('264D1010081')
  assert.equal(parsed.ok, true)
  assert.equal(parsed.cohort, 'K26')
  assert.equal(parsed.admissionYear, 2026)
  assert.equal(parsed.trainingDuration, 4)
  assert.equal(parsed.majorCode, '101')
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, 'majorName'), false)

  const invalid = parseDhcdStudentCode('264D101008')
  assert.equal(invalid.ok, false)
})
