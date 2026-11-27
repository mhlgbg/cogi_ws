import { createHash } from 'node:crypto';
import { sanitizeQuickMessageHtml } from '../../quick-message/services/quick-message-html';
import { extractRelationRef, findEntityByRef, hasOwn, mergeTenantWhere, normalizeSortInput, parseOptionalPositiveInt, resolveCurrentTenantId, toText, whereByParam } from '../../../utils/tenant-scope';
import { countLearningObjectCurriculumLinks } from './curriculum-mapping';

const LEARNING_OBJECT_UID = 'api::learning-object.learning-object';
const CONTENT_BLOCK_UID = 'api::content-block.content-block';
const SUBJECT_UID = 'api::subject.subject';
const GRADE_UID = 'api::grade.grade';
const KNOWLEDGE_NODE_UID = 'api::knowledge-node.knowledge-node';
const SKILL_UID = 'api::skill.skill';
const FORMULA_UID = 'api::formula.formula';
const QUESTION_UID = 'api::question.question';
const QUESTION_OPTION_UID = 'api::question-option.question-option';
const QUESTION_STIMULUS_UID = 'api::question-stimulus.question-stimulus';
const ASSESSMENT_SECTION_UID = 'api::assessment-section.assessment-section';
const ASSESSMENT_QUESTION_UID = 'api::assessment-question.assessment-question';
const ASSESSMENT_ANSWER_UID = 'api::assessment-answer.assessment-answer';
const ASSESSMENT_ANSWER_SCORE_UID = 'api::assessment-answer-score.assessment-answer-score';
const FILE_ASSET_UID = 'api::file-asset.file-asset';
const VISUAL_ASSET_UID = 'api::visual-asset.visual-asset';
const UPLOAD_FILE_UID = 'plugin::upload.file';
const STIMULUS_CONTENT_TYPES = ['plain_text', 'html'] as const;
const QUESTION_TEXT_TYPES = ['plain_text', 'html'] as const;
const BULK_DELETE_ALLOWED_PREFIXES = ['HCTD-TN-Q-'];
const BULK_DELETE_MAX_MATCHED_QUESTIONS = 500;
const BULK_DELETE_MAX_BLOCKED_DETAILS = 200;
const BULK_PREFIX_CLEANUP_MAX_MATCHED_QUESTIONS = 500;
const ASSESSMENT_VERSION_UID = 'api::assessment-version.assessment-version';
const ASSESSMENT_ATTEMPT_UID = 'api::assessment-attempt.assessment-attempt';
const QUICK_CREATE_INIT_TYPES = ['blank', 'text', 'html', 'video', 'question'] as const;

type QuickCreateInitType = (typeof QUICK_CREATE_INIT_TYPES)[number];

type StimulusContentType = (typeof STIMULUS_CONTENT_TYPES)[number];
type QuestionTextType = (typeof QUESTION_TEXT_TYPES)[number];

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x27;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)));
}

function normalizeComparableText(value: unknown): string {
  return decodeHtmlEntities(toText(value) || '')
    .replace(/\u00A0/g, ' ')
    .replace(/\u200B/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitHtmlTextTokens(value: string): Array<{ type: 'tag' | 'text'; raw: string }> {
  const tokens: Array<{ type: 'tag' | 'text'; raw: string }> = [];
  if (!value) return tokens;

  const tagPattern = /<!--.*?-->|<\/?[A-Za-z][^>]*>/gs;
  let lastIndex = 0;
  for (const match of value.matchAll(tagPattern)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIndex) {
      const rawText = value.slice(lastIndex, matchIndex);
      if (rawText) {
        tokens.push({ type: 'text', raw: rawText });
      }
    }
    tokens.push({ type: 'tag', raw: match[0] });
    lastIndex = matchIndex + match[0].length;
  }

  if (lastIndex < value.length) {
    const rawText = value.slice(lastIndex);
    if (rawText) {
      tokens.push({ type: 'text', raw: rawText });
    }
  }

  return tokens;
}

function mapVisibleTextCharacters(value: string): Array<{ char: string; rawStart: number; rawEnd: number }> {
  const output: Array<{ char: string; rawStart: number; rawEnd: number }> = [];
  let index = 0;
  while (index < value.length) {
    if (value[index] === '&') {
      const entityMatch = value.slice(index).match(/^&(?:#x?[0-9a-f]+|nbsp|amp|lt|gt|quot|apos);/i);
      if (entityMatch) {
        const decoded = decodeHtmlEntities(entityMatch[0]);
        let entityCursor = 0;
        while (entityCursor < decoded.length) {
          const character = decoded[entityCursor];
          if (/\s/.test(character)) {
            if (!output.length || output[output.length - 1].char !== ' ') {
              output.push({ char: ' ', rawStart: index, rawEnd: index + entityMatch[0].length });
            }
          } else {
            output.push({ char: character, rawStart: index, rawEnd: index + entityMatch[0].length });
          }
          entityCursor += 1;
        }
        index += entityMatch[0].length;
        continue;
      }
    }

    const character = value[index];
    if (/\s/.test(character)) {
      if (!output.length || output[output.length - 1].char !== ' ') {
        output.push({ char: ' ', rawStart: index, rawEnd: index + 1 });
      }
    } else {
      output.push({ char: character, rawStart: index, rawEnd: index + 1 });
    }
    index += 1;
  }

  while (output.length > 0 && output[0].char === ' ') {
    output.shift();
  }
  while (output.length > 0 && output[output.length - 1].char === ' ') {
    output.pop();
  }

  return output;
}

function stripLeadingComparablePrefix(rawText: string, prefixComparable: string, caseSensitive = false): string {
  const prefixValue = normalizeComparableText(prefixComparable);
  if (!prefixValue) return rawText;

  const rawChars = mapVisibleTextCharacters(rawText);
  const prefixChars = mapVisibleTextCharacters(prefixValue);
  if (!rawChars.length || !prefixChars.length) return rawText;

  const candidateText = rawChars.map((item) => item.char).join('');
  const candidatePrefix = prefixChars.map((item) => item.char).join('');
  const matches = caseSensitive
    ? candidateText.startsWith(candidatePrefix)
    : candidateText.toLowerCase().startsWith(candidatePrefix.toLowerCase());
  if (!matches) {
    return rawText;
  }

  const endPosition = prefixChars.length > 0 ? rawChars[prefixChars.length - 1]?.rawEnd ?? rawText.length : rawText.length;
  return rawText.slice(endPosition);
}

function sharedPrefixLength(left: string, right: string, caseSensitive = false): number {
  const maxLength = Math.min(left.length, right.length);
  let length = 0;
  while (length < maxLength) {
    const leftChar = left[length];
    const rightChar = right[length];
    const same = caseSensitive ? leftChar === rightChar : leftChar.toLowerCase() === rightChar.toLowerCase();
    if (!same) break;
    length += 1;
  }
  return length;
}

function stripLeadingPrefixFromHtml(htmlText: string, prefix: string, caseSensitive = false): { changed: boolean; result: string } {
  const prefixComparable = normalizeComparableText(prefix);
  if (!prefixComparable) {
    return { changed: false, result: htmlText };
  }

  const htmlTokens = splitHtmlTextTokens(htmlText);
  const nextTokens: string[] = [];
  let remainingPrefix = prefixComparable;

  for (const token of htmlTokens) {
    if (token.type !== 'text') {
      nextTokens.push(token.raw);
      continue;
    }

    const tokenComparable = normalizeComparableText(token.raw);
    if (!tokenComparable) {
      nextTokens.push(token.raw);
      continue;
    }

    if (!remainingPrefix) {
      nextTokens.push(token.raw);
      continue;
    }

    const tokenLower = caseSensitive ? tokenComparable : tokenComparable.toLowerCase();
    const remainingLower = caseSensitive ? remainingPrefix : remainingPrefix.toLowerCase();

    if (tokenLower.startsWith(remainingLower)) {
      const stripped = stripLeadingComparablePrefix(token.raw, remainingPrefix, caseSensitive);
      nextTokens.push(stripped);
      remainingPrefix = '';
      continue;
    }

    if (remainingLower.startsWith(tokenLower)) {
      remainingPrefix = remainingPrefix.slice(tokenComparable.length);
      continue;
    }

    const overlapLength = sharedPrefixLength(tokenLower, remainingLower, caseSensitive);
    if (overlapLength > 0) {
      const stripped = stripLeadingComparablePrefix(token.raw, remainingPrefix.slice(0, overlapLength), caseSensitive);
      nextTokens.push(stripped);
      remainingPrefix = remainingPrefix.slice(overlapLength);
      continue;
    }

    nextTokens.push(token.raw);
  }

  const result = nextTokens.join('');
  return {
    changed: result !== htmlText,
    result,
  };
}

function stripLeadingPrefixFromPlainText(rawText: string, prefix: string, caseSensitive = false): { matched: boolean; result: string } {
  const prefixComparable = normalizeComparableText(prefix);
  const candidate = normalizeComparableText(rawText);
  if (!candidate || (caseSensitive ? !candidate.startsWith(prefixComparable) : !candidate.toLowerCase().startsWith(prefixComparable.toLowerCase()))) {
    return { matched: false, result: rawText };
  }

  const stripped = stripLeadingComparablePrefix(rawText, prefixComparable, caseSensitive);
  return { matched: stripped !== rawText, result: stripped };
}

function applyBulkFindReplaceToPlainText(rawText: string, findText: string, replaceText: string, options: { matchMode: 'prefix' | 'all'; caseSensitive?: boolean; trimAfterReplace?: boolean } = { matchMode: 'prefix' }) {
  const caseSensitive = Boolean(options.caseSensitive);
  const trimAfterReplace = options.trimAfterReplace !== false;
  const source = toText(rawText ?? '');
  const needle = toText(findText ?? '');
  if (!needle) {
    return { matched: false, result: source };
  }

  if (options.matchMode === 'prefix') {
    const trimmedSource = source.replace(/^\s+/, '');
    const hasMatch = caseSensitive ? trimmedSource.startsWith(needle) : trimmedSource.toLowerCase().startsWith(needle.toLowerCase());
    if (!hasMatch) {
      return { matched: false, result: source };
    }

    const matchLength = needle.length;
    const remainder = trimmedSource.slice(matchLength);
    const replaced = replaceText === '' ? remainder.replace(/^[\s\u00A0]+/, '') : `${replaceText}${remainder}`;
    return { matched: true, result: trimAfterReplace ? replaced.replace(/^[\s\u00A0]+/, '') : replaced };
  }

  const haystack = caseSensitive ? source : source.toLowerCase();
  const search = caseSensitive ? needle : needle.toLowerCase();
  if (!search || !haystack.includes(search)) {
    return { matched: false, result: source };
  }

  let nextSource = '';
  let cursor = 0;
  while (cursor < source.length) {
    const index = caseSensitive ? source.indexOf(needle, cursor) : source.toLowerCase().indexOf(search, cursor);
    if (index < 0) {
      nextSource += source.slice(cursor);
      break;
    }

    nextSource += source.slice(cursor, index);
    nextSource += replaceText;
    cursor = index + needle.length;
  }

  return {
    matched: nextSource !== source,
    result: trimAfterReplace ? nextSource.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '') : nextSource,
  };
}

function applyBulkFindReplaceToHtml(htmlText: string, findText: string, replaceText: string, options: { matchMode: 'prefix' | 'all'; caseSensitive?: boolean; trimAfterReplace?: boolean } = { matchMode: 'prefix' }) {
  const caseSensitive = Boolean(options.caseSensitive);
  const trimAfterReplace = options.trimAfterReplace !== false;
  const source = toText(htmlText ?? '');
  const needle = toText(findText ?? '');
  if (!needle) {
    return { matched: false, result: source };
  }

  if (options.matchMode === 'prefix') {
    const stripped = stripLeadingPrefixFromHtml(source, needle, caseSensitive);
    if (!stripped.changed) {
      return { matched: false, result: source };
    }

    const suffix = stripped.result;
    const merged = replaceText === '' ? suffix.replace(/^[\s\u00A0]+/, '') : `${replaceText}${suffix}`;
    return { matched: true, result: trimAfterReplace ? merged.replace(/^[\s\u00A0]+/, '') : merged };
  }

  const tokens = splitHtmlTextTokens(source);
  let changed = false;
  const nextTokens = tokens.map((token) => {
    if (token.type !== 'text') return token.raw;
    const haystack = caseSensitive ? token.raw : token.raw.toLowerCase();
    const search = caseSensitive ? needle : needle.toLowerCase();
    if (!search || !haystack.includes(search)) return token.raw;

    changed = true;
    let cursor = 0;
    let rebuilt = '';
    while (cursor < token.raw.length) {
      const index = caseSensitive ? token.raw.indexOf(needle, cursor) : token.raw.toLowerCase().indexOf(search, cursor);
      if (index < 0) {
        rebuilt += token.raw.slice(cursor);
        break;
      }

      rebuilt += token.raw.slice(cursor, index);
      rebuilt += replaceText;
      cursor = index + needle.length;
    }

    const normalized = trimAfterReplace ? rebuilt.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '') : rebuilt;
    return normalized;
  });

  return {
    matched: changed,
    result: nextTokens.join(''),
  };
}

function createBulkPrefixCleanupPreviewToken(tenantId: number | string, scope: { subjectId: number | string; knowledgeNodeId?: number | string | null; prefix: string; replaceText?: string; matchMode?: string; caseSensitive?: boolean; trimAfterReplace?: boolean; matchedCount: number; cleanableCount: number }) {
  const hashInput = JSON.stringify({
    tenantId: String(tenantId),
    subjectId: String(scope.subjectId || ''),
    knowledgeNodeId: scope.knowledgeNodeId ? String(scope.knowledgeNodeId) : '',
    prefix: scope.prefix,
    replaceText: scope.replaceText ?? '',
    matchMode: scope.matchMode ?? 'prefix',
    caseSensitive: Boolean(scope.caseSensitive),
    trimAfterReplace: Boolean(scope.trimAfterReplace),
    matchedCount: Number(scope.matchedCount || 0),
    cleanableCount: Number(scope.cleanableCount || 0),
  });

  return createHash('sha256').update(hashInput).digest('hex');
}

type QuestionAssessmentReference = {
  assessmentQuestionId: number;
  sectionId: number;
  sectionCode: string;
  sectionTitle: string;
  assessmentVersionId: number;
  assessmentVersionCode: string;
  assessmentVersionTitle: string;
  assessmentVersionStatus: string;
  assessmentCode: string;
  assessmentName: string;
};

type QuestionAttemptUsageSummary = {
  totalAttemptCount: number;
  startedOrFinishedCount: number;
  scheduledNotStartedCount: number;
  startedAttemptStatuses: string[];
  byAssessmentVersion: Array<{
    assessmentVersionId: number;
    assessmentVersionCode: string;
    assessmentVersionStatus: string;
    startedOrFinishedCount: number;
    scheduledNotStartedCount: number;
  }>;
};

type QuestionUsageProtectionSummary = {
  reasons: string[];
  isBlocked: boolean;
  blockedCount: number;
  references: {
    assessmentQuestions: QuestionAssessmentReference[];
    attempts: QuestionAttemptUsageSummary;
  };
};

function buildAssessmentReferenceLabel(reference: QuestionAssessmentReference) {
  const assessmentLabel = [reference.assessmentCode, reference.assessmentName].filter(Boolean).join(' · ');
  const versionLabel = [reference.assessmentVersionCode, reference.assessmentVersionTitle].filter(Boolean).join(' · ');
  const sectionLabel = [reference.sectionCode, reference.sectionTitle].filter(Boolean).join(' · ');
  return `${assessmentLabel || `Assessment #${reference.assessmentVersionId}`} | ${versionLabel || `Version #${reference.assessmentVersionId}`} | ${sectionLabel || `Section #${reference.sectionId}`} (${reference.assessmentVersionStatus || 'unknown'})`;
}

async function listQuestionAssessmentReferences(questionId: number, tenantId: number | string, options: { transacting?: any } = {}): Promise<QuestionAssessmentReference[]> {
  const rows = await strapi.db.query(ASSESSMENT_QUESTION_UID).findMany({
    where: mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId),
    select: ['id'],
    populate: {
      section: {
        select: ['id', 'code', 'title'],
        populate: {
          assessmentVersion: {
            select: ['id', 'code', 'title', 'versionStatus'],
            populate: {
              assessment: {
                select: ['id', 'code', 'name'],
              },
            },
          },
        },
      },
    },
    ...(options.transacting ? { transacting: options.transacting } : {}),
  } as any);

  return (rows || []).map((row: any) => {
    const section = row?.section || {};
    const assessmentVersion = section?.assessmentVersion || {};
    const assessment = assessmentVersion?.assessment || {};

    return {
      assessmentQuestionId: Number(row?.id || 0) || 0,
      sectionId: Number(section?.id || 0) || 0,
      sectionCode: toText(section?.code),
      sectionTitle: toText(section?.title),
      assessmentVersionId: Number(assessmentVersion?.id || 0) || 0,
      assessmentVersionCode: toText(assessmentVersion?.code),
      assessmentVersionTitle: toText(assessmentVersion?.title),
      assessmentVersionStatus: toText(assessmentVersion?.versionStatus) || 'draft',
      assessmentCode: toText(assessment?.code),
      assessmentName: toText(assessment?.name),
    };
  }).filter((item: QuestionAssessmentReference) => item.assessmentVersionId > 0);
}

function isAttemptStartedOrFinished(attempt: any) {
  const status = toText(attempt?.status).toLowerCase();
  if (['in_progress', 'submitted', 'expired', 'cancelled'].includes(status)) return true;
  if (attempt?.startedAt || attempt?.submittedAt || attempt?.cancelledAt) return true;
  return false;
}

