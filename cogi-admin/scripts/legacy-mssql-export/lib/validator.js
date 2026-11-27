function normalizeText(value) {
  return String(value || '').trim();
}

function normalizeVietnameseForCompare(value) {
  return normalizeText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function isLikelyHtml(text) {
  return /<[^>]+>/.test(String(text || ''));
}

function toOptionLabel(index) {
  let current = Number(index);
  let out = '';
  do {
    out = String.fromCharCode(65 + (current % 26)) + out;
    current = Math.floor(current / 26) - 1;
  } while (current >= 0);
  return out;
}

function mapDifficulty(rawDifficulty) {
  const normalized = normalizeVietnameseForCompare(rawDifficulty).replace(/\s+/g, '');
  if (!normalized) return null;
  if (normalized === 'de' || normalized === 'caude') return 'easy';
  if (normalized === 'trungbinh') return 'medium';
  if (normalized === 'kho' || normalized === 'caukho') return 'hard';
  return null;
}

function validateAndConvertQuestion(question, options, lookup, exportStatus) {
  const errors = [];
  const warnings = [];
  const questionText = normalizeText(question.NoiDung);
  const subjectCode = normalizeText(question.MaMon);
  if (!subjectCode) {
    errors.push({ code: 'MISSING_SUBJECT', reason: 'Không xác định được môn học từ MaMon.' });
  }
  if (!questionText) {
    errors.push({ code: 'EMPTY_QUESTION_TEXT', reason: 'Nội dung câu hỏi rỗng.' });
  }

  const difficulty = lookup.difficultyById.get(Number(question.DoKhoId));
  if (!difficulty) {
    errors.push({ code: 'DIFFICULTY_NOT_FOUND', reason: `Không tìm thấy DoKhoId=${question.DoKhoId}.` });
  } else if (normalizeText(difficulty.MaMonHoc) !== subjectCode) {
    errors.push({ code: 'CROSS_SUBJECT_DIFFICULTY', reason: `DoKhoId=${question.DoKhoId} thuộc môn ${difficulty.MaMonHoc}, khác ${subjectCode}.` });
  }

  const mappedDifficulty = mapDifficulty(difficulty?.TenHienThi || difficulty?.UniTitle);
  if (!mappedDifficulty) {
    errors.push({ code: 'DIFFICULTY_UNMAPPED', reason: `DoKhoId=${question.DoKhoId} có nhãn độ khó không ánh xạ được.` });
  }

  const knowledge = lookup.knowledgeById.get(Number(question.PhanLoaiKienThucId));
  if (!knowledge) {
    errors.push({ code: 'KNOWLEDGE_NODE_NOT_FOUND', reason: `Không tìm thấy PhanLoaiKienThucId=${question.PhanLoaiKienThucId}.` });
  } else if (normalizeText(knowledge.MaMonHoc) !== subjectCode) {
    errors.push({
      code: 'CROSS_SUBJECT_KNOWLEDGE_NODE',
      reason: `PhanLoaiKienThucId=${question.PhanLoaiKienThucId} thuộc môn ${knowledge.MaMonHoc}, khác ${subjectCode}.`,
    });
  }

  const isEssay = Number(question.LaTuLuan || 0) === 1;
  if (isEssay) {
    errors.push({ code: 'ESSAY_QUESTION_SKIPPED', reason: 'Câu tự luận không nằm trong phạm vi export JSON V1.' });
  }

  const questionType = Number(question.LaChonNhieu || 0) === 1 ? 'multiple_choice' : 'single_choice';
  const normalizedOptions = Array.isArray(options) ? options : [];
  if (normalizedOptions.length === 0) {
    errors.push({ code: 'MISSING_OPTIONS', reason: 'Câu hỏi trắc nghiệm không có phương án.' });
  }

  const sortedOptions = [...normalizedOptions].sort((a, b) => Number(a.PhuongAnId || 0) - Number(b.PhuongAnId || 0));
  const convertedOptions = sortedOptions.map((option, index) => ({
    label: toOptionLabel(index),
    value: toOptionLabel(index),
    content: option.NoiDung || '',
    isCorrect: Number(option.LaPhuongAnDung || 0) === 1,
    order: index,
  }));

  const correctOptions = convertedOptions.filter((item) => item.isCorrect);
  if (correctOptions.length === 0) {
    errors.push({ code: 'MISSING_CORRECT_OPTION', reason: 'Không có phương án đúng.' });
  }
  if (questionType === 'single_choice' && correctOptions.length > 1) {
    errors.push({ code: 'SINGLE_CHOICE_MULTI_CORRECT', reason: 'Câu single_choice có nhiều đáp án đúng.' });
  }
  if (questionType === 'multiple_choice' && correctOptions.length === 1) {
    warnings.push({ code: 'MULTIPLE_CHOICE_SINGLE_CORRECT', reason: 'Câu multiple_choice chỉ có 1 đáp án đúng.' });
  }

  const seenContents = new Set();
  let hasDuplicateOptionContent = false;
  for (const option of convertedOptions) {
    const key = normalizeText(option.content).toLowerCase();
    if (!key) continue;
    if (seenContents.has(key)) {
      hasDuplicateOptionContent = true;
      break;
    }
    seenContents.add(key);
  }
  if (hasDuplicateOptionContent) {
    warnings.push({ code: 'DUPLICATE_OPTION_CONTENT', reason: 'Có phương án trùng nội dung.' });
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, question: null };
  }

  const correctAnswer =
    questionType === 'single_choice'
      ? (correctOptions[0]?.label || null)
      : correctOptions.map((item) => item.label);

  return {
    valid: true,
    errors,
    warnings,
    question: {
      code: `HCTD-TN-Q-${question.CauHoiId}`,
      title: `Câu hỏi MSSQL #${question.CauHoiId}`,
      questionText,
      questionTextType: isLikelyHtml(questionText) ? 'html' : 'plain_text',
      type: questionType,
      difficulty: mappedDifficulty,
      subjectCode,
      knowledgeNodeCode: `HCTD-TN-K-${question.PhanLoaiKienThucId}`,
      questionStatus: exportStatus,
      correctAnswer,
      options: convertedOptions,
    },
  };
}

module.exports = {
  normalizeText,
  mapDifficulty,
  validateAndConvertQuestion,
};
