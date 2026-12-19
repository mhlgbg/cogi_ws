export const DHCD_MAJOR_DICTIONARY_CONFIG_KEY = 'survey.analysis.dhcd.majorDictionary'

export function normalizeMajorCode(value) {
  return String(value ?? '').trim()
}

export function normalizeMajorName(value) {
  return String(value ?? '').trim()
}

export function validateMajorCode(value) {
  const code = normalizeMajorCode(value)
  return /^\d{3}$/.test(code) ? '' : 'Mã ngành gồm đúng 3 chữ số.'
}

export function validateMajorName(value) {
  return normalizeMajorName(value) ? '' : 'Tên ngành không được trống.'
}

export function normalizeMajorDictionary(content) {
  if (!content || typeof content !== 'object' || !Array.isArray(content.majors)) {
    throw new Error('Cấu hình từ điển ngành không hợp lệ.')
  }

  const majors = content.majors.map((item) => ({
    code: normalizeMajorCode(item?.code),
    name: normalizeMajorName(item?.name),
  }))

  const codes = new Set()
  for (const major of majors) {
    const codeError = validateMajorCode(major.code)
    if (codeError) throw new Error(codeError)
    if (!major.name) throw new Error('Tên ngành không được trống.')
    if (codes.has(major.code)) throw new Error(`Mã ngành ${major.code} bị trùng.`)
    codes.add(major.code)
  }

  return {
    version: Number(content.version || 1),
    revision: Number(content.revision || 1),
    majors: majors.slice().sort((left, right) => left.code.localeCompare(right.code)),
  }
}

export function buildMajorNameMap(majors) {
  const map = new Map()
  for (const major of Array.isArray(majors) ? majors : []) {
    const code = normalizeMajorCode(major?.code)
    const name = normalizeMajorName(major?.name)
    if (/^\d{3}$/.test(code) && name) map.set(code, name)
  }
  return map
}