async function summarizeAttemptUsageForAssessmentVersions(
  assessmentVersionIds: number[],
  tenantId: number | string,
  options: { transacting?: any } = {},
): Promise<QuestionAttemptUsageSummary> {
  if (!assessmentVersionIds.length) {
    return {
      totalAttemptCount: 0,
      startedOrFinishedCount: 0,
      scheduledNotStartedCount: 0,
      startedAttemptStatuses: [],
      byAssessmentVersion: [],
    };
  }

  const attempts = await strapi.db.query(ASSESSMENT_ATTEMPT_UID).findMany({
    where: mergeTenantWhere({
      $and: [
        {
          assessmentVersion: {
            id: { $in: assessmentVersionIds },
          },
        },
        {
          $or: [
            { sourceType: { $null: true } },
            { sourceType: { $ne: 'admin_test' } },
          ],
        },
      ],
    }, tenantId),
    select: ['id', 'status', 'startedAt', 'submittedAt', 'cancelledAt'],
    populate: {
      assessmentVersion: {
        select: ['id', 'code', 'versionStatus'],
      },
    },
    ...(options.transacting ? { transacting: options.transacting } : {}),
  });

  let startedOrFinishedCount = 0;
  let scheduledNotStartedCount = 0;
  const startedStatusSet = new Set<string>();
  const byVersion = new Map<number, {
    assessmentVersionId: number;
    assessmentVersionCode: string;
    assessmentVersionStatus: string;
    startedOrFinishedCount: number;
    scheduledNotStartedCount: number;
  }>();

  for (const attempt of attempts || []) {
    const assessmentVersion = attempt?.assessmentVersion || {};
    const assessmentVersionId = Number(assessmentVersion?.id || 0) || 0;
    if (!assessmentVersionId) continue;

    if (!byVersion.has(assessmentVersionId)) {
      byVersion.set(assessmentVersionId, {
        assessmentVersionId,
        assessmentVersionCode: toText(assessmentVersion?.code),
        assessmentVersionStatus: toText(assessmentVersion?.versionStatus) || 'draft',
        startedOrFinishedCount: 0,
        scheduledNotStartedCount: 0,
      });
    }

    const item = byVersion.get(assessmentVersionId)!;
    if (isAttemptStartedOrFinished(attempt)) {
      startedOrFinishedCount += 1;
      item.startedOrFinishedCount += 1;
      const status = toText(attempt?.status).toLowerCase();
      if (status) startedStatusSet.add(status);
    } else {
      scheduledNotStartedCount += 1;
      item.scheduledNotStartedCount += 1;
    }
  }

  return {
    totalAttemptCount: Array.isArray(attempts) ? attempts.length : 0,
    startedOrFinishedCount,
    scheduledNotStartedCount,
    startedAttemptStatuses: Array.from(startedStatusSet),
    byAssessmentVersion: Array.from(byVersion.values()).sort((left, right) => left.assessmentVersionCode.localeCompare(right.assessmentVersionCode)),
  };
}

async function getQuestionUsageReasonSummary(questionId: number, tenantId: number | string, options: { transacting?: any } = {}): Promise<QuestionUsageProtectionSummary> {
  const transacting = options.transacting;

  const [assessmentReferences, assessmentAnswerCount, assessmentAnswerScoreCount, contentBlockCount] = await Promise.all([
    listQuestionAssessmentReferences(questionId, tenantId, { transacting }),
    countRowsSafe(ASSESSMENT_ANSWER_UID, mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId), { transacting }),
    countRowsSafe(ASSESSMENT_ANSWER_SCORE_UID, mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId), { transacting }),
    countRowsSafe(CONTENT_BLOCK_UID, mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId), { transacting }),
  ]);

  const assessmentVersionIds = Array.from(new Set(
    assessmentReferences.map((item) => Number(item.assessmentVersionId || 0)).filter((item) => Number.isInteger(item) && item > 0),
  ));
  const attemptUsage = await summarizeAttemptUsageForAssessmentVersions(assessmentVersionIds, tenantId, { transacting });

  const hasPublishedOrRetiredReference = assessmentReferences.some((item) => {
    const status = toText(item.assessmentVersionStatus).toLowerCase();
    return status === 'published' || status === 'retired';
  });

  const reasons: string[] = [];
  if (assessmentReferences.length > 0) {
    reasons.push(`Đang được tham chiếu bởi ${assessmentReferences.length} Assessment Question`);
  }
  if (attemptUsage.startedOrFinishedCount > 0) {
    const statuses = attemptUsage.startedAttemptStatuses.length > 0 ? ` [${attemptUsage.startedAttemptStatuses.join(', ')}]` : '';
    reasons.push(`Đã được sử dụng trong ${attemptUsage.startedOrFinishedCount} phiên thi có tiến trình/bài làm${statuses}`);
  }
  if (attemptUsage.scheduledNotStartedCount > 0 && hasPublishedOrRetiredReference) {
    reasons.push(`Có ${attemptUsage.scheduledNotStartedCount} phiên thi đã tạo nhưng chưa bắt đầu cho đề đã phát hành/ngừng sử dụng`);
  }
  if (assessmentAnswerCount > 0) reasons.push(`Đang được tham chiếu bởi ${assessmentAnswerCount} Assessment Answer (lịch sử làm bài)`);
  if (assessmentAnswerScoreCount > 0) reasons.push(`Đang được tham chiếu bởi ${assessmentAnswerScoreCount} Assessment Answer Score (lịch sử chấm điểm)`);
  if (contentBlockCount > 0) reasons.push(`Đang được tham chiếu bởi ${contentBlockCount} Content Block`);

  const blockingReasons = reasons.filter((reason) =>
    reason.includes('lịch sử làm bài')
    || reason.includes('lịch sử chấm điểm')
    || reason.includes('đã được sử dụng trong')
    || reason.includes('đã tạo nhưng chưa bắt đầu'),
  );

  return {
    reasons,
    isBlocked: blockingReasons.length > 0,
    blockedCount: blockingReasons.length,
    references: {
      assessmentQuestions: assessmentReferences,
      attempts: attemptUsage,
    },
  };
}

class LearningManagementError extends Error {
  status: number;
  details: Record<string, unknown> | null;

  constructor(status: number, message: string, details: Record<string, unknown> | null = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

type RelationOption = {
  id: number | string;
  documentId?: string | null;
  code?: string;
  title?: string;
  name?: string;
  label?: string;
};

function toNullableText(value: unknown): string | null {
  const text = toText(value);
  return text || null;
}

function slugify(value: unknown): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function toPositiveInt(value: unknown, fallback: number | null = null): number | null {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function toNonNegativeInt(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return parsed;
}

function toDecimal(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new LearningManagementError(400, 'Decimal value is invalid');
  }
  return parsed;
}

function toBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = toText(value).toLowerCase();
  if (!text) return fallback;
  return ['true', '1', 'yes', 'on'].includes(text);
}

function ensureRequiredText(value: unknown, fieldName: string) {
  const text = toText(value);
  if (!text) {
    throw new LearningManagementError(400, `${fieldName} is required`);
  }
  return text;
}

function normalizeQuestionStimulusContentType(value: unknown, fallback: StimulusContentType = 'plain_text'): StimulusContentType {
  const text = toText(value).toLowerCase();
  if (!text) return fallback;
  if (STIMULUS_CONTENT_TYPES.includes(text as StimulusContentType)) {
    return text as StimulusContentType;
  }
  throw new LearningManagementError(400, 'contentType must be one of: plain_text, html');
}

function normalizeQuestionStimulusContent(value: unknown, contentType: StimulusContentType): string | null {
  const text = toNullableText(value);
  if (!text) return null;
  return contentType === 'html' ? (sanitizeQuickMessageHtml(text) || null) : text;
}

function normalizeQuestionTextType(value: unknown, fallback: QuestionTextType = 'plain_text'): QuestionTextType {
  const text = toText(value).toLowerCase();
  if (!text) return fallback;
  if (QUESTION_TEXT_TYPES.includes(text as QuestionTextType)) {
    return text as QuestionTextType;
  }
  throw new LearningManagementError(400, 'questionTextType must be one of: plain_text, html');
}

function normalizeQuestionTextContent(value: unknown, questionTextType: QuestionTextType): string {
  const text = ensureRequiredText(value, 'questionText');
  if (questionTextType !== 'html') return text;
  const sanitized = sanitizeQuickMessageHtml(text);
  if (!sanitized) {
    throw new LearningManagementError(400, 'questionText must contain supported HTML content');
  }
  return sanitized;
}

function parseJsonField(value: unknown, fieldName: string) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value === 'object' || typeof value === 'number' || typeof value === 'boolean') return value;

  const text = toText(value);
  if (!text) return null;

  try {
    const parsed = JSON.parse(text);
    return typeof parsed === 'string' ? JSON.stringify(parsed) : parsed;
  } catch {
    if (typeof value === 'string') {
      return JSON.stringify(text);
    }
    throw new LearningManagementError(400, `${fieldName} must be valid JSON`);
  }
}

function extractBody(body: any) {
  if (body?.data && typeof body.data === 'object' && !Array.isArray(body.data)) {
    return body.data;
  }

  if (body && typeof body === 'object' && !Array.isArray(body)) {
    return body;
  }

  return {};
}

function normalizeId(row: any) {
  return row?.id ?? row?.documentId ?? null;
}

function normalizeQuickCreateInitType(value: unknown): QuickCreateInitType {
  const text = toText(value).toLowerCase();
  if (!text) return 'blank';
  if (QUICK_CREATE_INIT_TYPES.includes(text as QuickCreateInitType)) return text as QuickCreateInitType;
  throw new LearningManagementError(400, `initType must be one of: ${QUICK_CREATE_INIT_TYPES.join(', ')}`);
}

function normalizeOption(row: any): RelationOption {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    title: row?.title || row?.name || '',
    name: row?.name || row?.title || '',
    label: row?.title || row?.name || row?.code || '',
  };
}

function mapSimpleRelation(row: any) {
  if (!row) return null;
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    title: row?.title || row?.name || '',
    name: row?.name || row?.title || '',
  };
}

function mapContentBlock(row: any) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    type: row?.type || '',
    title: row?.title || '',
    order: Number(row?.order || 0),
    content: row?.content || '',
    htmlContent: row?.htmlContent || '',
    config: row?.config ?? null,
    contentBlockStatus: row?.contentBlockStatus || 'active',
    learningObject: mapSimpleRelation(row?.learningObject),
    formula: mapSimpleRelation(row?.formula),
    question: mapSimpleRelation(row?.question),
    visualAsset: mapSimpleRelation(row?.visualAsset),
    media: Array.isArray(row?.media) ? row.media[0] || null : row?.media || null,
  };
}

function mapQuestionStimulusQuestion(row: any) {
  if (!row) return null;
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    title: row?.title || '',
    type: row?.type || '',
    questionStatus: row?.questionStatus || 'draft',
  };
}

function mapQuestionStimulus(row: any, options: { includeQuestions?: boolean } = {}) {
  if (!row) return null;
  const questions = Array.isArray(row?.questions) ? row.questions : [];
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    title: row?.title || '',
    type: row?.type || '',
    instruction: row?.instruction || '',
    content: row?.content || '',
    contentType: normalizeQuestionStimulusContentType(row?.contentType, 'plain_text'),
    audioAsset: row?.audioAsset || null,
    imageAsset: row?.imageAsset || null,
    stimulusStatus: row?.stimulusStatus || 'draft',
    usageCount: questions.length,
    questions: options.includeQuestions && questions.length > 0
      ? questions.map(mapQuestionStimulusQuestion)
      : undefined,
  };
}

function mapQuestionOption(row: any) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    label: row?.label || '',
    value: row?.value || '',
    content: row?.content || '',
    imageAsset: row?.imageAsset || null,
    isCorrect: row?.isCorrect === true,
    order: Number(row?.order || 0),
    explanation: row?.explanation || '',
  };
}

function hasMeaningfulOptionValue(option: any) {
  return Boolean(
    toText(option?.label)
    || toText(option?.value)
    || toText(option?.content)
    || option?.imageAsset,
  );
}

function getFileAssetPopulateConfig() {
  return {
    select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'extension', 'mimeType', 'size', 'provider', 'relativePath', 'url', 'status', 'isPublic'],
    populate: {
      tenant: { select: ['id', 'documentId', 'code', 'name'] },
      uploadedBy: { select: ['id', 'documentId', 'username', 'email', 'fullName'] },
    },
  };
}

function getQuestionStimulusPopulateConfig(options: { includeQuestions?: boolean } = {}) {
  const populate: Record<string, unknown> = {
    audioAsset: getFileAssetPopulateConfig(),
    imageAsset: getFileAssetPopulateConfig(),
  };

  if (options.includeQuestions) {
    populate.questions = {
      select: ['id', 'documentId', 'code', 'title', 'type', 'questionStatus'],
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    };
  }

  return populate;
}

function getQuestionPopulateConfig() {
  return {
    subject: { select: ['id', 'documentId', 'code', 'title'] },
    grade: { select: ['id', 'documentId', 'code', 'title'] },
    knowledgeNode: { select: ['id', 'documentId', 'code', 'title'] },
    questionImageAsset: getFileAssetPopulateConfig(),
    skills: { select: ['id', 'documentId', 'code', 'title'] },
    formulas: { select: ['id', 'documentId', 'code', 'title'] },
    options: {
      select: ['id', 'documentId', 'label', 'value', 'content', 'isCorrect', 'order', 'explanation'],
      populate: {
        imageAsset: getFileAssetPopulateConfig(),
      },
    },
    learningObjects: { select: ['id', 'documentId', 'code', 'title'] },
    stimulus: {
      select: ['id', 'documentId', 'code', 'title', 'type', 'instruction', 'content', 'contentType', 'stimulusStatus'],
      populate: {
        audioAsset: getFileAssetPopulateConfig(),
        imageAsset: getFileAssetPopulateConfig(),
      },
    },
  };
}

async function countQuestionsSafe(where: any) {
  try {
    return await strapi.db.query(QUESTION_UID).count({ where });
  } catch {
    const rows = await strapi.db.query(QUESTION_UID).findMany({
      where,
      select: ['id'],
    });
    return Array.isArray(rows) ? rows.length : 0;
  }
}

function assertFileAssetMimeCategory(fileAsset: any, category: 'audio' | 'image', label: string) {
  if (!fileAsset?.id) return;
  const mimeType = toText(fileAsset?.mimeType).toLowerCase();
  if (!mimeType) return;
  if (category === 'audio' && !mimeType.startsWith('audio/')) {
    throw new LearningManagementError(400, `${label} must reference an audio file asset`);
  }
  if (category === 'image' && !mimeType.startsWith('image/')) {
    throw new LearningManagementError(400, `${label} must reference an image file asset`);
  }
}

async function resolveTenantFileAssetRef(ref: unknown, tenantId: number | string, label: string) {
  if (ref === null || ref === undefined || ref === '') return null;
  return ensureEntityInTenant(FILE_ASSET_UID, ref, tenantId, label);
}

async function findQuestionStimulusByCode(code: string, tenantId: number | string) {
  const normalizedCode = toText(code);
  if (!normalizedCode) return null;

  return strapi.db.query(QUESTION_STIMULUS_UID).findOne({
    where: mergeTenantWhere({ code: { $eq: normalizedCode } }, tenantId),
    select: ['id', 'documentId', 'code', 'stimulusStatus'],
  });
}

async function findEntityByCodeInTenant(uid: string, code: unknown, tenantId: number | string, select: string[] = ['id', 'documentId', 'code']) {
  const normalizedCode = toText(code);
  if (!normalizedCode) return null;
  return strapi.db.query(uid).findOne({
    where: mergeTenantWhere({ code: { $eq: normalizedCode } }, tenantId),
    select,
  });
}

const codeCreateLocks = new Map<string, Promise<void>>();

async function withCodeCreateLock<T>(uid: string, tenantId: number | string, code: string, handler: () => Promise<T>): Promise<T> {
  const normalizedCode = toText(code);
  if (!normalizedCode) {
    return handler();
  }
  const key = `${uid}:${tenantId}:${normalizedCode}`;
  while (codeCreateLocks.has(key)) {
    await codeCreateLocks.get(key);
  }

  let releaseLock = () => {};
  const lockPromise = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  codeCreateLocks.set(key, lockPromise);

  try {
    return await handler();
  } finally {
    codeCreateLocks.delete(key);
    releaseLock();
  }
}

async function ensureCodeUniqueForCreate(uid: string, code: unknown, tenantId: number | string, label: string) {
  const duplicate = await findEntityByCodeInTenant(uid, code, tenantId);
  if (duplicate?.id) {
    throw new LearningManagementError(409, `${label} code already exists in this tenant`);
  }
}

async function ensureQuestionStimulusCodeUnique(code: string, tenantId: number | string, existingId?: number | null) {
  const duplicate = await findQuestionStimulusByCode(code, tenantId);
  if (duplicate?.id && Number(duplicate.id) !== Number(existingId || 0)) {
    throw new LearningManagementError(409, 'Question Stimulus code already exists in this tenant');
  }
}

