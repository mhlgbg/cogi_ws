const DHCD_STUDENT_CODE_REGEX = /^(\d{2})(\d)([A-Z])(\d{3})(\d{4})$/

const EDUCATION_LEVEL_MAP = {
  D: 'Đại học',
}

function normalizeStudentCode(value) {
  return String(value || '').trim().toUpperCase()
}

export function parseDhcdStudentCode(studentCode) {
  const normalized = normalizeStudentCode(studentCode)
  const match = DHCD_STUDENT_CODE_REGEX.exec(normalized)

  if (!match) {
    return {
      ok: false,
      error: 'Mã sinh viên sai định dạng',
      studentCode: normalized,
    }
  }

  const [, yearCode, trainingDurationCode, educationLevelCode, majorCode, studentOrdinal] = match
  const admissionYear = 2000 + Number(yearCode)
  const trainingDuration = Number(trainingDurationCode)
  const educationLevelName = EDUCATION_LEVEL_MAP[educationLevelCode] || 'Không xác định'

  return {
    ok: true,
    studentCode: normalized,
    admissionYear,
    cohort: `K${yearCode}`,
    trainingDuration,
    educationLevelCode,
    educationLevelName,
    majorCode,
    studentOrdinal,
  }
}