function validateQuestionStimulusActivation(data: any) {
  const status = toText(data?.stimulusStatus).toLowerCase();
  if (status !== 'active') return;

  const type = toText(data?.type).toLowerCase();
  const hasContent = Boolean(toText(data?.content));
  const hasAudio = Boolean(data?.audioAsset);
  const hasImage = Boolean(data?.imageAsset);

  if (type === 'audio' && !hasAudio) {
    throw new LearningManagementError(400, 'Active audio stimulus must include audioAsset');
  }
  if (type === 'image' && !hasImage) {
    throw new LearningManagementError(400, 'Active image stimulus must include imageAsset');
  }
  if (type === 'text' && !hasContent) {
    throw new LearningManagementError(400, 'Active text stimulus must include content');
  }
  if (type === 'mixed' && !hasContent && !hasAudio && !hasImage) {
    throw new LearningManagementError(400, 'Active mixed stimulus must include content, audioAsset, or imageAsset');
  }

  if (hasAudio) {
    assertFileAssetMimeCategory(data?.audioAsset, 'audio', 'audioAsset');
  }
  if (hasImage) {
    assertFileAssetMimeCategory(data?.imageAsset, 'image', 'imageAsset');
  }
}

async function sanitizeQuestionStimulusPayload(body: any, tenantId: number | string, existing?: any) {
  const payload = extractBody(body);
  const code = ensureRequiredText(hasOwn(payload, 'code') ? payload.code : existing?.code, 'code');
  const audioAssetRef = hasOwn(payload, 'audioAsset') ? payload.audioAsset : existing?.audioAsset;
  const imageAssetRef = hasOwn(payload, 'imageAsset') ? payload.imageAsset : existing?.imageAsset;
  const audioAsset = await resolveTenantFileAssetRef(audioAssetRef, tenantId, 'audioAsset');
  const imageAsset = await resolveTenantFileAssetRef(imageAssetRef, tenantId, 'imageAsset');
  const contentType = normalizeQuestionStimulusContentType(
    hasOwn(payload, 'contentType') ? payload.contentType : existing?.contentType,
    'plain_text',
  );

  const data = {
    code,
    title: toNullableText(hasOwn(payload, 'title') ? payload.title : existing?.title),
    type: ensureRequiredText(hasOwn(payload, 'type') ? payload.type : existing?.type, 'type'),
    instruction: toNullableText(hasOwn(payload, 'instruction') ? payload.instruction : existing?.instruction),
    content: normalizeQuestionStimulusContent(
      hasOwn(payload, 'content') ? payload.content : existing?.content,
      contentType,
    ),
    contentType,
    audioAsset: audioAsset ? audioAsset.id : null,
    imageAsset: imageAsset ? imageAsset.id : null,
    stimulusStatus: toText(hasOwn(payload, 'stimulusStatus') ? payload.stimulusStatus : existing?.stimulusStatus) || 'draft',
    tenant: tenantId,
  };

  validateQuestionStimulusActivation({
    ...data,
    audioAsset,
    imageAsset,
  });

  return data;
}

async function findQuestionStimulusOrThrow(id: unknown, tenantId: number | string, options: { includeQuestions?: boolean } = {}) {
  const where = whereByParam(id);
  if (!where) throw new LearningManagementError(400, 'Question Stimulus id is invalid');

  const row = await strapi.db.query(QUESTION_STIMULUS_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: getQuestionStimulusPopulateConfig(options),
  });

  if (!row) {
    throw new LearningManagementError(404, 'Question Stimulus not found');
  }

  return row;
}

async function countRowsSafe(uid: string, where: any, options: { transacting?: any } = {}) {
  const queryOptions = {
    ...(options.transacting ? { transacting: options.transacting } : {}),
  };
  try {
    return await strapi.db.query(uid).count({ where, ...queryOptions });
  } catch {
    const rows = await strapi.db.query(uid).findMany({ where, select: ['id'], ...queryOptions });
    return Array.isArray(rows) ? rows.length : 0;
  }
}

async function listStimulusPartReferences(stimulusId: number, tenantId: number | string) {
  return strapi.db.query(ASSESSMENT_SECTION_UID).findMany({
    where: mergeTenantWhere({ stimulus: { id: { $eq: stimulusId } } }, tenantId),
    select: ['id', 'documentId', 'code', 'title'],
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    populate: {
      assessmentVersion: { select: ['id', 'documentId', 'code', 'title', 'versionStatus', 'version'] },
    },
  });
}

async function buildFileAssetUsageSummary(fileAsset: any, tenantId: number | string, options: { excludeStimulusId?: number | null } = {}) {
  if (!fileAsset?.id) return null;

  const excludeStimulusId = Number(options.excludeStimulusId || 0) || null;
  const stimulusAudioWhere = mergeTenantWhere({
    audioAsset: { id: { $eq: Number(fileAsset.id) } },
    ...(excludeStimulusId ? { id: { $ne: excludeStimulusId } } : {}),
  }, tenantId);
  const stimulusImageWhere = mergeTenantWhere({
    imageAsset: { id: { $eq: Number(fileAsset.id) } },
    ...(excludeStimulusId ? { id: { $ne: excludeStimulusId } } : {}),
  }, tenantId);
  const questionImageWhere = mergeTenantWhere({ questionImageAsset: { id: { $eq: Number(fileAsset.id) } } }, tenantId);
  const optionImageWhere = mergeTenantWhere({ imageAsset: { id: { $eq: Number(fileAsset.id) } } }, tenantId);

  const [stimulusAudioCount, stimulusImageCount, questionImageCount, questionOptionImageCount] = await Promise.all([
    countRowsSafe(QUESTION_STIMULUS_UID, stimulusAudioWhere),
    countRowsSafe(QUESTION_STIMULUS_UID, stimulusImageWhere),
    countRowsSafe(QUESTION_UID, questionImageWhere),
    countRowsSafe(QUESTION_OPTION_UID, optionImageWhere),
  ]);

  const totalLiveReferences = Number(stimulusAudioCount || 0) + Number(stimulusImageCount || 0) + Number(questionImageCount || 0) + Number(questionOptionImageCount || 0);
  return {
    asset: {
      id: normalizeId(fileAsset),
      documentId: fileAsset?.documentId || null,
      code: fileAsset?.code || '',
      originalName: fileAsset?.originalName || '',
      fileName: fileAsset?.fileName || '',
      mimeType: fileAsset?.mimeType || '',
      moduleKey: fileAsset?.moduleKey || '',
      status: fileAsset?.status || '',
      isDeleted: fileAsset?.isDeleted === true,
    },
    stimulusAudioCount: Number(stimulusAudioCount || 0),
    stimulusImageCount: Number(stimulusImageCount || 0),
    questionImageCount: Number(questionImageCount || 0),
    questionOptionImageCount: Number(questionOptionImageCount || 0),
    totalLiveReferences,
    projectedLiveReferencesAfterStimulusDelete: totalLiveReferences,
    canDelete: totalLiveReferences === 0,
  };
}

async function softDeleteFileAsset(fileAssetId: number, tenantId: number | string) {
  const fileAsset = await ensureEntityInTenant(FILE_ASSET_UID, fileAssetId, tenantId, 'fileAsset');
  if (!fileAsset?.id) return null;
  await strapi.db.query(FILE_ASSET_UID).update({
    where: { id: Number(fileAsset.id) },
    data: {
      status: 'DELETED',
      isDeleted: true,
    },
  });
  return normalizeId(fileAsset);
}

export async function getQuestionStimulusUsage(id: unknown, tenantId: number | string) {
  const existing = await findQuestionStimulusOrThrow(id, tenantId, { includeQuestions: true });
  const questions = Array.isArray(existing?.questions) ? existing.questions : [];
  const parts = await listStimulusPartReferences(Number(existing.id), tenantId);
  const audioAssetUsage = await buildFileAssetUsageSummary(existing?.audioAsset, tenantId, { excludeStimulusId: Number(existing.id) });
  const imageAssetUsage = await buildFileAssetUsageSummary(existing?.imageAsset, tenantId, { excludeStimulusId: Number(existing.id) });

  return {
    stimulus: {
      id: normalizeId(existing),
      documentId: existing?.documentId || null,
      code: existing?.code || '',
      title: existing?.title || '',
      type: existing?.type || '',
    },
    questionCount: questions.length,
    partCount: Array.isArray(parts) ? parts.length : 0,
    totalLiveReferences: questions.length + (Array.isArray(parts) ? parts.length : 0),
    questions: questions.map((row: any) => ({
      id: normalizeId(row),
      documentId: row?.documentId || null,
      code: row?.code || '',
      title: row?.title || '',
      type: row?.type || '',
      questionStatus: row?.questionStatus || 'draft',
    })),
    parts: (Array.isArray(parts) ? parts : []).map((row: any) => ({
      id: normalizeId(row),
      documentId: row?.documentId || null,
      code: row?.code || '',
      title: row?.title || '',
      versionCode: row?.assessmentVersion?.code || '',
      versionTitle: row?.assessmentVersion?.title || '',
      versionStatus: row?.assessmentVersion?.versionStatus || 'draft',
      version: Number(row?.assessmentVersion?.version || 0) || null,
    })),
    media: {
      audioAsset: audioAssetUsage,
      imageAsset: imageAssetUsage,
    },
  };
}

async function replaceQuestionOptions(questionId: number, options: any[], tenantId: number | string) {
  const existingOptions = await strapi.db.query(QUESTION_OPTION_UID).findMany({
    where: mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId),
    select: ['id'],
  });

  for (const option of existingOptions || []) {
    await strapi.db.query(QUESTION_OPTION_UID).delete({ where: { id: option.id } });
  }

  for (const option of options || []) {
    await createQuestionOption({
      question: questionId,
      ...option,
    }, tenantId);
  }
}

function mapQuestion(row: any) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    title: row?.title || '',
    questionText: row?.questionText || '',
    questionTextType: normalizeQuestionTextType(row?.questionTextType, 'plain_text'),
    type: row?.type || '',
    difficulty: row?.difficulty || '',
    correctAnswer: row?.correctAnswer ?? null,
    explanation: row?.explanation || '',
    rubric: row?.rubric ?? null,
    questionStatus: row?.questionStatus || 'draft',
    questionImageAssetCode: row?.questionImageAsset?.code || null,
    questionImageAsset: row?.questionImageAsset || null,
    stimulus: mapQuestionStimulus(row?.stimulus),
    subject: mapSimpleRelation(row?.subject),
    grade: mapSimpleRelation(row?.grade),
    knowledgeNode: mapSimpleRelation(row?.knowledgeNode),
    skills: Array.isArray(row?.skills) ? row.skills.map(mapSimpleRelation) : [],
    formulas: Array.isArray(row?.formulas) ? row.formulas.map(mapSimpleRelation) : [],
    options: Array.isArray(row?.options) ? row.options.map(mapQuestionOption) : [],
  };
}

function mapLearningObject(row: any) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    title: row?.title || '',
    slug: row?.slug || '',
    description: row?.description || '',
    version: row?.version || '',
    learningObjectStatus: row?.learningObjectStatus || 'draft',
    createdAt: row?.createdAt || null,
    updatedAt: row?.updatedAt || null,
    publishedAt: row?.publishedAt || null,
    difficulty: row?.difficulty || '',
    estimatedMinutes: Number(row?.estimatedMinutes || 0),
    learningObjectives: row?.learningObjectives ?? null,
    tags: row?.tags ?? null,
    metadata: row?.metadata ?? null,
    subject: mapSimpleRelation(row?.subject),
    grade: mapSimpleRelation(row?.grade),
    knowledgeNodes: Array.isArray(row?.knowledgeNodes) ? row.knowledgeNodes.map(mapSimpleRelation) : [],
    prerequisites: Array.isArray(row?.prerequisites) ? row.prerequisites.map(mapSimpleRelation) : [],
    skills: Array.isArray(row?.skills) ? row.skills.map(mapSimpleRelation) : [],
    formulas: Array.isArray(row?.formulas) ? row.formulas.map(mapSimpleRelation) : [],
    visualAssets: Array.isArray(row?.visualAssets) ? row.visualAssets.map(mapSimpleRelation) : [],
    questions: Array.isArray(row?.questions) ? row.questions.map(mapQuestion) : [],
    contentBlocks: Array.isArray(row?.contentBlocks) ? row.contentBlocks.map(mapContentBlock) : [],
  };
}

async function ensureLearningObjectCodeUnique(code: unknown, tenantId: number | string, existingId?: number | null) {
  const duplicate = await findEntityByCodeInTenant(LEARNING_OBJECT_UID, code, tenantId);
  if (duplicate?.id && Number(duplicate.id) !== Number(existingId || 0)) {
    throw new LearningManagementError(409, 'Learning Object code already exists in this tenant');
  }
}

async function findLearningObjectBySlug(slug: string) {
  if (!slug) return null;
  return strapi.db.query(LEARNING_OBJECT_UID).findOne({
    where: { slug: { $eq: slug } },
    select: ['id', 'slug'],
  });
}

async function generateUniqueLearningObjectCode(tenantId: number | string): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const timestamp = Date.now().toString(36).toUpperCase();
    const random = Math.random().toString(36).slice(2, 8).toUpperCase();
    const candidate = `LO-${timestamp}-${random}`;
    const duplicate = await findEntityByCodeInTenant(LEARNING_OBJECT_UID, candidate, tenantId, ['id']);
    if (!duplicate?.id) return candidate;
  }
  throw new LearningManagementError(500, 'Unable to generate unique learning object code');
}

async function generateUniqueLearningObjectSlug(baseTitle: string, fallbackCode: string): Promise<string> {
  const base = slugify(baseTitle) || slugify(fallbackCode) || 'learning-object';
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const duplicate = await findLearningObjectBySlug(candidate);
    if (!duplicate?.id) return candidate;
  }
  throw new LearningManagementError(500, 'Unable to generate unique learning object slug');
}

function resolveExpectedUpdatedAt(body: any, headers: any = {}) {
  const payload = extractBody(body);
  const expected = payload?.expectedUpdatedAt
    ?? headers?.['if-unmodified-since']
    ?? headers?.['x-revision-updated-at'];
  const text = toText(expected);
  if (!text) return null;
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) {
    throw new LearningManagementError(400, 'expectedUpdatedAt is invalid');
  }
  return new Date(parsed).toISOString();
}

function assertOptimisticConcurrency(existing: any, expectedUpdatedAt: string | null) {
  if (!expectedUpdatedAt) return;
  const current = toText(existing?.updatedAt);
  if (!current) return;
  if (new Date(current).toISOString() !== new Date(expectedUpdatedAt).toISOString()) {
    throw new LearningManagementError(409, 'Learning Object has been modified by another session');
  }
}

function getRelationOptionQueryConfig(uid: string) {
  const orderBy = [{ title: 'asc' }, { code: 'asc' }, { id: 'asc' }];

  switch (uid) {
    case KNOWLEDGE_NODE_UID:
      return {
        orderBy,
        populate: {
          subject: { select: ['id', 'documentId', 'code', 'title'] },
          grade: { select: ['id', 'documentId', 'code', 'title'] },
        },
      };
    case SKILL_UID:
    case FORMULA_UID:
    case VISUAL_ASSET_UID:
      return {
        orderBy,
        populate: {
          subject: { select: ['id', 'documentId', 'code', 'title'] },
          grade: { select: ['id', 'documentId', 'code', 'title'] },
          knowledgeNode: { select: ['id', 'documentId', 'code', 'title'] },
        },
      };
    case SUBJECT_UID:
    case GRADE_UID:
    default:
      return {
        orderBy,
      };
  }
}

function getRelationSearchFields(uid: string) {
  switch (uid) {
    case SUBJECT_UID:
    case GRADE_UID:
    case KNOWLEDGE_NODE_UID:
    case SKILL_UID:
    case FORMULA_UID:
    case VISUAL_ASSET_UID:
      return ['code', 'title', 'description']
    default:
      return ['code', 'title', 'description']
  }
}

function buildPagination(query: any) {
  const page = toPositiveInt(query?.page, 1) || 1;
  const pageSize = toPositiveInt(query?.pageSize, 10) || 10;
  const start = (page - 1) * pageSize;
  return { page, pageSize, start };
}

function toRelationIdList(value: unknown): Array<number | string> {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => extractRelationRef(item))
    .filter((item) => item !== null && item !== undefined && item !== '');
}

function mapRelationIds(value: unknown): Array<number | string> {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => normalizeId(item))
    .filter((item) => item !== null && item !== undefined && item !== '');
}

async function ensureEntityInTenant(uid: string, ref: unknown, tenantId: number | string, label: string) {
  if (ref === null || ref === undefined || ref === '') return null;
  const entity = await findEntityByRef(uid, ref, {
    tenant: {
      select: ['id', 'documentId'],
    },
  });
  if (!entity) {
    throw new LearningManagementError(400, `${label} is invalid`);
  }

  const entityTenantRef = extractRelationRef(entity?.tenant);
  if (String(entityTenantRef || '') !== String(tenantId)) {
    throw new LearningManagementError(403, `${label} does not belong to current tenant`);
  }

  return entity;
}

async function ensureEntityListInTenant(uid: string, refs: unknown[], tenantId: number | string, label: string) {
  const entities = [];
  for (const ref of refs || []) {
    const entity = await ensureEntityInTenant(uid, ref, tenantId, label);
    if (entity) entities.push(entity);
  }
  return entities;
}

async function ensureUploadFileExists(ref: unknown, label: string) {
  if (ref === null || ref === undefined || ref === '') return null;
  const entity = await findEntityByRef(UPLOAD_FILE_UID, ref);
  if (!entity) {
    throw new LearningManagementError(400, `${label} is invalid`);
  }
  return entity;
}

async function findLearningObjectOrThrow(id: unknown, tenantId: number | string) {
  const where = whereByParam(id);
  if (!where) {
    throw new LearningManagementError(400, 'Learning Object id is invalid');
  }

  const row = await strapi.db.query(LEARNING_OBJECT_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: {
      subject: { select: ['id', 'documentId', 'code', 'title'] },
      grade: { select: ['id', 'documentId', 'code', 'title'] },
      knowledgeNodes: { select: ['id', 'documentId', 'code', 'title'] },
      prerequisites: { select: ['id', 'documentId', 'code', 'title'] },
      skills: { select: ['id', 'documentId', 'code', 'title'] },
      formulas: { select: ['id', 'documentId', 'code', 'title'] },
      visualAssets: { select: ['id', 'documentId', 'code', 'title'] },
      contentBlocks: {
        populate: {
          formula: { select: ['id', 'documentId', 'code', 'title'] },
          question: { select: ['id', 'documentId', 'code', 'title'] },
          visualAsset: { select: ['id', 'documentId', 'code', 'title'] },
          media: true,
        },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
      },
      questions: {
        populate: {
          subject: { select: ['id', 'documentId', 'code', 'title'] },
          grade: { select: ['id', 'documentId', 'code', 'title'] },
          knowledgeNode: { select: ['id', 'documentId', 'code', 'title'] },
          questionImageAsset: getFileAssetPopulateConfig(),
          skills: { select: ['id', 'documentId', 'code', 'title'] },
          formulas: { select: ['id', 'documentId', 'code', 'title'] },
          options: {
            select: ['id', 'documentId', 'label', 'value', 'content', 'isCorrect', 'order', 'explanation'],
            populate: {
              imageAsset: getFileAssetPopulateConfig(),
            },
          },
          stimulus: {
            select: ['id', 'documentId', 'code', 'title', 'type', 'instruction', 'content', 'stimulusStatus'],
            populate: {
              audioAsset: getFileAssetPopulateConfig(),
              imageAsset: getFileAssetPopulateConfig(),
            },
          },
        },
      },
    },
  });

  if (!row) {
    throw new LearningManagementError(404, 'Learning Object not found');
  }

  return row;
}

async function listRelationOptions(uid: string, tenantId: number | string, options: any = {}) {
  const whereClauses: any[] = [];
  const search = toText(options?.q);
  const code = toText(options?.code);
  if (code) {
    whereClauses.push({ code: { $eq: code } });
  }
  if (search) {
    const searchFields = getRelationSearchFields(uid)
    whereClauses.push({
      $or: searchFields.map((fieldName) => ({ [fieldName]: { $containsi: search } })),
    });
  }

  if (options?.subject) {
    whereClauses.push({ subject: { id: { $eq: options.subject } } });
  }
  if (options?.grade) {
    whereClauses.push({ grade: { id: { $eq: options.grade } } });
  }
  if (options?.knowledgeNode) {
    whereClauses.push({ knowledgeNode: { id: { $eq: options.knowledgeNode } } });
  }

  const where = mergeTenantWhere(whereClauses.length > 0 ? { $and: whereClauses } : {}, tenantId);
  const queryConfig = getRelationOptionQueryConfig(uid);

  if (toPositiveInt(options?.page) !== null || toPositiveInt(options?.pageSize) !== null) {
    const { page, pageSize, start } = buildPagination(options);
    const [rows, total] = await Promise.all([
      strapi.db.query(uid).findMany({
        where,
        offset: start,
        limit: pageSize,
        ...queryConfig,
      }),
      strapi.db.query(uid).count({ where }),
    ]);

    return {
      data: (rows || []).map((row: any) => ({
        ...normalizeOption(row),
        description: row?.description || '',
        order: Number(row?.order || 0),
        status: row?.gradeStatus || row?.subjectStatus || row?.knowledgeNodeStatus || row?.skillStatus || row?.formulaStatus || row?.visualAssetStatus || '',
        updatedAt: row?.updatedAt || null,
        createdAt: row?.createdAt || null,
        gradeStatus: row?.gradeStatus || '',
        subject: mapSimpleRelation(row?.subject),
        grade: mapSimpleRelation(row?.grade),
        knowledgeNode: mapSimpleRelation(row?.knowledgeNode),
        type: row?.type || '',
        latex: row?.latex || '',
        plainText: row?.plainText || '',
        examples: row?.examples ?? null,
        formulaStatus: row?.formulaStatus || '',
      })),
      meta: {
        pagination: {
          page,
          pageSize,
          pageCount: Math.max(1, Math.ceil(total / pageSize)),
          total,
        },
      },
    };
  }

  const rows = await strapi.db.query(uid).findMany({
    where,
    ...queryConfig,
  });

  return (rows || []).map((row: any) => ({
    ...normalizeOption(row),
    description: row?.description || '',
    order: Number(row?.order || 0),
    status: row?.gradeStatus || row?.subjectStatus || row?.knowledgeNodeStatus || row?.skillStatus || row?.formulaStatus || row?.visualAssetStatus || '',
    updatedAt: row?.updatedAt || null,
    createdAt: row?.createdAt || null,
    gradeStatus: row?.gradeStatus || '',
    subject: mapSimpleRelation(row?.subject),
    grade: mapSimpleRelation(row?.grade),
    knowledgeNode: mapSimpleRelation(row?.knowledgeNode),
    type: row?.type || '',
    latex: row?.latex || '',
    plainText: row?.plainText || '',
    examples: row?.examples ?? null,
    formulaStatus: row?.formulaStatus || '',
  }));
}

export function getTenantIdFromContext(ctx: any) {
  return resolveCurrentTenantId(ctx);
}

export async function getLearningManagementBootstrap(tenantId: number | string) {
  const [subjects, grades, knowledgeNodes, skills, formulas, visualAssets] = await Promise.all([
    listRelationOptions(SUBJECT_UID, tenantId),
    listRelationOptions(GRADE_UID, tenantId),
    listRelationOptions(KNOWLEDGE_NODE_UID, tenantId),
    listRelationOptions(SKILL_UID, tenantId),
    listRelationOptions(FORMULA_UID, tenantId),
    listRelationOptions(VISUAL_ASSET_UID, tenantId),
  ]);

  return {
    subjects,
    grades,
    knowledgeNodes,
    skills,
    formulas,
    visualAssets,
    learningObjectStatuses: ['draft', 'active', 'archived'],
    difficulties: ['easy', 'medium', 'hard'],
    contentBlockTypes: ['text', 'html', 'image', 'video', 'audio', 'question', 'formula', 'example', 'exercise', 'interactive', 'summary'],
    contentBlockStatuses: ['active', 'hidden', 'archived'],
    questionTypes: ['single_choice', 'multiple_choice', 'true_false', 'short_answer', 'essay', 'ordering', 'matching', 'fill_blank'],
    questionStatuses: ['draft', 'active', 'archived'],
    stimulusTypes: ['text', 'audio', 'image', 'mixed'],
    stimulusStatuses: ['draft', 'active', 'archived'],
    subjectStatuses: ['active', 'archived'],
    gradeStatuses: ['active', 'archived'],
    skillStatuses: ['active', 'archived'],
    formulaStatuses: ['active', 'archived'],
    knowledgeNodeStatuses: ['active', 'archived'],
    visualAssetStatuses: ['active', 'archived'],
  };
}

export async function listLearningObjects(query: any, tenantId: number | string) {
  const { page, pageSize, start } = buildPagination(query);
  const q = toText(query?.q);
  const whereClauses: any[] = [];

  if (q) {
    whereClauses.push({
      $or: [
        { code: { $containsi: q } },
        { title: { $containsi: q } },
        { description: { $containsi: q } },
      ],
    });
  }

  const subjectId = toText(query?.subjectId);
  if (subjectId) whereClauses.push({ subject: whereByParam(subjectId) });

  const gradeId = toText(query?.gradeId);
  if (gradeId) whereClauses.push({ grade: whereByParam(gradeId) });

  const knowledgeNodeId = toText(query?.knowledgeNodeId);
  if (knowledgeNodeId) {
    whereClauses.push({
      knowledgeNodes: whereByParam(knowledgeNodeId),
    });
  }

  const difficulty = toText(query?.difficulty);
  if (difficulty) whereClauses.push({ difficulty });

  const learningObjectStatus = toText(query?.learningObjectStatus);
  if (learningObjectStatus) whereClauses.push({ learningObjectStatus });

  const where = mergeTenantWhere(whereClauses.length > 0 ? { $and: whereClauses } : {}, tenantId);
  const [rows, total] = await Promise.all([
    strapi.db.query(LEARNING_OBJECT_UID).findMany({
      where,
      offset: start,
      limit: pageSize,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      populate: {
        subject: { select: ['id', 'documentId', 'code', 'title'] },
        grade: { select: ['id', 'documentId', 'code', 'title'] },
        knowledgeNodes: { select: ['id', 'documentId', 'code', 'title'] },
        skills: { select: ['id', 'documentId', 'code', 'title'] },
        formulas: { select: ['id', 'documentId', 'code', 'title'] },
        visualAssets: { select: ['id', 'documentId', 'code', 'title'] },
        contentBlocks: { select: ['id', 'documentId', 'type', 'title', 'order'] },
        questions: {
          select: ['id', 'documentId', 'code', 'title', 'type'],
        },
      },
    }),
    strapi.db.query(LEARNING_OBJECT_UID).count({ where }),
  ]);

  return {
    data: (rows || []).map(mapLearningObject),
    meta: {
      pagination: {
        page,
        pageSize,
        pageCount: Math.max(1, Math.ceil(total / pageSize)),
        total,
      },
    },
  };
}

export async function getLearningObjectDetail(id: unknown, tenantId: number | string) {
  const row = await findLearningObjectOrThrow(id, tenantId);
  return mapLearningObject(row);
}

async function sanitizeLearningObjectPayload(body: any, tenantId: number | string, existing?: any) {
  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject ?? existing?.subject, tenantId, 'subject');
  const grade = await ensureEntityInTenant(GRADE_UID, payload.grade ?? existing?.grade, tenantId, 'grade');
  const knowledgeNodes = await ensureEntityListInTenant(KNOWLEDGE_NODE_UID, toRelationIdList(payload.knowledgeNodes), tenantId, 'knowledgeNode');
  const prerequisites = await ensureEntityListInTenant(LEARNING_OBJECT_UID, toRelationIdList(payload.prerequisites), tenantId, 'prerequisite');
  const skills = await ensureEntityListInTenant(SKILL_UID, toRelationIdList(payload.skills), tenantId, 'skill');
  const formulas = await ensureEntityListInTenant(FORMULA_UID, toRelationIdList(payload.formulas), tenantId, 'formula');
  const visualAssets = await ensureEntityListInTenant(VISUAL_ASSET_UID, toRelationIdList(payload.visualAssets), tenantId, 'visualAsset');
  const questions = await ensureEntityListInTenant(QUESTION_UID, toRelationIdList(payload.questions), tenantId, 'question');

  const code = ensureRequiredText(payload.code ?? existing?.code, 'code');
  const title = ensureRequiredText(payload.title ?? existing?.title, 'title');
  const inputSlug = toNullableText(payload.slug ?? existing?.slug);
  const slug = inputSlug || await generateUniqueLearningObjectSlug(title, code);

  return {
    code,
    title: ensureRequiredText(payload.title ?? existing?.title, 'title'),
    slug,
    description: toNullableText(payload.description ?? existing?.description),
    version: toNullableText(payload.version ?? existing?.version),
    learningObjectStatus: toText(payload.learningObjectStatus ?? existing?.learningObjectStatus) || 'draft',
    difficulty: toNullableText(payload.difficulty ?? existing?.difficulty),
    estimatedMinutes: toPositiveInt(payload.estimatedMinutes ?? existing?.estimatedMinutes, null),
    learningObjectives: parseJsonField(payload.learningObjectives ?? existing?.learningObjectives, 'learningObjectives'),
    tags: parseJsonField(payload.tags ?? existing?.tags, 'tags'),
    metadata: parseJsonField(payload.metadata ?? existing?.metadata, 'metadata'),
    subject: subject ? subject.id : null,
    grade: grade ? grade.id : null,
    knowledgeNodes: knowledgeNodes.map((item: any) => item.id),
    prerequisites: prerequisites.map((item: any) => item.id),
    skills: skills.map((item: any) => item.id),
    formulas: formulas.map((item: any) => item.id),
    visualAssets: visualAssets.map((item: any) => item.id),
    questions: questions.map((item: any) => item.id),
    tenant: tenantId,
  };
}

async function sanitizeLearningObjectPatchPayload(body: any, tenantId: number | string, existing: any) {
  const payload = extractBody(body);
  const data: Record<string, unknown> = {};

  if (hasOwn(payload, 'code')) {
    data.code = ensureRequiredText(payload.code, 'code');
  }
  if (hasOwn(payload, 'title')) {
    data.title = ensureRequiredText(payload.title, 'title');
  }
  if (hasOwn(payload, 'slug')) {
    const explicitSlug = toNullableText(payload.slug);
    if (explicitSlug) {
      data.slug = explicitSlug;
    } else {
      const nextTitle = hasOwn(payload, 'title') ? payload.title : existing?.title;
      const nextCode = hasOwn(payload, 'code') ? payload.code : existing?.code;
      data.slug = await generateUniqueLearningObjectSlug(ensureRequiredText(nextTitle, 'title'), ensureRequiredText(nextCode, 'code'));
    }
  }
  if (hasOwn(payload, 'description')) {
    data.description = toNullableText(payload.description);
  }
  if (hasOwn(payload, 'version')) {
    data.version = toNullableText(payload.version);
  }
  if (hasOwn(payload, 'learningObjectStatus')) {
    data.learningObjectStatus = toText(payload.learningObjectStatus) || 'draft';
  }
  if (hasOwn(payload, 'difficulty')) {
    data.difficulty = toNullableText(payload.difficulty);
  }
  if (hasOwn(payload, 'estimatedMinutes')) {
    data.estimatedMinutes = toPositiveInt(payload.estimatedMinutes, null);
  }
  if (hasOwn(payload, 'learningObjectives')) {
    data.learningObjectives = parseJsonField(payload.learningObjectives, 'learningObjectives');
  }
  if (hasOwn(payload, 'tags')) {
    data.tags = parseJsonField(payload.tags, 'tags');
  }
  if (hasOwn(payload, 'metadata')) {
    data.metadata = parseJsonField(payload.metadata, 'metadata');
  }
  if (hasOwn(payload, 'subject')) {
    const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject, tenantId, 'subject');
    data.subject = subject ? subject.id : null;
  }
  if (hasOwn(payload, 'grade')) {
    const grade = await ensureEntityInTenant(GRADE_UID, payload.grade, tenantId, 'grade');
    data.grade = grade ? grade.id : null;
  }
  if (hasOwn(payload, 'knowledgeNodes')) {
    const refs = toRelationIdList(payload.knowledgeNodes);
    const entities = await ensureEntityListInTenant(KNOWLEDGE_NODE_UID, refs, tenantId, 'knowledgeNode');
    data.knowledgeNodes = entities.map((item: any) => item.id);
  }
  if (hasOwn(payload, 'prerequisites')) {
    const refs = toRelationIdList(payload.prerequisites);
    const entities = await ensureEntityListInTenant(LEARNING_OBJECT_UID, refs, tenantId, 'prerequisite');
    data.prerequisites = entities.map((item: any) => item.id);
  }
  if (hasOwn(payload, 'skills')) {
    const refs = toRelationIdList(payload.skills);
    const entities = await ensureEntityListInTenant(SKILL_UID, refs, tenantId, 'skill');
    data.skills = entities.map((item: any) => item.id);
  }
  if (hasOwn(payload, 'formulas')) {
    const refs = toRelationIdList(payload.formulas);
    const entities = await ensureEntityListInTenant(FORMULA_UID, refs, tenantId, 'formula');
    data.formulas = entities.map((item: any) => item.id);
  }
  if (hasOwn(payload, 'visualAssets')) {
    const refs = toRelationIdList(payload.visualAssets);
    const entities = await ensureEntityListInTenant(VISUAL_ASSET_UID, refs, tenantId, 'visualAsset');
    data.visualAssets = entities.map((item: any) => item.id);
  }
  if (hasOwn(payload, 'questions')) {
    const refs = toRelationIdList(payload.questions);
    const entities = await ensureEntityListInTenant(QUESTION_UID, refs, tenantId, 'question');
    data.questions = entities.map((item: any) => item.id);
  }

  return data;
}

export async function createLearningObject(body: any, tenantId: number | string) {
  const data = await sanitizeLearningObjectPayload(body, tenantId);
  const created = await withCodeCreateLock(LEARNING_OBJECT_UID, tenantId, data.code, async () => {
    await ensureLearningObjectCodeUnique(data.code, tenantId);
    return strapi.db.query(LEARNING_OBJECT_UID).create({ data });
  });
  return getLearningObjectDetail(created.id, tenantId);
}

export async function updateLearningObject(id: unknown, body: any, tenantId: number | string) {
  const existing = await findLearningObjectOrThrow(id, tenantId);
  const expectedUpdatedAt = resolveExpectedUpdatedAt(body);
  assertOptimisticConcurrency(existing, expectedUpdatedAt);
  const data = await sanitizeLearningObjectPayload(body, tenantId, existing);
  await ensureLearningObjectCodeUnique(data.code, tenantId, Number(existing.id));
  await strapi.db.query(LEARNING_OBJECT_UID).update({
    where: { id: existing.id },
    data,
  });
  return getLearningObjectDetail(existing.id, tenantId);
}

export async function quickCreateLearningObject(body: any, tenantId: number | string) {
  const payload = extractBody(body);
  const title = ensureRequiredText(payload.title, 'title');
  const description = toNullableText(payload.description);
  const initType = normalizeQuickCreateInitType(payload.initType);

  const code = await generateUniqueLearningObjectCode(tenantId);
  const slug = await generateUniqueLearningObjectSlug(title, code);

  const data = {
    code,
    title,
    slug,
    description,
    version: '1.0',
    learningObjectStatus: 'draft',
    tenant: tenantId,
  } as any;

  const created = await withCodeCreateLock(LEARNING_OBJECT_UID, tenantId, code, async () => {
    await ensureLearningObjectCodeUnique(code, tenantId);
    if (typeof strapi.documents === 'function') {
      return strapi.documents(LEARNING_OBJECT_UID).create({
        data,
        status: 'draft',
      } as any);
    }
    return strapi.db.query(LEARNING_OBJECT_UID).create({ data });
  });

  const learningObject = await findLearningObjectOrThrow(created?.documentId || created?.id, tenantId);

  if (initType !== 'blank') {
    const initialBlockType = initType === 'question' ? 'question' : initType;
    await strapi.db.query(CONTENT_BLOCK_UID).create({
      data: {
        learningObject: learningObject.id,
        type: initialBlockType,
        title: null,
        order: 0,
        content: null,
        htmlContent: null,
        contentBlockStatus: 'active',
        tenant: tenantId,
      },
    });
  }

  return getLearningObjectDetail(learningObject.id, tenantId);
}

export async function patchLearningObject(id: unknown, body: any, tenantId: number | string) {
  const existing = await findLearningObjectOrThrow(id, tenantId);
  const expectedUpdatedAt = resolveExpectedUpdatedAt(body);
  assertOptimisticConcurrency(existing, expectedUpdatedAt);

  const data = await sanitizeLearningObjectPatchPayload(body, tenantId, existing);
  if (Object.keys(data).length === 0) {
    return getLearningObjectDetail(existing.id, tenantId);
  }

  if (Object.prototype.hasOwnProperty.call(data, 'code')) {
    await withCodeCreateLock(LEARNING_OBJECT_UID, tenantId, String(data.code || ''), async () => {
      await ensureLearningObjectCodeUnique(data.code, tenantId, Number(existing.id));
      await strapi.db.query(LEARNING_OBJECT_UID).update({
        where: { id: existing.id },
        data,
      });
    });
  } else {
    await strapi.db.query(LEARNING_OBJECT_UID).update({
      where: { id: existing.id },
      data,
    });
  }

  return getLearningObjectDetail(existing.id, tenantId);
}

export async function publishLearningObject(id: unknown, body: any, tenantId: number | string) {
  const existing = await findLearningObjectOrThrow(id, tenantId);
  const expectedUpdatedAt = resolveExpectedUpdatedAt(body);
  assertOptimisticConcurrency(existing, expectedUpdatedAt);

  if (typeof strapi.documents === 'function' && existing?.documentId) {
    await strapi.documents(LEARNING_OBJECT_UID).update({
      documentId: existing.documentId,
      data: { learningObjectStatus: 'active' },
      status: 'published',
    } as any);
  } else {
    await strapi.db.query(LEARNING_OBJECT_UID).update({
      where: { id: existing.id },
      data: { learningObjectStatus: 'active' },
    });
  }

  return getLearningObjectDetail(existing.documentId || existing.id, tenantId);
}

export async function unpublishLearningObject(id: unknown, body: any, tenantId: number | string) {
  const existing = await findLearningObjectOrThrow(id, tenantId);
  const expectedUpdatedAt = resolveExpectedUpdatedAt(body);
  assertOptimisticConcurrency(existing, expectedUpdatedAt);

  if (typeof strapi.documents === 'function' && existing?.documentId) {
    await strapi.documents(LEARNING_OBJECT_UID).update({
      documentId: existing.documentId,
      data: { learningObjectStatus: 'draft' },
      status: 'draft',
    } as any);
  } else {
    await strapi.db.query(LEARNING_OBJECT_UID).update({
      where: { id: existing.id },
      data: { learningObjectStatus: 'draft' },
    });
  }

  return getLearningObjectDetail(existing.documentId || existing.id, tenantId);
}

export async function archiveLearningObject(id: unknown, body: any, tenantId: number | string) {
  const existing = await findLearningObjectOrThrow(id, tenantId);
  const expectedUpdatedAt = resolveExpectedUpdatedAt(body);
  assertOptimisticConcurrency(existing, expectedUpdatedAt);

  if (typeof strapi.documents === 'function' && existing?.documentId) {
    await strapi.documents(LEARNING_OBJECT_UID).update({
      documentId: existing.documentId,
      data: { learningObjectStatus: 'archived' },
      status: 'draft',
    } as any);
  } else {
    await strapi.db.query(LEARNING_OBJECT_UID).update({
      where: { id: existing.id },
      data: { learningObjectStatus: 'archived' },
    });
  }

  return getLearningObjectDetail(existing.documentId || existing.id, tenantId);
}

export async function deleteLearningObject(id: unknown, tenantId: number | string) {
  const existing = await findLearningObjectOrThrow(id, tenantId);
  const curriculumLinkCount = await countLearningObjectCurriculumLinks(existing.id, tenantId);
  if (curriculumLinkCount > 0) {
    throw new LearningManagementError(409, 'Learning Object cannot be deleted while curriculum links exist');
  }
  await strapi.db.query(LEARNING_OBJECT_UID).delete({ where: { id: existing.id } });
  return { id: existing.id };
}

async function sanitizeSubjectPayload(body: any) {
  const payload = extractBody(body);
  return {
    code: ensureRequiredText(payload.code, 'code'),
    title: ensureRequiredText(payload.title, 'title'),
    description: toNullableText(payload.description),
    subjectStatus: toText(payload.subjectStatus) || 'active',
  };
}

async function sanitizeGradePayload(body: any) {
  const payload = extractBody(body);
  return {
    code: ensureRequiredText(payload.code, 'code'),
    title: ensureRequiredText(payload.title, 'title'),
    order: toNonNegativeInt(payload.order, 0),
    description: toNullableText(payload.description),
    gradeStatus: toText(payload.gradeStatus) || 'active',
  };
}

export async function getSubjects(query: any, tenantId: number | string) {
  return listRelationOptions(SUBJECT_UID, tenantId, query);
}

export async function createSubject(body: any, tenantId: number | string) {
  const payload = await sanitizeSubjectPayload(body);
  const created = await withCodeCreateLock(SUBJECT_UID, tenantId, payload.code, async () => {
    await ensureCodeUniqueForCreate(SUBJECT_UID, payload.code, tenantId, 'Subject');
    return strapi.db.query(SUBJECT_UID).create({ data: { ...payload, tenant: tenantId } });
  });
  const row = await ensureEntityInTenant(SUBJECT_UID, created.id, tenantId, 'subject');
  return normalizeOption(row);
}

export async function updateSubject(id: unknown, body: any, tenantId: number | string) {
  const existing = await ensureEntityInTenant(SUBJECT_UID, id, tenantId, 'subject');
  if (!existing) {
    throw new LearningManagementError(404, 'Subject not found');
  }

  const payload = await sanitizeSubjectPayload(body);
  await strapi.db.query(SUBJECT_UID).update({
    where: { id: existing.id },
    data: payload,
  });

  const row = await ensureEntityInTenant(SUBJECT_UID, existing.id, tenantId, 'subject');
  return normalizeOption(row);
}

export async function deleteSubject(id: unknown, tenantId: number | string) {
  const existing = await ensureEntityInTenant(SUBJECT_UID, id, tenantId, 'subject');
  if (!existing) {
    throw new LearningManagementError(404, 'Subject not found');
  }

  await strapi.db.query(SUBJECT_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function getGrades(query: any, tenantId: number | string) {
  return listRelationOptions(GRADE_UID, tenantId, query);
}

export async function createGrade(body: any, tenantId: number | string) {
  const payload = await sanitizeGradePayload(body);
  const created = await withCodeCreateLock(GRADE_UID, tenantId, payload.code, async () => {
    await ensureCodeUniqueForCreate(GRADE_UID, payload.code, tenantId, 'Grade');
    return strapi.db.query(GRADE_UID).create({
      data: {
        ...payload,
        tenant: tenantId,
      },
    });
  });
  const row = await ensureEntityInTenant(GRADE_UID, created.id, tenantId, 'grade');
  return normalizeOption(row);
}

export async function updateGrade(id: unknown, body: any, tenantId: number | string) {
  const existing = await ensureEntityInTenant(GRADE_UID, id, tenantId, 'grade');
  if (!existing) {
    throw new LearningManagementError(404, 'Grade not found');
  }

  const payload = await sanitizeGradePayload(body);
  await strapi.db.query(GRADE_UID).update({
    where: { id: existing.id },
    data: payload,
  });

  const row = await ensureEntityInTenant(GRADE_UID, existing.id, tenantId, 'grade');
  return normalizeOption(row);
}

export async function deleteGrade(id: unknown, tenantId: number | string) {
  const existing = await ensureEntityInTenant(GRADE_UID, id, tenantId, 'grade');
  if (!existing) {
    throw new LearningManagementError(404, 'Grade not found');
  }

  await strapi.db.query(GRADE_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function getKnowledgeNodes(query: any, tenantId: number | string) {
  return listRelationOptions(KNOWLEDGE_NODE_UID, tenantId, query);
}

export async function createKnowledgeNode(body: any, tenantId: number | string) {
  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject, tenantId, 'subject');
  const grade = await ensureEntityInTenant(GRADE_UID, payload.grade, tenantId, 'grade');
  const parent = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, payload.parent, tenantId, 'parent');
  const code = ensureRequiredText(payload.code, 'code');
  const created = await withCodeCreateLock(KNOWLEDGE_NODE_UID, tenantId, code, async () => {
    await ensureCodeUniqueForCreate(KNOWLEDGE_NODE_UID, code, tenantId, 'Knowledge Node');
    return strapi.db.query(KNOWLEDGE_NODE_UID).create({
      data: {
        code,
        title: ensureRequiredText(payload.title, 'title'),
        description: toNullableText(payload.description),
        subject: subject ? subject.id : null,
        grade: grade ? grade.id : null,
        parent: parent ? parent.id : null,
        order: toNonNegativeInt(payload.order, 0),
        level: toNonNegativeInt(payload.level, 0),
        knowledgeNodeStatus: toText(payload.knowledgeNodeStatus) || 'active',
        tenant: tenantId,
      },
    });
  });
  const row = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, created.id, tenantId, 'knowledgeNode');
  return normalizeOption(row);
}

export async function updateKnowledgeNode(id: unknown, body: any, tenantId: number | string) {
  const existing = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, id, tenantId, 'knowledgeNode');
  if (!existing) {
    throw new LearningManagementError(404, 'Knowledge Node not found');
  }

  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject ?? existing?.subject, tenantId, 'subject');
  const grade = await ensureEntityInTenant(GRADE_UID, payload.grade ?? existing?.grade, tenantId, 'grade');
  const parent = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, payload.parent ?? existing?.parent, tenantId, 'parent');

  await strapi.db.query(KNOWLEDGE_NODE_UID).update({
    where: { id: existing.id },
    data: {
      code: ensureRequiredText(payload.code ?? existing?.code, 'code'),
      title: ensureRequiredText(payload.title ?? existing?.title, 'title'),
      description: toNullableText(payload.description ?? existing?.description),
      subject: subject ? subject.id : null,
      grade: grade ? grade.id : null,
      parent: parent ? parent.id : null,
      order: toNonNegativeInt(payload.order ?? existing?.order, 0),
      level: toNonNegativeInt(payload.level ?? existing?.level, 0),
      knowledgeNodeStatus: toText(payload.knowledgeNodeStatus ?? existing?.knowledgeNodeStatus) || 'active',
      tenant: tenantId,
    },
  });

  const row = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, existing.id, tenantId, 'knowledgeNode');
  return normalizeOption(row);
}

export async function deleteKnowledgeNode(id: unknown, tenantId: number | string) {
  const existing = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, id, tenantId, 'knowledgeNode');
  if (!existing) {
    throw new LearningManagementError(404, 'Knowledge Node not found');
  }

  await strapi.db.query(KNOWLEDGE_NODE_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function getSkills(query: any, tenantId: number | string) {
  return listRelationOptions(SKILL_UID, tenantId, query);
}

export async function createSkill(body: any, tenantId: number | string) {
  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject, tenantId, 'subject');
  const grade = await ensureEntityInTenant(GRADE_UID, payload.grade, tenantId, 'grade');
  const knowledgeNode = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, payload.knowledgeNode, tenantId, 'knowledgeNode');
  const parentSkill = await ensureEntityInTenant(SKILL_UID, payload.parentSkill, tenantId, 'parentSkill');
  const code = ensureRequiredText(payload.code, 'code');
  const created = await withCodeCreateLock(SKILL_UID, tenantId, code, async () => {
    await ensureCodeUniqueForCreate(SKILL_UID, code, tenantId, 'Skill');
    return strapi.db.query(SKILL_UID).create({
      data: {
        code,
        title: ensureRequiredText(payload.title, 'title'),
        description: toNullableText(payload.description),
        subject: subject ? subject.id : null,
        grade: grade ? grade.id : null,
        knowledgeNode: knowledgeNode ? knowledgeNode.id : null,
        parentSkill: parentSkill ? parentSkill.id : null,
        level: ensureRequiredText(payload.level, 'level'),
        skillStatus: toText(payload.skillStatus) || 'active',
        tenant: tenantId,
      },
    });
  });
  const row = await ensureEntityInTenant(SKILL_UID, created.id, tenantId, 'skill');
  return normalizeOption(row);
}

export async function updateSkill(id: unknown, body: any, tenantId: number | string) {
  const existing = await ensureEntityInTenant(SKILL_UID, id, tenantId, 'skill');
  if (!existing) {
    throw new LearningManagementError(404, 'Skill not found');
  }

  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject ?? existing?.subject, tenantId, 'subject');
  const grade = await ensureEntityInTenant(GRADE_UID, payload.grade ?? existing?.grade, tenantId, 'grade');
  const knowledgeNode = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, payload.knowledgeNode ?? existing?.knowledgeNode, tenantId, 'knowledgeNode');
  const parentSkill = await ensureEntityInTenant(SKILL_UID, payload.parentSkill ?? existing?.parentSkill, tenantId, 'parentSkill');

  await strapi.db.query(SKILL_UID).update({
    where: { id: existing.id },
    data: {
      code: ensureRequiredText(payload.code ?? existing?.code, 'code'),
      title: ensureRequiredText(payload.title ?? existing?.title, 'title'),
      description: toNullableText(payload.description ?? existing?.description),
      subject: subject ? subject.id : null,
      grade: grade ? grade.id : null,
      knowledgeNode: knowledgeNode ? knowledgeNode.id : null,
      parentSkill: parentSkill ? parentSkill.id : null,
      level: ensureRequiredText(payload.level ?? existing?.level, 'level'),
      skillStatus: toText(payload.skillStatus ?? existing?.skillStatus) || 'active',
      tenant: tenantId,
    },
  });

  const row = await ensureEntityInTenant(SKILL_UID, existing.id, tenantId, 'skill');
  return normalizeOption(row);
}

export async function deleteSkill(id: unknown, tenantId: number | string) {
  const existing = await ensureEntityInTenant(SKILL_UID, id, tenantId, 'skill');
  if (!existing) {
    throw new LearningManagementError(404, 'Skill not found');
  }

  await strapi.db.query(SKILL_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function getFormulas(query: any, tenantId: number | string) {
  return listRelationOptions(FORMULA_UID, tenantId, query);
}

export async function createFormula(body: any, tenantId: number | string) {
  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject, tenantId, 'subject');
  const grade = await ensureEntityInTenant(GRADE_UID, payload.grade, tenantId, 'grade');
  const knowledgeNode = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, payload.knowledgeNode, tenantId, 'knowledgeNode');
  const created = await strapi.db.query(FORMULA_UID).create({
    data: {
      code: ensureRequiredText(payload.code, 'code'),
      title: ensureRequiredText(payload.title, 'title'),
      description: toNullableText(payload.description),
      latex: toNullableText(payload.latex),
      plainText: toNullableText(payload.plainText),
      examples: parseJsonField(payload.examples, 'examples'),
      formulaStatus: toText(payload.formulaStatus) || 'active',
      subject: subject ? subject.id : null,
      grade: grade ? grade.id : null,
      knowledgeNode: knowledgeNode ? knowledgeNode.id : null,
      tenant: tenantId,
    },
  });
  const row = await ensureEntityInTenant(FORMULA_UID, created.id, tenantId, 'formula');
  return normalizeOption(row);
}

export async function updateFormula(id: unknown, body: any, tenantId: number | string) {
  const existing = await ensureEntityInTenant(FORMULA_UID, id, tenantId, 'formula');
  if (!existing) {
    throw new LearningManagementError(404, 'Formula not found');
  }

  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject ?? existing?.subject, tenantId, 'subject');
  const grade = await ensureEntityInTenant(GRADE_UID, payload.grade ?? existing?.grade, tenantId, 'grade');
  const knowledgeNode = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, payload.knowledgeNode ?? existing?.knowledgeNode, tenantId, 'knowledgeNode');

  await strapi.db.query(FORMULA_UID).update({
    where: { id: existing.id },
    data: {
      code: ensureRequiredText(payload.code ?? existing?.code, 'code'),
      title: ensureRequiredText(payload.title ?? existing?.title, 'title'),
      description: toNullableText(payload.description ?? existing?.description),
      latex: toNullableText(payload.latex ?? existing?.latex),
      plainText: toNullableText(payload.plainText ?? existing?.plainText),
      examples: parseJsonField(payload.examples ?? existing?.examples, 'examples'),
      formulaStatus: toText(payload.formulaStatus ?? existing?.formulaStatus) || 'active',
      subject: subject ? subject.id : null,
      grade: grade ? grade.id : null,
      knowledgeNode: knowledgeNode ? knowledgeNode.id : null,
      tenant: tenantId,
    },
  });

  const row = await ensureEntityInTenant(FORMULA_UID, existing.id, tenantId, 'formula');
  return normalizeOption(row);
}

export async function deleteFormula(id: unknown, tenantId: number | string) {
  const existing = await ensureEntityInTenant(FORMULA_UID, id, tenantId, 'formula');
  if (!existing) {
    throw new LearningManagementError(404, 'Formula not found');
  }

  await strapi.db.query(FORMULA_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function getVisualAssets(query: any, tenantId: number | string) {
  return listRelationOptions(VISUAL_ASSET_UID, tenantId, query);
}

export async function createVisualAsset(body: any, tenantId: number | string) {
  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject, tenantId, 'subject');
  const grade = await ensureEntityInTenant(GRADE_UID, payload.grade, tenantId, 'grade');
  const knowledgeNode = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, payload.knowledgeNode, tenantId, 'knowledgeNode');
  const uploadFile = await ensureUploadFileExists(payload.file, 'file').catch(() => null);
  const created = await strapi.db.query(VISUAL_ASSET_UID).create({
    data: {
      code: toNullableText(payload.code),
      title: ensureRequiredText(payload.title, 'title'),
      type: ensureRequiredText(payload.type, 'type'),
      file: uploadFile ? uploadFile.id : null,
      url: toNullableText(payload.url),
      description: toNullableText(payload.description),
      altText: toNullableText(payload.altText),
      visualAssetStatus: toText(payload.visualAssetStatus) || 'active',
      subject: subject ? subject.id : null,
      grade: grade ? grade.id : null,
      knowledgeNode: knowledgeNode ? knowledgeNode.id : null,
      tenant: tenantId,
    },
  });
  const row = await ensureEntityInTenant(VISUAL_ASSET_UID, created.id, tenantId, 'visualAsset');
  return normalizeOption(row);
}

export async function getContentBlocks(learningObjectId: unknown, tenantId: number | string) {
  const learningObject = await findLearningObjectOrThrow(learningObjectId, tenantId);
  const rows = await strapi.db.query(CONTENT_BLOCK_UID).findMany({
    where: mergeTenantWhere({ learningObject: { id: { $eq: learningObject.id } } }, tenantId),
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    populate: {
      learningObject: { select: ['id', 'documentId', 'code', 'title'] },
      formula: { select: ['id', 'documentId', 'code', 'title'] },
      question: { select: ['id', 'documentId', 'code', 'title'] },
      visualAsset: { select: ['id', 'documentId', 'code', 'title'] },
      media: true,
    },
  });
  return {
    learningObject: mapLearningObject(learningObject),
    blocks: (rows || []).map(mapContentBlock),
  };
}

async function sanitizeContentBlockPayload(body: any, tenantId: number | string, existing?: any) {
  const payload = extractBody(body);
  const learningObject = await findLearningObjectOrThrow(payload.learningObject ?? existing?.learningObject?.id ?? existing?.learningObject, tenantId);
  const formula = await ensureEntityInTenant(FORMULA_UID, payload.formula ?? existing?.formula, tenantId, 'formula');
  const question = await ensureEntityInTenant(QUESTION_UID, payload.question ?? existing?.question, tenantId, 'question');
  const visualAsset = await ensureEntityInTenant(VISUAL_ASSET_UID, payload.visualAsset ?? existing?.visualAsset, tenantId, 'visualAsset');
  const media = await ensureUploadFileExists(payload.media ?? existing?.media, 'media').catch(() => null);

  return {
    learningObject: learningObject.id,
    type: ensureRequiredText(payload.type ?? existing?.type, 'type'),
    title: toNullableText(payload.title ?? existing?.title),
    order: toNonNegativeInt(payload.order ?? existing?.order, 0),
    content: toNullableText(payload.content ?? existing?.content),
    htmlContent: toNullableText(payload.htmlContent ?? existing?.htmlContent),
    formula: formula ? formula.id : null,
    question: question ? question.id : null,
    visualAsset: visualAsset ? visualAsset.id : null,
    media: media ? media.id : null,
    config: parseJsonField(payload.config ?? existing?.config, 'config'),
    contentBlockStatus: toText(payload.contentBlockStatus ?? existing?.contentBlockStatus) || 'active',
    tenant: tenantId,
  };
}

async function findContentBlockOrThrow(id: unknown, tenantId: number | string) {
  const where = whereByParam(id);
  if (!where) throw new LearningManagementError(400, 'Content Block id is invalid');
  const row = await strapi.db.query(CONTENT_BLOCK_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: {
      learningObject: { select: ['id', 'documentId', 'code', 'title'] },
      formula: { select: ['id', 'documentId', 'code', 'title'] },
      question: { select: ['id', 'documentId', 'code', 'title'] },
      visualAsset: { select: ['id', 'documentId', 'code', 'title'] },
      media: true,
    },
  });
  if (!row) throw new LearningManagementError(404, 'Content Block not found');
  return row;
}

export async function createContentBlock(body: any, tenantId: number | string) {
  const data = await sanitizeContentBlockPayload(body, tenantId);
  const created = await strapi.db.query(CONTENT_BLOCK_UID).create({ data });
  const row = await findContentBlockOrThrow(created.id, tenantId);
  return mapContentBlock(row);
}

export async function updateContentBlock(id: unknown, body: any, tenantId: number | string) {
  const existing = await findContentBlockOrThrow(id, tenantId);
  const data = await sanitizeContentBlockPayload(body, tenantId, existing);
  await strapi.db.query(CONTENT_BLOCK_UID).update({ where: { id: existing.id }, data });
  const row = await findContentBlockOrThrow(existing.id, tenantId);
  return mapContentBlock(row);
}

export async function reorderContentBlocks(body: any, tenantId: number | string) {
  const payload = extractBody(body);
  const learningObject = await findLearningObjectOrThrow(payload.learningObject, tenantId);
  const orderedBlockRefs = Array.isArray(payload.orderedBlockIds) ? payload.orderedBlockIds : [];
  if (!orderedBlockRefs.length) {
    throw new LearningManagementError(400, 'orderedBlockIds is required');
  }

  const blocks = [];
  for (const ref of orderedBlockRefs) {
    const block = await findContentBlockOrThrow(ref, tenantId);
    if (Number(block.learningObject?.id || 0) !== Number(learningObject.id)) {
      throw new LearningManagementError(400, 'Content Block does not belong to this Learning Object');
    }
    blocks.push(block);
  }

  await strapi.db.connection.transaction(async (trx: any) => {
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      await strapi.db.query(CONTENT_BLOCK_UID).update({
        where: { id: block.id },
        data: { order: index },
        transacting: trx,
      } as any);
    }
  });

  return getContentBlocks(learningObject.id, tenantId);
}

export async function deleteContentBlock(id: unknown, tenantId: number | string) {
  const existing = await findContentBlockOrThrow(id, tenantId);
  await strapi.db.query(CONTENT_BLOCK_UID).delete({ where: { id: existing.id } });
  return { id: existing.id };
}

export async function listQuestionStimuli(query: any, tenantId: number | string) {
  const q = toText(query?.q || query?.keyword);
  const code = toText(query?.code);
  const type = toText(query?.type);
  const stimulusStatus = toText(query?.stimulusStatus || query?.status);
  const whereClauses: any[] = [];

  if (code) {
    whereClauses.push({ code: { $eq: code } });
  }

  if (q) {
    whereClauses.push({
      $or: [
        { code: { $containsi: q } },
        { title: { $containsi: q } },
        { content: { $containsi: q } },
      ],
    });
  }

  if (type) {
    whereClauses.push({ type });
  }

  if (stimulusStatus) {
    whereClauses.push({ stimulusStatus });
  }

  const where = mergeTenantWhere(whereClauses.length > 0 ? { $and: whereClauses } : {}, tenantId);
  const sort = normalizeSortInput(query?.sort);
  const orderBy = sort.length > 0 ? sort : [{ updatedAt: 'desc' }, { id: 'desc' }];
  const { page, pageSize, start } = buildPagination(query);
  const [rows, total] = await Promise.all([
    strapi.db.query(QUESTION_STIMULUS_UID).findMany({
      where,
      offset: start,
      limit: pageSize,
      orderBy,
      populate: {
        ...getQuestionStimulusPopulateConfig(),
        questions: { select: ['id'] },
      },
    }),
    strapi.db.query(QUESTION_STIMULUS_UID).count({ where }),
  ]);

  return {
    data: (rows || []).map((row: any) => mapQuestionStimulus(row)),
    meta: {
      pagination: {
        page,
        pageSize,
        pageCount: Math.max(1, Math.ceil(total / pageSize)),
        total,
      },
    },
  };
}

export async function getQuestionStimulusDetail(id: unknown, tenantId: number | string) {
  const row = await findQuestionStimulusOrThrow(id, tenantId, { includeQuestions: true });
  return mapQuestionStimulus(row, { includeQuestions: true });
}

export async function createQuestionStimulus(body: any, tenantId: number | string) {
  const data = await sanitizeQuestionStimulusPayload(body, tenantId);
  const created = await withCodeCreateLock(QUESTION_STIMULUS_UID, tenantId, data.code, async () => {
    await ensureQuestionStimulusCodeUnique(data.code, tenantId);
    return strapi.db.query(QUESTION_STIMULUS_UID).create({ data });
  });
  const row = await findQuestionStimulusOrThrow(created.id, tenantId, { includeQuestions: true });
  return mapQuestionStimulus(row, { includeQuestions: true });
}

export async function updateQuestionStimulus(id: unknown, body: any, tenantId: number | string) {
  const existing = await findQuestionStimulusOrThrow(id, tenantId, { includeQuestions: true });
  const data = await sanitizeQuestionStimulusPayload(body, tenantId, existing);
  await ensureQuestionStimulusCodeUnique(data.code, tenantId, Number(existing.id));
  await strapi.db.query(QUESTION_STIMULUS_UID).update({
    where: { id: existing.id },
    data,
  });
  const row = await findQuestionStimulusOrThrow(existing.id, tenantId, { includeQuestions: true });
  return mapQuestionStimulus(row, { includeQuestions: true });
}

export async function deleteQuestionStimulus(id: unknown, tenantId: number | string, options: { deleteUnusedMedia?: boolean } = {}) {
  const existing = await findQuestionStimulusOrThrow(id, tenantId, { includeQuestions: true });
  const usage = await getQuestionStimulusUsage(existing.id, tenantId);

  if (Number(usage.totalLiveReferences || 0) > 0) {
    throw new LearningManagementError(
      409,
      `Question Stimulus is still used by ${usage.questionCount} question(s) and ${usage.partCount} part(s).`,
      usage,
    );
  }

  await strapi.db.query(QUESTION_STIMULUS_UID).delete({ where: { id: existing.id } });

  const deletedMediaAssetIds: Array<string | number> = [];
  const retainedMediaAssets = [] as Array<Record<string, unknown>>;
  if (options.deleteUnusedMedia === true) {
    for (const assetUsage of [usage.media?.audioAsset, usage.media?.imageAsset]) {
      if (!assetUsage?.asset?.id) continue;
      if (assetUsage.canDelete === true) {
        const deletedAssetId = await softDeleteFileAsset(Number(assetUsage.asset.id), tenantId);
        if (deletedAssetId) deletedMediaAssetIds.push(deletedAssetId);
      } else {
        retainedMediaAssets.push(assetUsage);
      }
    }
  }

  return {
    id: normalizeId(existing),
    usage,
    mediaDeletionAttempted: options.deleteUnusedMedia === true,
    deletedMediaAssetIds,
    retainedMediaAssets,
  };
}

export async function getQuestions(query: any, tenantId: number | string) {
  const id = toText(query?.id);
  const q = toText(query?.q);
  const code = toText(query?.code);
  const learningObjectId = toText(query?.learningObjectId);
  const subjectId = toText(query?.subjectId);
  const knowledgeNodeId = toText(query?.knowledgeNodeId || query?.knowledgeNode);
  const gradeId = toText(query?.gradeId);
  const skillId = toText(query?.skillId || query?.skill);
  const stimulusId = toText(query?.stimulusId || query?.stimulus);
  const hasStimulus = toText(query?.hasStimulus).toLowerCase();
  const type = toText(query?.type);
  const difficulty = toText(query?.difficulty);
  const questionStatus = toText(query?.questionStatus);
  const whereClauses: any[] = [];

  if (code) {
    whereClauses.push({ code: { $eq: code } });
  }

  if (id) {
    const where = whereByParam(id);
    if (!where) {
      throw new LearningManagementError(400, 'question id is invalid');
    }
    whereClauses.push(where);
  }

  if (q) {
    whereClauses.push({
      $or: [
        { code: { $containsi: q } },
        { title: { $containsi: q } },
        { questionText: { $containsi: q } },
      ],
    });
  }

  if (learningObjectId) {
    whereClauses.push({ learningObjects: whereByParam(learningObjectId) });
  }

  if (subjectId) {
    whereClauses.push({ subject: whereByParam(subjectId) });
  }

  if (knowledgeNodeId) {
    whereClauses.push({ knowledgeNode: whereByParam(knowledgeNodeId) });
  }

  if (gradeId) {
    whereClauses.push({ grade: whereByParam(gradeId) });
  }

  if (skillId) {
    whereClauses.push({ skills: whereByParam(skillId) });
  }

  if (stimulusId) {
    whereClauses.push({ stimulus: whereByParam(stimulusId) });
  }

  if (hasStimulus === 'true') {
    whereClauses.push({ stimulus: { id: { $notNull: true } } });
  }

  if (hasStimulus === 'false') {
    whereClauses.push({ stimulus: { id: { $null: true } } });
  }

  if (type) {
    whereClauses.push({ type });
  }

  if (difficulty) {
    whereClauses.push({ difficulty });
  }

  if (questionStatus) {
    whereClauses.push({ questionStatus });
  }

  const where = mergeTenantWhere(whereClauses.length > 0 ? { $and: whereClauses } : {}, tenantId);
  const shouldPaginate = toPositiveInt(query?.page) !== null || toPositiveInt(query?.pageSize) !== null;
  const orderBy = normalizeSortInput(query?.sort).length > 0 ? normalizeSortInput(query?.sort) : [{ updatedAt: 'desc' }, { id: 'desc' }];

  if (shouldPaginate) {
    const { page, pageSize, start } = buildPagination(query);
    const [rows, total] = await Promise.all([
      strapi.db.query(QUESTION_UID).findMany({
        where,
        offset: start,
        limit: pageSize,
        orderBy,
        populate: getQuestionPopulateConfig(),
      }),
      countQuestionsSafe(where),
    ]);

    return {
      data: (rows || []).map(mapQuestion),
      meta: {
        pagination: {
          page,
          pageSize,
          pageCount: Math.max(1, Math.ceil(total / pageSize)),
          total,
        },
      },
    };
  }

  const rows = await strapi.db.query(QUESTION_UID).findMany({
    where,
    orderBy,
    populate: getQuestionPopulateConfig(),
  });

  return (rows || []).map(mapQuestion);
}

async function sanitizeQuestionPayload(body: any, tenantId: number | string, existing?: any) {
  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject ?? existing?.subject, tenantId, 'subject');
  const grade = await ensureEntityInTenant(GRADE_UID, payload.grade ?? existing?.grade, tenantId, 'grade');
  const knowledgeNode = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, payload.knowledgeNode ?? existing?.knowledgeNode, tenantId, 'knowledgeNode');
  const stimulusRef = hasOwn(payload, 'stimulus') ? payload.stimulus : existing?.stimulus;
  const stimulus = await ensureEntityInTenant(QUESTION_STIMULUS_UID, stimulusRef, tenantId, 'stimulus');
  const hasQuestionImageAsset = hasOwn(payload, 'questionImageAsset');
  const hasQuestionImageAssetCode = hasOwn(payload, 'questionImageAssetCode');
  const questionImageAssetRef = hasQuestionImageAsset
    ? payload.questionImageAsset
    : hasQuestionImageAssetCode
      ? payload.questionImageAssetCode
      : existing?.questionImageAsset;
  const questionImageAsset = await resolveTenantFileAssetRef(questionImageAssetRef, tenantId, 'questionImageAssetCode');
  const skillRefs = payload.skills !== undefined ? toRelationIdList(payload.skills) : mapRelationIds(existing?.skills);
  const formulaRefs = payload.formulas !== undefined ? toRelationIdList(payload.formulas) : mapRelationIds(existing?.formulas);
  const learningObjectRefs = payload.learningObjects !== undefined ? toRelationIdList(payload.learningObjects) : mapRelationIds(existing?.learningObjects);
  const skills = await ensureEntityListInTenant(SKILL_UID, skillRefs, tenantId, 'skill');
  const formulas = await ensureEntityListInTenant(FORMULA_UID, formulaRefs, tenantId, 'formula');
  const learningObjects = await ensureEntityListInTenant(LEARNING_OBJECT_UID, learningObjectRefs, tenantId, 'learningObject');
  assertFileAssetMimeCategory(questionImageAsset, 'image', 'questionImageAssetCode');
  const questionTextType = normalizeQuestionTextType(payload.questionTextType ?? existing?.questionTextType, 'plain_text');

  return {
    code: ensureRequiredText(payload.code ?? existing?.code, 'code'),
    title: toNullableText(payload.title ?? existing?.title),
    questionText: normalizeQuestionTextContent(payload.questionText ?? existing?.questionText, questionTextType),
    questionTextType,
    type: ensureRequiredText(payload.type ?? existing?.type, 'type'),
    questionImageAsset: questionImageAsset ? questionImageAsset.id : null,
    stimulus: stimulus ? stimulus.id : null,
    subject: subject ? subject.id : null,
    grade: grade ? grade.id : null,
    knowledgeNode: knowledgeNode ? knowledgeNode.id : null,
    difficulty: toNullableText(payload.difficulty ?? existing?.difficulty),
    skills: skills.map((item: any) => item.id),
    formulas: formulas.map((item: any) => item.id),
    learningObjects: learningObjects.map((item: any) => item.id),
    correctAnswer: parseJsonField(payload.correctAnswer ?? existing?.correctAnswer, 'correctAnswer'),
    explanation: toNullableText(payload.explanation ?? existing?.explanation),
    rubric: parseJsonField(payload.rubric ?? existing?.rubric, 'rubric'),
    questionStatus: toText(payload.questionStatus ?? existing?.questionStatus) || 'active',
    tenant: tenantId,
  };
}

async function findQuestionOrThrow(id: unknown, tenantId: number | string) {
  const where = whereByParam(id);
  if (!where) throw new LearningManagementError(400, 'Question id is invalid');
  const row = await strapi.db.query(QUESTION_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: getQuestionPopulateConfig(),
  });
  if (!row) throw new LearningManagementError(404, 'Question not found');
  return row;
}

export async function createQuestion(body: any, tenantId: number | string) {
  const payload = extractBody(body);
  const data = await sanitizeQuestionPayload(payload, tenantId);
  const created = await withCodeCreateLock(QUESTION_UID, tenantId, data.code, async () => {
    await ensureCodeUniqueForCreate(QUESTION_UID, data.code, tenantId, 'Question');
    return strapi.db.query(QUESTION_UID).create({ data });
  });
  const options = Array.isArray(payload.options) ? payload.options : [];

  for (const option of options) {
    await createQuestionOption({
      question: created.id,
      ...option,
    }, tenantId);
  }

  const row = await findQuestionOrThrow(created.id, tenantId);
  return mapQuestion(row);
}

export async function updateQuestion(id: unknown, body: any, tenantId: number | string) {
  const existing = await findQuestionOrThrow(id, tenantId);
  const protection = await getQuestionUsageReasonSummary(Number(existing.id), tenantId);
  if (protection.isBlocked) {
    throw new LearningManagementError(
      409,
      'Question is locked for direct edit because it is already used by protected assessment attempts or historical answer data.',
      {
        reasons: protection.reasons,
        relatedReferences: (protection.references?.assessmentQuestions || []).map((entry) => buildAssessmentReferenceLabel(entry)),
        relatedAttemptSummary: protection.references?.attempts || null,
      },
    );
  }
  const payload = extractBody(body);
  const data = await sanitizeQuestionPayload(payload, tenantId, existing);

  await strapi.db.query(QUESTION_UID).update({
    where: { id: existing.id },
    data,
  });

  if (payload.options !== undefined) {
    const options = Array.isArray(payload.options) ? payload.options : [];
    await replaceQuestionOptions(existing.id, options, tenantId);
  }

  const row = await findQuestionOrThrow(existing.id, tenantId);
  return mapQuestion(row);
}

export async function getQuestionUsageProtection(id: unknown, tenantId: number | string) {
  const existing = await findQuestionOrThrow(id, tenantId);
  const protection = await getQuestionUsageReasonSummary(Number(existing.id), tenantId);
  return {
    question: {
      id: normalizeId(existing),
      documentId: existing?.documentId || null,
      code: existing?.code || '',
      title: existing?.title || '',
    },
    blocked: protection.isBlocked,
    reasons: protection.reasons,
    references: {
      assessmentQuestions: (protection.references?.assessmentQuestions || []).map((entry) => ({
        ...entry,
        label: buildAssessmentReferenceLabel(entry),
      })),
      attempts: protection.references?.attempts || null,
    },
  };
}

export async function deleteQuestion(id: unknown, tenantId: number | string) {
  const existing = await findQuestionOrThrow(id, tenantId);
  const optionIds = Array.isArray(existing?.options)
    ? existing.options.map((item: any) => Number(item?.id || 0)).filter((item: number) => Number.isInteger(item) && item > 0)
    : [];

  for (const optionId of optionIds) {
    await strapi.db.query(QUESTION_OPTION_UID).delete({ where: { id: optionId } });
  }

  await strapi.db.query(QUESTION_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

type BulkDeleteScope = {
  subject: any;
  prefix: string;
};

type QuestionProtectionResult = {
  assessmentQuestionCount: number;
  assessmentAnswerCount: number;
  assessmentAnswerScoreCount: number;
  contentBlockCount: number;
  reasons: string[];
  isBlocked: boolean;
};

function normalizeBulkDeletePrefix(value: unknown) {
  return toText(value);
}

function assertAllowedBulkDeletePrefix(prefix: string) {
  if (!prefix) {
    throw new LearningManagementError(400, 'prefix is required');
  }
  if (!BULK_DELETE_ALLOWED_PREFIXES.includes(prefix)) {
    throw new LearningManagementError(400, `prefix is not allowed. Allowed values: ${BULK_DELETE_ALLOWED_PREFIXES.join(', ')}`);
  }
}

async function resolveBulkDeleteScope(body: any, tenantId: number | string): Promise<BulkDeleteScope> {
  const payload = extractBody(body);
  const subjectRef = payload.subjectId ?? payload.subject;
  const subject = await ensureEntityInTenant(SUBJECT_UID, subjectRef, tenantId, 'subject');
  if (!subject) {
    throw new LearningManagementError(400, 'subject is required');
  }

  const prefix = normalizeBulkDeletePrefix(payload.prefix);
  assertAllowedBulkDeletePrefix(prefix);
  return { subject, prefix };
}

async function getQuestionProtectionResult(questionId: number, tenantId: number | string, options: { transacting?: any } = {}): Promise<QuestionProtectionResult> {
  const transacting = options.transacting;
  const [assessmentQuestionCount, assessmentAnswerCount, assessmentAnswerScoreCount, contentBlockCount] = await Promise.all([
    countRowsSafe(ASSESSMENT_QUESTION_UID, mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId), { transacting }),
    countRowsSafe(ASSESSMENT_ANSWER_UID, mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId), { transacting }),
    countRowsSafe(ASSESSMENT_ANSWER_SCORE_UID, mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId), { transacting }),
    countRowsSafe(CONTENT_BLOCK_UID, mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId), { transacting }),
  ]);

  const reasons: string[] = [];
  if (assessmentQuestionCount > 0) reasons.push(`Đang được tham chiếu bởi ${assessmentQuestionCount} Assessment Question`);
  if (assessmentAnswerCount > 0) reasons.push(`Đang được tham chiếu bởi ${assessmentAnswerCount} Assessment Answer`);
  if (assessmentAnswerScoreCount > 0) reasons.push(`Đang được tham chiếu bởi ${assessmentAnswerScoreCount} Assessment Answer Score`);
  if (contentBlockCount > 0) reasons.push(`Đang được tham chiếu bởi ${contentBlockCount} Content Block`);

  return {
    assessmentQuestionCount: Number(assessmentQuestionCount || 0),
    assessmentAnswerCount: Number(assessmentAnswerCount || 0),
    assessmentAnswerScoreCount: Number(assessmentAnswerScoreCount || 0),
    contentBlockCount: Number(contentBlockCount || 0),
    reasons,
    isBlocked: reasons.length > 0,
  };
}

async function collectBulkDeleteImportedQuestions(scope: BulkDeleteScope, tenantId: number | string) {
  const where = mergeTenantWhere({
    $and: [
      { subject: { id: { $eq: Number(scope.subject.id) } } },
      { code: { $startsWith: scope.prefix } },
    ],
  }, tenantId);

  const rows = await strapi.db.query(QUESTION_UID).findMany({
    where,
    offset: 0,
    limit: BULK_DELETE_MAX_MATCHED_QUESTIONS + 1,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: ['id', 'documentId', 'code', 'title', 'questionStatus'],
  });

  if ((rows || []).length > BULK_DELETE_MAX_MATCHED_QUESTIONS) {
    throw new LearningManagementError(400, `Số lượng câu hỏi khớp vượt giới hạn ${BULK_DELETE_MAX_MATCHED_QUESTIONS}. Vui lòng thu hẹp phạm vi xóa.`);
  }

  const candidates = Array.isArray(rows) ? rows : [];
  const resultRows: any[] = [];
  for (const row of candidates) {
    const questionId = Number(row?.id || 0);
    if (!Number.isInteger(questionId) || questionId <= 0) continue;

    const [optionCount, protection] = await Promise.all([
      countRowsSafe(QUESTION_OPTION_UID, mergeTenantWhere({ question: { id: { $eq: questionId } } }, tenantId)),
      getQuestionProtectionResult(questionId, tenantId),
    ]);

    resultRows.push({
      id: questionId,
      documentId: row?.documentId || null,
      code: row?.code || '',
      title: row?.title || '',
      questionStatus: row?.questionStatus || 'draft',
      optionCount: Number(optionCount || 0),
      blocked: protection.isBlocked,
      reasons: protection.reasons,
      protection,
    });
  }

  return resultRows;
}

type BulkPrefixCleanupScope = {
  subject: any;
  knowledgeNode: any | null;
  findText: string;
  replaceText: string;
  matchMode: 'prefix' | 'all';
  caseSensitive: boolean;
  trimAfterReplace: boolean;
  prefix: string;
};

async function resolveBulkPrefixCleanupScope(body: any, tenantId: number | string): Promise<BulkPrefixCleanupScope> {
  const payload = extractBody(body);
  const subjectRef = payload.subjectId ?? payload.subject;
  const subject = await ensureEntityInTenant(SUBJECT_UID, subjectRef, tenantId, 'subject');
  if (!subject) {
    throw new LearningManagementError(400, 'subject is required');
  }

  const knowledgeNodeRef = payload.knowledgeNodeId ?? payload.knowledgeNode ?? null;
  const knowledgeNode = knowledgeNodeRef ? await ensureEntityInTenant(KNOWLEDGE_NODE_UID, knowledgeNodeRef, tenantId, 'knowledgeNode') : null;
  if (knowledgeNodeRef && !knowledgeNode) {
    throw new LearningManagementError(400, 'knowledgeNode is invalid');
  }

  if (knowledgeNode?.id && subject?.id) {
    const knowledgeNodeWithSubject = await strapi.db.query(KNOWLEDGE_NODE_UID).findOne({
      where: { id: Number(knowledgeNode.id) },
      populate: { subject: { select: ['id', 'documentId', 'code', 'title'] } },
    });
    if (!knowledgeNodeWithSubject?.subject || Number(knowledgeNodeWithSubject.subject.id) !== Number(subject.id)) {
      throw new LearningManagementError(400, 'knowledgeNode must belong to the selected subject');
    }
  }

  const findText = toText(payload.findText ?? payload.prefix ?? payload.searchText ?? '').trim();
  if (!findText) {
    throw new LearningManagementError(400, 'findText is required');
  }

  const replaceText = toText(payload.replaceText ?? payload.replace ?? payload.replacement ?? '');
  const matchMode = (toText(payload.matchMode ?? 'prefix').toLowerCase() === 'all' ? 'all' : 'prefix');
  const caseSensitive = toBoolean(payload.caseSensitive ?? false);
  const trimAfterReplace = toBoolean(payload.trimAfterReplace ?? true);

  return {
    subject,
    knowledgeNode,
    findText,
    replaceText,
    matchMode,
    caseSensitive,
    trimAfterReplace,
    prefix: findText,
  };
}

async function collectBulkPrefixCleanupCandidates(scope: BulkPrefixCleanupScope, tenantId: number | string) {
  const extraFilters: any[] = [{ subject: { id: { $eq: Number(scope.subject.id) } } }];
  if (scope.knowledgeNode?.id) {
    extraFilters.push({ knowledgeNode: { id: { $eq: Number(scope.knowledgeNode.id) } } });
  }

  const where = mergeTenantWhere({ $and: extraFilters }, tenantId);

  const rows = await strapi.db.query(QUESTION_UID).findMany({
    where,
    offset: 0,
    limit: BULK_PREFIX_CLEANUP_MAX_MATCHED_QUESTIONS + 1,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: ['id', 'documentId', 'code', 'title', 'questionText', 'questionTextType', 'questionStatus'],
    populate: {
      subject: { select: ['id', 'documentId', 'code', 'title'] },
      knowledgeNode: { select: ['id', 'documentId', 'code', 'title'] },
    },
  });

  if ((rows || []).length > BULK_PREFIX_CLEANUP_MAX_MATCHED_QUESTIONS) {
    throw new LearningManagementError(400, `Số lượng câu hỏi khớp vượt giới hạn ${BULK_PREFIX_CLEANUP_MAX_MATCHED_QUESTIONS}. Vui lòng thu hẹp phạm vi làm sạch.`);
  }

  const results: any[] = [];
  for (const row of rows || []) {
    const questionId = Number(row?.id || 0);
    if (!Number.isInteger(questionId) || questionId <= 0) continue;

    const beforeText = toText(row?.questionText || '');
    const questionTextType = normalizeQuestionTextType(row?.questionTextType ?? 'plain_text', 'plain_text');
    const searchText = scope.findText;
    let candidateText = beforeText;
    let matched = false;

    if (scope.matchMode === 'prefix') {
      if (questionTextType === 'html') {
        const change = applyBulkFindReplaceToHtml(beforeText, searchText, scope.replaceText, {
          matchMode: 'prefix',
          caseSensitive: scope.caseSensitive,
          trimAfterReplace: scope.trimAfterReplace,
        });
        candidateText = change.result;
        matched = change.matched;
      } else {
        const change = applyBulkFindReplaceToPlainText(beforeText, searchText, scope.replaceText, {
          matchMode: 'prefix',
          caseSensitive: scope.caseSensitive,
          trimAfterReplace: scope.trimAfterReplace,
        });
        candidateText = change.result;
        matched = change.matched;
      }
    } else if (questionTextType === 'html') {
      const change = applyBulkFindReplaceToHtml(beforeText, searchText, scope.replaceText, {
        matchMode: 'all',
        caseSensitive: scope.caseSensitive,
        trimAfterReplace: scope.trimAfterReplace,
      });
      candidateText = change.result;
      matched = change.matched;
    } else {
      const change = applyBulkFindReplaceToPlainText(beforeText, searchText, scope.replaceText, {
        matchMode: 'all',
        caseSensitive: scope.caseSensitive,
        trimAfterReplace: scope.trimAfterReplace,
      });
      candidateText = change.result;
      matched = change.matched;
    }

    if (!matched) {
      results.push({
        id: questionId,
        documentId: row?.documentId || null,
        code: row?.code || '',
        title: row?.title || '',
        questionStatus: row?.questionStatus || 'draft',
        knowledgeNode: mapSimpleRelation(row?.knowledgeNode),
        before: beforeText,
        after: beforeText,
        status: 'skipped',
        reason: 'Chuỗi tìm kiếm không xuất hiện trong nội dung câu hỏi',
        reasons: ['Chuỗi tìm kiếm không xuất hiện trong nội dung câu hỏi'],
        relatedReferences: [],
      });
      continue;
    }

    if (normalizeComparableText(beforeText) === normalizeComparableText(candidateText)) {
      results.push({
        id: questionId,
        documentId: row?.documentId || null,
        code: row?.code || '',
        title: row?.title || '',
        questionStatus: row?.questionStatus || 'draft',
        knowledgeNode: mapSimpleRelation(row?.knowledgeNode),
        before: beforeText,
        after: candidateText,
        status: 'unchanged',
        reason: 'Nội dung sau thay thế không thay đổi',
        reasons: ['Nội dung sau thay thế không thay đổi'],
        relatedReferences: [],
      });
      continue;
    }

    const protection = await getQuestionUsageReasonSummary(questionId, tenantId);
    if (protection.isBlocked) {
      const relatedAssessmentRefs = (protection.references?.assessmentQuestions || []).map((item) => buildAssessmentReferenceLabel(item));
      results.push({
        id: questionId,
        documentId: row?.documentId || null,
        code: row?.code || '',
        title: row?.title || '',
        questionStatus: row?.questionStatus || 'draft',
        knowledgeNode: mapSimpleRelation(row?.knowledgeNode),
        before: beforeText,
        after: candidateText,
        status: 'blocked',
        reason: protection.reasons.join('; '),
        reasons: protection.reasons,
        relatedReferences: relatedAssessmentRefs,
        relatedAttemptSummary: protection.references?.attempts || null,
      });
      continue;
    }

    const relatedAssessmentRefs = (protection.references?.assessmentQuestions || []).map((item) => buildAssessmentReferenceLabel(item));
    results.push({
      id: questionId,
      documentId: row?.documentId || null,
      code: row?.code || '',
      title: row?.title || '',
      questionStatus: row?.questionStatus || 'draft',
      knowledgeNode: mapSimpleRelation(row?.knowledgeNode),
      before: beforeText,
      after: candidateText,
      status: 'eligible',
      reason: 'Sẵn sàng cập nhật',
      reasons: ['Sẵn sàng cập nhật'],
      relatedReferences: relatedAssessmentRefs,
      relatedAttemptSummary: protection.references?.attempts || null,
    });
  }

  return results;
}

export async function previewBulkPrefixCleanupQuestions(body: any, tenantId: number | string) {
  const scope = await resolveBulkPrefixCleanupScope(body, tenantId);
  const rows = await collectBulkPrefixCleanupCandidates(scope, tenantId);
  const matchedRows = rows.filter((row) => row.status !== 'skipped');
  const blockedRows = rows.filter((row) => row.status === 'blocked');
  const unsafeRows = rows.filter((row) => row.status === 'unsafe');
  const eligibleRows = rows.filter((row) => row.status === 'eligible');
  const unchangedRows = rows.filter((row) => row.status === 'unchanged');

  const previewToken = createBulkPrefixCleanupPreviewToken(tenantId, {
    subjectId: scope.subject?.id || '',
    knowledgeNodeId: scope.knowledgeNode?.id || null,
    prefix: scope.findText,
    replaceText: scope.replaceText,
    matchMode: scope.matchMode,
    caseSensitive: scope.caseSensitive,
    trimAfterReplace: scope.trimAfterReplace,
    matchedCount: matchedRows.length,
    cleanableCount: eligibleRows.length,
  });

  return {
    tenantId: String(tenantId),
    scope: {
      subject: mapSimpleRelation(scope.subject),
      knowledgeNode: mapSimpleRelation(scope.knowledgeNode),
      findText: scope.findText,
      replaceText: scope.replaceText,
      matchMode: scope.matchMode,
      caseSensitive: scope.caseSensitive,
      trimAfterReplace: scope.trimAfterReplace,
      prefix: scope.findText,
    },
    previewToken,
    matchedCount: matchedRows.length,
    cleanableCount: eligibleRows.length,
    blockedCount: blockedRows.length,
    unsafeCount: unsafeRows.length,
    skippedCount: rows.filter((row) => row.status === 'skipped').length,
    unchangedCount: unchangedRows.length,
    totalCount: rows.length,
    results: rows.map((row) => ({
      id: row.id,
      documentId: row.documentId,
      code: row.code,
      title: row.title,
      questionStatus: row.questionStatus,
      knowledgeNode: row.knowledgeNode,
      before: row.before,
      after: row.after,
      status: row.status,
      reason: row.reason,
      reasons: Array.isArray(row.reasons) ? row.reasons : [row.reason].filter(Boolean),
      relatedReferences: Array.isArray(row.relatedReferences) ? row.relatedReferences : [],
      relatedAttemptSummary: row.relatedAttemptSummary || null,
    })),
  };
}

export async function executeBulkPrefixCleanupQuestions(body: any, tenantId: number | string, options: { performedBy?: number | null } = {}) {
  const scope = await resolveBulkPrefixCleanupScope(body, tenantId);
  const preview = await previewBulkPrefixCleanupQuestions(body, tenantId);

  if (body?.previewToken && body.previewToken !== preview.previewToken) {
    throw new LearningManagementError(400, 'previewToken is invalid or stale. Please preview again before executing.');
  }

  const eligibleRows = Array.isArray(preview.results) ? preview.results.filter((row) => row.status === 'eligible') : [];
  const updatedQuestions: any[] = [];
  const blockedQuestions: any[] = [];
  const failedQuestions: any[] = [];
  let updatedCount = 0;

  for (const item of eligibleRows) {
    const questionId = Number(item?.id || 0);
    if (!Number.isInteger(questionId) || questionId <= 0) {
      failedQuestions.push({ id: item?.id || null, code: item?.code || '', reason: 'Question id không hợp lệ tại thời điểm cập nhật' });
      continue;
    }

    try {
      const currentQuestion = await strapi.db.query(QUESTION_UID).findOne({
        where: mergeTenantWhere({
          $and: [
            { id: { $eq: questionId } },
            { subject: { id: { $eq: Number(scope.subject.id) } } },
            ...(scope.knowledgeNode ? [{ knowledgeNode: { id: { $eq: Number(scope.knowledgeNode.id) } } }] : []),
          ],
        }, tenantId),
        select: ['id', 'documentId', 'code', 'title', 'questionText', 'questionTextType', 'questionStatus'],
      });

      if (!currentQuestion?.id) {
        blockedQuestions.push({ id: questionId, code: item?.code || '', reason: 'Không còn thuộc phạm vi thanh toán tại thời điểm thực thi' });
        continue;
      }

      const protection = await getQuestionUsageReasonSummary(questionId, tenantId);
      if (protection.isBlocked) {
        blockedQuestions.push({
          id: questionId,
          documentId: currentQuestion?.documentId || item?.documentId || null,
          code: currentQuestion?.code || item?.code || '',
          title: currentQuestion?.title || item?.title || '',
          reasons: protection.reasons,
          relatedReferences: (protection.references?.assessmentQuestions || []).map((entry) => buildAssessmentReferenceLabel(entry)),
          relatedAttemptSummary: protection.references?.attempts || null,
        });
        continue;
      }

      const rawText = toText(currentQuestion?.questionText || '');
      const questionTextType = normalizeQuestionTextType(currentQuestion?.questionTextType ?? 'plain_text', 'plain_text');
      const replacement = questionTextType === 'html'
        ? applyBulkFindReplaceToHtml(rawText, scope.findText, scope.replaceText, {
            matchMode: scope.matchMode,
            caseSensitive: scope.caseSensitive,
            trimAfterReplace: scope.trimAfterReplace,
          })
        : applyBulkFindReplaceToPlainText(rawText, scope.findText, scope.replaceText, {
            matchMode: scope.matchMode,
            caseSensitive: scope.caseSensitive,
            trimAfterReplace: scope.trimAfterReplace,
          });
      const nextText = replacement.result;

      if (!replacement.matched || normalizeComparableText(rawText) === normalizeComparableText(nextText)) {
        blockedQuestions.push({
          id: questionId,
          documentId: currentQuestion?.documentId || item?.documentId || null,
          code: currentQuestion?.code || item?.code || '',
          title: currentQuestion?.title || item?.title || '',
          reasons: ['Không có thay đổi nào cần cập nhật'],
        });
        continue;
      }

      if (!replacement.matched) {
        blockedQuestions.push({
          id: questionId,
          documentId: currentQuestion?.documentId || item?.documentId || null,
          code: currentQuestion?.code || item?.code || '',
          title: currentQuestion?.title || item?.title || '',
          reasons: ['Chuỗi tìm kiếm không còn xuất hiện ở thời điểm thực thi'],
        });
        continue;
      }

      await strapi.db.query(QUESTION_UID).update({
        where: { id: questionId },
        data: {
          questionText: nextText,
          questionTextType: questionTextType,
        },
      });

      updatedQuestions.push({
        id: questionId,
        documentId: currentQuestion?.documentId || item?.documentId || null,
        code: currentQuestion?.code || item?.code || '',
        title: currentQuestion?.title || item?.title || '',
        before: rawText,
        after: nextText,
      });
      updatedCount += 1;
    } catch (error: any) {
      failedQuestions.push({
        id: item?.id || null,
        documentId: item?.documentId || null,
        code: item?.code || '',
        title: item?.title || '',
        reason: toText(error?.message) || 'Lỗi không xác định',
      });
    }
  }

  strapi.log.info('[learning-management] bulk prefix cleanup questions', {
    tenantId: String(tenantId),
    subjectId: String(scope.subject?.id || ''),
    knowledgeNodeId: scope.knowledgeNode ? String(scope.knowledgeNode.id) : null,
    prefix: scope.prefix,
    matchedCount: Number(preview.matchedCount || 0),
    cleanableCount: Number(preview.cleanableCount || 0),
    updatedCount,
    blockedCount: blockedQuestions.length,
    failedCount: failedQuestions.length,
    performedBy: Number(options.performedBy || 0) || null,
    performedAt: new Date().toISOString(),
  });

  return {
    tenantId: String(tenantId),
    scope: preview.scope,
    previewToken: preview.previewToken,
    requested: {
      matchedCount: Number(preview.matchedCount || 0),
      cleanableCount: Number(preview.cleanableCount || 0),
      blockedCount: Number(preview.blockedCount || 0),
      unsafeCount: Number(preview.unsafeCount || 0),
    },
    result: {
      updatedCount,
      blockedCount: blockedQuestions.length,
      failedCount: failedQuestions.length,
    },
    updatedQuestions,
    blockedQuestions,
    failedQuestions,
  };
}

export async function previewBulkDeleteImportedQuestions(body: any, tenantId: number | string) {
  const scope = await resolveBulkDeleteScope(body, tenantId);
  const rows = await collectBulkDeleteImportedQuestions(scope, tenantId);
  const blockedRows = rows.filter((row) => row.blocked);
  const deletableRows = rows.filter((row) => !row.blocked);
  const estimatedOptionDeleteCount = deletableRows.reduce((total, row) => total + Number(row.optionCount || 0), 0);

  return {
    tenantId: String(tenantId),
    allowedPrefixes: BULK_DELETE_ALLOWED_PREFIXES,
    scope: {
      subject: mapSimpleRelation(scope.subject),
      prefix: scope.prefix,
    },
    limits: {
      maxMatchedQuestions: BULK_DELETE_MAX_MATCHED_QUESTIONS,
      blockedDetailsLimit: BULK_DELETE_MAX_BLOCKED_DETAILS,
    },
    matchedCount: rows.length,
    deletableCount: deletableRows.length,
    blockedCount: blockedRows.length,
    estimatedOptionDeleteCount,
    deletableQuestions: deletableRows.map((row) => ({
      id: row.id,
      documentId: row.documentId,
      code: row.code,
      title: row.title,
      questionStatus: row.questionStatus,
      optionCount: row.optionCount,
    })),
    blockedQuestions: blockedRows.slice(0, BULK_DELETE_MAX_BLOCKED_DETAILS).map((row) => ({
      id: row.id,
      documentId: row.documentId,
      code: row.code,
      title: row.title,
      questionStatus: row.questionStatus,
      reasons: row.reasons,
    })),
  };
}

export async function executeBulkDeleteImportedQuestions(body: any, tenantId: number | string, options: { performedBy?: number | null } = {}) {
  const scope = await resolveBulkDeleteScope(body, tenantId);
  const preview = await previewBulkDeleteImportedQuestions(body, tenantId);
  const deletableQuestions = Array.isArray(preview.deletableQuestions) ? preview.deletableQuestions : [];

  const blocked: Array<Record<string, unknown>> = [];
  const failed: Array<Record<string, unknown>> = [];
  const deleted: Array<Record<string, unknown>> = [];
  let deletedOptionCount = 0;

  for (const item of deletableQuestions) {
    const questionId = Number(item?.id || 0);
    if (!Number.isInteger(questionId) || questionId <= 0) {
      failed.push({ id: item?.id || null, code: item?.code || '', reason: 'Question id không hợp lệ tại thời điểm xóa' });
      continue;
    }

    try {
      const deleteResult = await strapi.db.connection.transaction(async (trx: any) => {
        const scopedQuestion = await strapi.db.query(QUESTION_UID).findOne({
          where: mergeTenantWhere({
            $and: [
              { id: { $eq: questionId } },
              { subject: { id: { $eq: Number(scope.subject.id) } } },
              { code: { $startsWith: scope.prefix } },
            ],
          }, tenantId),
          select: ['id', 'documentId', 'code', 'title', 'questionStatus'],
          ...(trx ? { transacting: trx } : {}),
        });

        if (!scopedQuestion?.id) {
          return {
            type: 'blocked',
            question: item,
            reason: 'Không còn thuộc phạm vi xóa tại thời điểm thực thi',
          };
        }

        const protection = await getQuestionProtectionResult(Number(scopedQuestion.id), tenantId, { transacting: trx });
        if (protection.isBlocked) {
          return {
            type: 'blocked',
            question: scopedQuestion,
            reasons: protection.reasons,
          };
        }

        const optionRows = await strapi.db.query(QUESTION_OPTION_UID).findMany({
          where: mergeTenantWhere({ question: { id: { $eq: Number(scopedQuestion.id) } } }, tenantId),
          select: ['id'],
          ...(trx ? { transacting: trx } : {}),
        });

        for (const option of optionRows || []) {
          await strapi.db.query(QUESTION_OPTION_UID).delete({
            where: { id: Number(option.id) },
            ...(trx ? { transacting: trx } : {}),
          });
        }

        await strapi.db.query(QUESTION_UID).delete({
          where: { id: Number(scopedQuestion.id) },
          ...(trx ? { transacting: trx } : {}),
        });

        return {
          type: 'deleted',
          question: scopedQuestion,
          deletedOptions: Array.isArray(optionRows) ? optionRows.length : 0,
        };
      });

      if (deleteResult?.type === 'blocked') {
        const blockedResult: any = deleteResult;
        blocked.push({
          id: blockedResult?.question?.id || item?.id || null,
          documentId: blockedResult?.question?.documentId || item?.documentId || null,
          code: blockedResult?.question?.code || item?.code || '',
          title: blockedResult?.question?.title || item?.title || '',
          reasons: Array.isArray(blockedResult?.reasons) ? blockedResult.reasons : [blockedResult?.reason || 'Question bị chặn bởi ràng buộc dữ liệu'],
        });
        continue;
      }

      if (deleteResult?.type === 'deleted') {
        deleted.push({
          id: deleteResult?.question?.id || item?.id || null,
          documentId: deleteResult?.question?.documentId || item?.documentId || null,
          code: deleteResult?.question?.code || item?.code || '',
          title: deleteResult?.question?.title || item?.title || '',
          deletedOptions: Number(deleteResult?.deletedOptions || 0),
        });
        deletedOptionCount += Number(deleteResult?.deletedOptions || 0);
        continue;
      }

      failed.push({
        id: item?.id || null,
        documentId: item?.documentId || null,
        code: item?.code || '',
        title: item?.title || '',
        reason: 'Kết quả xóa không xác định',
      });
    } catch (error: any) {
      failed.push({
        id: item?.id || null,
        documentId: item?.documentId || null,
        code: item?.code || '',
        title: item?.title || '',
        reason: toText(error?.message) || 'Lỗi không xác định',
      });
    }
  }

  strapi.log.info('[learning-management] bulk delete imported questions', {
    tenantId: String(tenantId),
    subjectId: String(scope.subject?.id || ''),
    subjectCode: scope.subject?.code || '',
    prefix: scope.prefix,
    requestedMatchedCount: Number(preview.matchedCount || 0),
    requestedDeletableCount: Number(preview.deletableCount || 0),
    deletedCount: deleted.length,
    blockedCount: blocked.length,
    failedCount: failed.length,
    deletedOptionCount,
    performedBy: Number(options.performedBy || 0) || null,
    performedAt: new Date().toISOString(),
  });

  return {
    tenantId: String(tenantId),
    allowedPrefixes: BULK_DELETE_ALLOWED_PREFIXES,
    scope: preview.scope,
    requested: {
      matchedCount: Number(preview.matchedCount || 0),
      deletableCount: Number(preview.deletableCount || 0),
      blockedCount: Number(preview.blockedCount || 0),
      estimatedOptionDeleteCount: Number(preview.estimatedOptionDeleteCount || 0),
    },
    result: {
      deletedCount: deleted.length,
      blockedCount: blocked.length,
      failedCount: failed.length,
      deletedOptionCount,
    },
    deletedQuestions: deleted,
    blockedQuestions: blocked,
    failedQuestions: failed,
  };
}

export async function createQuestionOption(body: any, tenantId: number | string) {
  const payload = extractBody(body);
  const question = await ensureEntityInTenant(QUESTION_UID, payload.question, tenantId, 'question');
  if (!question) throw new LearningManagementError(400, 'question is required');
  const imageAsset = await resolveTenantFileAssetRef(payload.imageAsset, tenantId, 'imageAsset');
  assertFileAssetMimeCategory(imageAsset, 'image', 'imageAsset');

  if (!hasMeaningfulOptionValue({ ...payload, imageAsset })) {
    throw new LearningManagementError(400, 'Question option must include at least one of label, value, content, or imageAsset');
  }

  const created = await strapi.db.query(QUESTION_OPTION_UID).create({
    data: {
      question: question.id,
      label: toNullableText(payload.label),
      value: toNullableText(payload.value),
      content: toNullableText(payload.content),
      imageAsset: imageAsset ? imageAsset.id : null,
      isCorrect: toBoolean(payload.isCorrect, false),
      order: toNonNegativeInt(payload.order, 0),
      explanation: toNullableText(payload.explanation),
      tenant: tenantId,
    },
  });

  const row = await strapi.db.query(QUESTION_OPTION_UID).findOne({ where: { id: created.id }, populate: { imageAsset: getFileAssetPopulateConfig() } });
  return mapQuestionOption(row);
}

export async function attachQuestionToLearningObject(learningObjectId: unknown, questionId: unknown, tenantId: number | string) {
  const learningObject = await findLearningObjectOrThrow(learningObjectId, tenantId);
  const question = await findQuestionOrThrow(questionId, tenantId);
  const currentIds = Array.isArray(learningObject?.questions)
    ? learningObject.questions.map((item: any) => item.id)
    : [];
  const nextIds = [...new Set([...currentIds, question.id])];

  await strapi.db.query(LEARNING_OBJECT_UID).update({
    where: { id: learningObject.id },
    data: {
      questions: nextIds,
    },
  });

  return getLearningObjectDetail(learningObject.id, tenantId);
}

export async function detachQuestionFromLearningObject(learningObjectId: unknown, questionId: unknown, tenantId: number | string) {
  const learningObject = await findLearningObjectOrThrow(learningObjectId, tenantId);
  const questionWhere = whereByParam(questionId);
  const question = await strapi.db.query(QUESTION_UID).findOne({ where: mergeTenantWhere(questionWhere, tenantId) });
  if (!question) throw new LearningManagementError(404, 'Question not found');

  const currentIds = Array.isArray(learningObject?.questions)
    ? learningObject.questions.map((item: any) => item.id)
    : [];
  const nextIds = currentIds.filter((item: any) => String(item) !== String(question.id));

  await strapi.db.query(LEARNING_OBJECT_UID).update({
    where: { id: learningObject.id },
    data: {
      questions: nextIds,
    },
  });

  return getLearningObjectDetail(learningObject.id, tenantId);
}
