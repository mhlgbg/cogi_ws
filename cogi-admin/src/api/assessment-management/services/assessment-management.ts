import { extractRelationRef, findEntityByRef, mergeTenantWhere, normalizeSortInput, resolveCurrentTenantId, toRelationKey, toText, whereByParam } from '../../../utils/tenant-scope';

const ASSESSMENT_UID = 'api::assessment.assessment';
const ASSESSMENT_VERSION_UID = 'api::assessment-version.assessment-version';
const ASSESSMENT_SECTION_UID = 'api::assessment-section.assessment-section';
const ASSESSMENT_QUESTION_UID = 'api::assessment-question.assessment-question';
const ASSESSMENT_SPEAKING_CRITERION_UID = 'api::assessment-speaking-criterion.assessment-speaking-criterion';
const ASSESSMENT_CAMPAIGN_RULE_UID = 'api::assessment-campaign-rule.assessment-campaign-rule';
const ASSESSMENT_ATTEMPT_UID = 'api::assessment-attempt.assessment-attempt';
const QUESTION_UID = 'api::question.question';
const QUESTION_STIMULUS_UID = 'api::question-stimulus.question-stimulus';
const QUESTION_OPTION_UID = 'api::question-option.question-option';
const FILE_ASSET_UID = 'api::file-asset.file-asset';
const SUBJECT_UID = 'api::subject.subject';
const KNOWLEDGE_NODE_UID = 'api::knowledge-node.knowledge-node';
const SKILL_UID = 'api::skill.skill';
const TENANT_UID = 'api::tenant.tenant';

const CEFR_LEVELS = ['PRE_A1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
type CefrLevel = (typeof CEFR_LEVELS)[number];

class AssessmentManagementError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const PUBLISHED_VERSION_METADATA_FIELDS = ['title', 'description', 'instructions'] as const;
const ASSESSMENT_VERSION_CLONE_MODES = ['full', 'structure_only'] as const;
type AssessmentVersionCloneMode = (typeof ASSESSMENT_VERSION_CLONE_MODES)[number];

function extractBody(body: any) {
  if (body?.data && typeof body.data === 'object' && !Array.isArray(body.data)) return body.data;
  if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  return {};
}

function normalizeId(row: any) {
  return row?.documentId || row?.id;
}

function toNullableText(value: unknown): string | null {
  const text = toText(value);
  return text || null;
}

function normalizeHtmlContentType(value: unknown): 'plain_text' | 'html' {
  return toText(value).toLowerCase() === 'html' ? 'html' : 'plain_text';
}

function normalizeQuestionDisplayMode(value: unknown): 'single' | 'all' | 'inline_fill' {
  const normalized = toText(value).toLowerCase();
  if (normalized === 'all') return 'all';
  if (normalized === 'inline_fill') return 'inline_fill';
  return 'single';
}

function normalizeQuestionLayoutContentType(_: unknown): 'html' {
  return 'html';
}

function ensureRequiredText(value: unknown, fieldName: string) {
  const text = toText(value);
  if (!text) {
    throw new AssessmentManagementError(400, `${fieldName} is required`);
  }
  return text;
}

function parseOptionalInteger(value: unknown, fieldName: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new AssessmentManagementError(400, `${fieldName} must be an integer`);
  return parsed;
}

function parseRequiredInteger(value: unknown, fieldName: string): number {
  const parsed = parseOptionalInteger(value, fieldName);
  if (parsed === null) throw new AssessmentManagementError(400, `${fieldName} is required`);
  return parsed;
}

function parseOptionalDecimal(value: unknown, fieldName: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new AssessmentManagementError(400, `${fieldName} must be a valid number`);
  return parsed;
}

function parseBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = toText(value).toLowerCase();
  if (!text) return fallback;
  return ['true', '1', 'yes', 'on'].includes(text);
}

function parseJsonField(value: unknown, fieldName: string) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value === 'object') return value;
  const text = toText(value);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new AssessmentManagementError(400, `${fieldName} must be valid JSON`);
  }
}

function hasOwnField(source: Record<string, unknown>, fieldName: string) {
  return Object.prototype.hasOwnProperty.call(source, fieldName);
}

function compareCefrLevel(from: CefrLevel | null, to: CefrLevel | null) {
  if (!from || !to) return 0;
  return CEFR_LEVELS.indexOf(from) - CEFR_LEVELS.indexOf(to);
}

function validateCefrValue(value: unknown, fieldName: string): CefrLevel | null {
  const text = toText(value).toUpperCase();
  if (!text) return null;
  if (!CEFR_LEVELS.includes(text as CefrLevel)) {
    throw new AssessmentManagementError(400, `${fieldName} is invalid`);
  }
  return text as CefrLevel;
}

function parseAssessmentVersionCloneMode(value: unknown): AssessmentVersionCloneMode {
  const mode = toText(value).toLowerCase();
  if (!mode) return 'full';
  if ((ASSESSMENT_VERSION_CLONE_MODES as readonly string[]).includes(mode)) {
    return mode as AssessmentVersionCloneMode;
  }
  throw new AssessmentManagementError(400, 'mode must be one of: full, structure_only');
}

function buildPagination(query: any) {
  const page = Math.max(1, Number(query?.page || 1) || 1);
  const pageSize = Math.max(1, Math.min(100, Number(query?.pageSize || 10) || 10));
  const start = (page - 1) * pageSize;
  return { page, pageSize, start };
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

function getFileAssetResponse(row: any) {
  if (!row) return null;
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    moduleKey: row?.moduleKey || '',
    originalName: row?.originalName || '',
    fileName: row?.fileName || '',
    extension: row?.extension || '',
    mimeType: row?.mimeType || '',
    size: row?.size || null,
    provider: row?.provider || '',
    relativePath: row?.relativePath || '',
    url: row?.url || '',
    status: row?.status || '',
    isPublic: row?.isPublic !== false,
  };
}

function mapQuestionOption(row: any) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    label: row?.label || '',
    value: row?.value || '',
    content: row?.content || '',
    imageAsset: getFileAssetResponse(row?.imageAsset),
    isCorrect: row?.isCorrect === true,
    order: Number(row?.order || 0),
    explanation: row?.explanation || '',
  };
}

function mapQuestionStimulus(row: any) {
  if (!row) return null;
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    title: row?.title || '',
    type: row?.type || '',
    instruction: row?.instruction || '',
    content: row?.content || '',
    contentType: toText(row?.contentType).toLowerCase() === 'html' ? 'html' : 'plain_text',
    audioAsset: getFileAssetResponse(row?.audioAsset),
    imageAsset: getFileAssetResponse(row?.imageAsset),
    stimulusStatus: row?.stimulusStatus || 'draft',
  };
}

function mapQuestion(row: any) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    title: row?.title || '',
    questionText: row?.questionText || '',
    questionTextType: toText(row?.questionTextType).toLowerCase() === 'html' ? 'html' : 'plain_text',
    type: row?.type || '',
    difficulty: row?.difficulty || '',
    correctAnswer: row?.correctAnswer ?? null,
    explanation: row?.explanation || '',
    rubric: row?.rubric ?? null,
    questionStatus: row?.questionStatus || 'draft',
    questionImageAssetCode: row?.questionImageAsset?.code || null,
    questionImageAsset: getFileAssetResponse(row?.questionImageAsset),
    subject: mapSimpleRelation(row?.subject),
    grade: mapSimpleRelation(row?.grade),
    knowledgeNode: mapSimpleRelation(row?.knowledgeNode),
    skills: Array.isArray(row?.skills) ? row.skills.map(mapSimpleRelation) : [],
    formulas: Array.isArray(row?.formulas) ? row.formulas.map(mapSimpleRelation) : [],
    stimulus: mapQuestionStimulus(row?.stimulus),
    options: Array.isArray(row?.options) ? row.options.map(mapQuestionOption) : [],
  };
}

function mapAssessmentQuestion(row: any) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    createdAt: row?.createdAt || null,
    order: Number(row?.order || 0),
    points: row?.points ?? 1,
    required: row?.required !== false,
    audioPlayLimit: row?.audioPlayLimit ?? null,
    allowSeek: row?.allowSeek !== false,
    minListenRatioBeforeAnswer: row?.minListenRatioBeforeAnswer ?? null,
    minWords: row?.minWords ?? null,
    maxWords: row?.maxWords ?? null,
    config: row?.config ?? null,
    question: mapQuestion(row?.question),
  };
}

function mapAssessmentSection(row: any) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    title: row?.title || '',
    description: row?.description || '',
    instruction: row?.instruction || '',
    instructionContentType: normalizeHtmlContentType(row?.instructionContentType),
    instructionImageAssetCode: row?.instructionImageAsset?.code || null,
    instructionImageAsset: getFileAssetResponse(row?.instructionImageAsset),
    stimulusCode: row?.stimulus?.code || null,
    stimulus: mapQuestionStimulus(row?.stimulus),
    questionDisplayMode: normalizeQuestionDisplayMode(row?.questionDisplayMode),
    questionLayoutContent: row?.questionLayoutContent || '',
    questionLayoutContentType: normalizeQuestionLayoutContentType(row?.questionLayoutContentType),
    shuffleQuestions: row?.shuffleQuestions === true,
    audioPlayLimit: row?.audioPlayLimit ?? null,
    order: Number(row?.order || 0),
    skill: mapSimpleRelation(row?.skill),
    assessmentQuestions: Array.isArray(row?.questions) ? row.questions.map(mapAssessmentQuestion) : [],
  };
}

function mapAssessmentSpeakingCriterion(row: any) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    label: row?.label || '',
    description: row?.description || '',
    guidance: row?.guidance || '',
    order: Number(row?.order || 0),
    maxScore: row?.maxScore ?? null,
    weight: row?.weight ?? null,
    required: row?.required !== false,
    status: row?.status || 'active',
    assessmentVersion: mapSimpleRelation(row?.assessmentVersion),
  };
}

function mapAssessmentVersion(row: any, options: { includeSections?: boolean } = {}) {
  const sectionStats = summarizeAssessmentSections(row?.sections || []);
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    version: Number(row?.version || 0),
    title: row?.title || '',
    description: row?.description || '',
    versionStatus: row?.versionStatus || 'draft',
    durationMinutes: row?.durationMinutes ?? null,
    gradeFrom: row?.gradeFrom ?? null,
    gradeTo: row?.gradeTo ?? null,
    candidateLevelFrom: row?.candidateLevelFrom || null,
    candidateLevelTo: row?.candidateLevelTo || null,
    resultMode: row?.resultMode || 'provisional',
    requiresSpeaking: row?.requiresSpeaking !== false,
    requiresTeacherConfirmation: row?.requiresTeacherConfirmation !== false,
    ceilingLevel: row?.ceilingLevel || null,
    instructions: row?.instructions || '',
    assessment: mapSimpleRelation(row?.assessment),
    speakingCriteria: Array.isArray(row?.speakingCriteria) ? row.speakingCriteria.map(mapAssessmentSpeakingCriterion) : undefined,
    sections: options.includeSections && Array.isArray(row?.sections) ? row.sections.map(mapAssessmentSection) : undefined,
    sectionCount: sectionStats.totalSections,
    questionCount: sectionStats.totalQuestions,
    totalPoints: sectionStats.totalPoints,
  };
}

function getSectionAssessmentQuestions(section: any) {
  if (Array.isArray(section?.assessmentQuestions)) return section.assessmentQuestions;
  if (Array.isArray(section?.questions)) return section.questions;
  return [];
}

function summarizeAssessmentSections(sections: any[]) {
  return (Array.isArray(sections) ? sections : []).reduce((result, section) => {
    const rawAssessmentQuestions = getSectionAssessmentQuestions(section);
    const dedupedAssessmentQuestions = [] as any[];
    const seenIds = new Set<string>();
    for (const item of rawAssessmentQuestions) {
      const key = String(item?.documentId || item?.id || '').trim();
      if (!key) {
        dedupedAssessmentQuestions.push(item);
        continue;
      }
      if (seenIds.has(key)) continue;
      seenIds.add(key);
      dedupedAssessmentQuestions.push(item);
    }

    const assessmentQuestions = dedupedAssessmentQuestions;
    const totalPoints = assessmentQuestions.reduce((sum: number, item: any) => sum + Number(item?.points || 0), 0);
    return {
      totalSections: result.totalSections + 1,
      totalQuestions: result.totalQuestions + assessmentQuestions.length,
      totalPoints: result.totalPoints + totalPoints,
    };
  }, { totalSections: 0, totalQuestions: 0, totalPoints: 0 });
}

function mapAssessment(row: any, options: { includeVersions?: boolean } = {}) {
  return {
    id: normalizeId(row),
    documentId: row?.documentId || null,
    code: row?.code || '',
    name: row?.name || '',
    description: row?.description || '',
    assessmentType: row?.assessmentType || 'placement',
    status: row?.status || 'draft',
    subject: mapSimpleRelation(row?.subject),
    versions: options.includeVersions && Array.isArray(row?.versions)
      ? row.versions.map((item: any) => mapAssessmentVersion(item))
      : undefined,
  };
}

function toConnectRelation(ref: unknown) {
  const relationRef = extractRelationRef(ref);
  if (relationRef === null || relationRef === undefined || relationRef === '') return null;
  return { connect: [relationRef] };
}

async function ensureEntityInTenant(uid: string, ref: unknown, tenantId: number | string, label: string, populate?: unknown) {
  if (ref === null || ref === undefined || ref === '') return null;
  const entity = await findEntityByRef(uid, ref, populate ?? {
    tenant: { select: ['id', 'documentId'] },
  });
  if (!entity) throw new AssessmentManagementError(400, `${label} is invalid`);
  const entityTenantRef = extractRelationRef(entity?.tenant);
  if (String(entityTenantRef || '') !== String(tenantId)) {
    throw new AssessmentManagementError(403, `${label} does not belong to current tenant`);
  }
  return entity;
}

async function ensureAssessmentCodeUnique(code: string, tenantId: number | string, existingId?: number | null) {
  const duplicate = await strapi.db.query(ASSESSMENT_UID).findOne({
    where: mergeTenantWhere({ code: { $eq: code } }, tenantId),
    select: ['id'],
  });
  if (duplicate?.id && Number(duplicate.id) !== Number(existingId || 0)) {
    throw new AssessmentManagementError(409, 'Assessment code already exists in this tenant');
  }
}

async function ensureAssessmentVersionCodeUnique(code: string, tenantId: number | string, existingId?: number | null) {
  const duplicate = await strapi.db.query(ASSESSMENT_VERSION_UID).findOne({
    where: mergeTenantWhere({ code: { $eq: code } }, tenantId),
    select: ['id'],
  });
  if (duplicate?.id && Number(duplicate.id) !== Number(existingId || 0)) {
    throw new AssessmentManagementError(409, 'Assessment Version code already exists in this tenant');
  }
}

async function ensureAssessmentVersionNumberUnique(assessmentId: number, version: number, tenantId: number | string, existingId?: number | null) {
  const duplicate = await strapi.db.query(ASSESSMENT_VERSION_UID).findOne({
    where: mergeTenantWhere({
      assessment: { id: { $eq: assessmentId } },
      version: { $eq: version },
    }, tenantId),
    select: ['id'],
  });
  if (duplicate?.id && Number(duplicate.id) !== Number(existingId || 0)) {
    throw new AssessmentManagementError(409, 'Assessment version number already exists for this assessment');
  }
}

async function ensureSectionCodeUnique(assessmentVersionId: number, code: string, tenantId: number | string, existingId?: number | null) {
  const duplicate = await strapi.db.query(ASSESSMENT_SECTION_UID).findOne({
    where: mergeTenantWhere({
      assessmentVersion: { id: { $eq: assessmentVersionId } },
      code: { $eq: code },
    }, tenantId),
    select: ['id'],
  });
  if (duplicate?.id && Number(duplicate.id) !== Number(existingId || 0)) {
    throw new AssessmentManagementError(409, 'Assessment Section code already exists in this version');
  }
}

async function ensureAssessmentQuestionUnique(sectionId: number, questionId: number, tenantId: number | string, existingId?: number | null) {
  const section = await findAssessmentSectionOrThrow(sectionId, tenantId, { includeQuestions: true });
  const assessmentQuestions = Array.isArray(section?.questions) ? section.questions : [];
  const duplicate = assessmentQuestions.find((item: any) => {
    const currentId = Number(item?.id || 0);
    const linkedQuestionId = Number(extractRelationRef(item?.question) || item?.question?.id || 0);
    if (!Number.isInteger(linkedQuestionId) || linkedQuestionId <= 0) return false;
    if (currentId && currentId === Number(existingId || 0)) return false;
    return linkedQuestionId === Number(questionId);
  });
  if (duplicate?.id) {
    throw new AssessmentManagementError(409, 'Question is already assigned to this section');
  }
}

async function ensureSpeakingCriterionCodeUnique(assessmentVersionId: number, code: string, tenantId: number | string, existingId?: number | null) {
  const duplicate = await strapi.db.query(ASSESSMENT_SPEAKING_CRITERION_UID).findOne({
    where: mergeTenantWhere({
      assessmentVersion: { id: { $eq: assessmentVersionId } },
      code: { $eq: code },
    }, tenantId),
    select: ['id'],
  });
  if (duplicate?.id && Number(duplicate.id) !== Number(existingId || 0)) {
    throw new AssessmentManagementError(409, 'Speaking criterion code already exists in this assessment version');
  }
}

async function findAssessmentOrThrow(id: unknown, tenantId: number | string, options: { includeVersions?: boolean } = {}) {
  const where = whereByParam(id);
  if (!where) throw new AssessmentManagementError(400, 'Assessment id is invalid');
  const row = await strapi.db.query(ASSESSMENT_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: {
      subject: { select: ['id', 'documentId', 'code', 'title'] },
      versions: options.includeVersions ? {
        select: ['id', 'documentId', 'code', 'version', 'title', 'versionStatus', 'durationMinutes', 'gradeFrom', 'gradeTo', 'candidateLevelFrom', 'candidateLevelTo', 'resultMode', 'requiresSpeaking', 'requiresTeacherConfirmation', 'ceilingLevel'],
        orderBy: [{ version: 'desc' }, { id: 'desc' }],
        populate: {
          sections: {
            select: ['id'],
            populate: {
              questions: { select: ['id', 'documentId', 'points'] },
            },
          },
        },
      } : undefined,
    },
  });
  if (!row) throw new AssessmentManagementError(404, 'Assessment not found');
  return row;
}

function getAssessmentVersionDetailPopulate() {
  return {
    assessment: { select: ['id', 'documentId', 'code', 'name', 'assessmentType', 'status'] },
    speakingCriteria: {
      select: ['id', 'documentId', 'code', 'label', 'description', 'guidance', 'order', 'maxScore', 'weight', 'required', 'status'],
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    },
    sections: {
      populate: {
        skill: { select: ['id', 'documentId', 'code', 'title'] },
        instructionImageAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
        stimulus: {
          populate: {
            audioAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
            imageAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
          },
        },
        questions: {
          populate: {
            question: {
              populate: {
                subject: { select: ['id', 'documentId', 'code', 'title'] },
                grade: { select: ['id', 'documentId', 'code', 'title'] },
                knowledgeNode: { select: ['id', 'documentId', 'code', 'title'] },
                skills: { select: ['id', 'documentId', 'code', 'title'] },
                formulas: { select: ['id', 'documentId', 'code', 'title'] },
                questionImageAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
                stimulus: {
                  populate: {
                    audioAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
                    imageAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
                  },
                },
                options: {
                  populate: {
                    imageAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
                  },
                },
              },
            },
          },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    },
  };
}

async function findAssessmentVersionOrThrow(id: unknown, tenantId: number | string, options: { includeSections?: boolean } = {}) {
  const where = whereByParam(id);
  if (!where) throw new AssessmentManagementError(400, 'Assessment Version id is invalid');
  const row = await strapi.db.query(ASSESSMENT_VERSION_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: options.includeSections ? getAssessmentVersionDetailPopulate() : {
      assessment: { select: ['id', 'documentId', 'code', 'name'] },
    },
  });
  if (!row) throw new AssessmentManagementError(404, 'Assessment Version not found');
  return row;
}

async function findAssessmentSectionOrThrow(id: unknown, tenantId: number | string, options: { includeQuestions?: boolean } = {}) {
  const where = whereByParam(id);
  if (!where) throw new AssessmentManagementError(400, 'Assessment Section id is invalid');
  const row = await strapi.db.query(ASSESSMENT_SECTION_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: {
      skill: { select: ['id', 'documentId', 'code', 'title'] },
      instructionImageAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
      stimulus: {
        populate: {
          audioAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
          imageAsset: { select: ['id', 'documentId', 'code', 'moduleKey', 'originalName', 'fileName', 'mimeType', 'url', 'relativePath', 'provider', 'status', 'isPublic'] },
        },
      },
      assessmentVersion: {
        select: ['id', 'documentId', 'code', 'versionStatus'],
        populate: {
          assessment: {
            select: ['id', 'documentId', 'code', 'name'],
            populate: {
              subject: { select: ['id', 'documentId', 'code', 'title'] },
            },
          },
        },
      },
      questions: options.includeQuestions ? {
        populate: {
          question: {
            select: ['id', 'documentId', 'code', 'title', 'questionText', 'questionTextType', 'type', 'questionStatus'],
          },
        },
      } : undefined,
    },
  });
  if (!row) throw new AssessmentManagementError(404, 'Assessment Section not found');
  return row;
}

function resolveAssessmentSubjectFromSection(section: any) {
  const assessmentVersion = section?.assessmentVersion;
  const assessment = assessmentVersion?.assessment;
  const subject = assessment?.subject;
  return {
    assessmentVersion,
    assessment,
    subject,
    subjectId: Number(extractRelationRef(subject) || subject?.id || 0) || null,
  };
}

async function findAssessmentSpeakingCriterionOrThrow(id: unknown, tenantId: number | string) {
  const where = whereByParam(id);
  if (!where) throw new AssessmentManagementError(400, 'Assessment Speaking Criterion id is invalid');
  const row = await strapi.db.query(ASSESSMENT_SPEAKING_CRITERION_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: {
      assessmentVersion: { select: ['id', 'documentId', 'code', 'versionStatus', 'requiresSpeaking'] },
    },
  });
  if (!row) throw new AssessmentManagementError(404, 'Assessment Speaking Criterion not found');
  return row;
}

async function findAssessmentQuestionOrThrow(id: unknown, tenantId: number | string) {
  const where = whereByParam(id);
  if (!where) throw new AssessmentManagementError(400, 'Assessment Question id is invalid');
  const row = await strapi.db.query(ASSESSMENT_QUESTION_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: {
      section: {
        populate: {
          assessmentVersion: { select: ['id', 'documentId', 'versionStatus'] },
        },
      },
      question: { select: ['id', 'documentId', 'code', 'title', 'type', 'questionStatus'] },
    },
  });
  if (!row) throw new AssessmentManagementError(404, 'Assessment Question not found');
  return row;
}

function ensureVersionDraft(version: any) {
  if (toText(version?.versionStatus) !== 'draft') {
    throw new AssessmentManagementError(409, 'Only draft assessment versions can be structurally modified');
  }
}

function validateVersionRange(data: any) {
  const gradeFrom = data?.gradeFrom ?? null;
  const gradeTo = data?.gradeTo ?? null;
  if (gradeFrom !== null && gradeTo !== null && Number(gradeFrom) > Number(gradeTo)) {
    throw new AssessmentManagementError(400, 'gradeFrom must be less than or equal to gradeTo');
  }
  const candidateLevelFrom = data?.candidateLevelFrom || null;
  const candidateLevelTo = data?.candidateLevelTo || null;
  if (candidateLevelFrom && candidateLevelTo && compareCefrLevel(candidateLevelFrom, candidateLevelTo) > 0) {
    throw new AssessmentManagementError(400, 'candidateLevelFrom must be less than or equal to candidateLevelTo');
  }
}

function validateAssessmentQuestionConfig(data: any) {
  const minWords = data?.minWords ?? null;
  const maxWords = data?.maxWords ?? null;
  if (minWords !== null && maxWords !== null && Number(minWords) > Number(maxWords)) {
    throw new AssessmentManagementError(400, 'minWords must be less than or equal to maxWords');
  }
  const audioPlayLimit = data?.audioPlayLimit ?? null;
  if (audioPlayLimit !== null && Number(audioPlayLimit) < 1) {
    throw new AssessmentManagementError(400, 'audioPlayLimit must be greater than or equal to 1');
  }
  const minListenRatioBeforeAnswer = data?.minListenRatioBeforeAnswer ?? null;
  if (minListenRatioBeforeAnswer !== null) {
    const ratio = Number(minListenRatioBeforeAnswer);
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
      throw new AssessmentManagementError(400, 'minListenRatioBeforeAnswer must be between 0 and 1');
    }
  }
}

async function sanitizeAssessmentPayload(body: any, tenantId: number | string, existing?: any) {
  const payload = extractBody(body);
  const subject = await ensureEntityInTenant(SUBJECT_UID, payload.subject ?? existing?.subject, tenantId, 'subject');
  return {
    code: ensureRequiredText(payload.code ?? existing?.code, 'code'),
    name: ensureRequiredText(payload.name ?? existing?.name, 'name'),
    description: toNullableText(payload.description ?? existing?.description),
    assessmentType: toText(payload.assessmentType ?? existing?.assessmentType) || 'placement',
    status: toText(payload.status ?? existing?.status) || 'draft',
    subject: subject ? subject.id : null,
    tenant: tenantId,
  };
}

async function sanitizeAssessmentVersionPayload(body: any, tenantId: number | string, existing?: any) {
  const payload = extractBody(body);
  const assessment = await ensureEntityInTenant(ASSESSMENT_UID, payload.assessment ?? existing?.assessment, tenantId, 'assessment');
  const data = {
    code: ensureRequiredText(payload.code ?? existing?.code, 'code'),
    version: parseRequiredInteger(payload.version ?? existing?.version, 'version'),
    title: ensureRequiredText(payload.title ?? existing?.title, 'title'),
    description: toNullableText(payload.description ?? existing?.description),
    assessment: assessment ? assessment.id : null,
    versionStatus: toText(payload.versionStatus ?? existing?.versionStatus) || 'draft',
    durationMinutes: parseOptionalInteger(payload.durationMinutes ?? existing?.durationMinutes, 'durationMinutes'),
    gradeFrom: parseOptionalInteger(payload.gradeFrom ?? existing?.gradeFrom, 'gradeFrom'),
    gradeTo: parseOptionalInteger(payload.gradeTo ?? existing?.gradeTo, 'gradeTo'),
    candidateLevelFrom: validateCefrValue(payload.candidateLevelFrom ?? existing?.candidateLevelFrom, 'candidateLevelFrom'),
    candidateLevelTo: validateCefrValue(payload.candidateLevelTo ?? existing?.candidateLevelTo, 'candidateLevelTo'),
    resultMode: toText(payload.resultMode ?? existing?.resultMode) || 'provisional',
    requiresSpeaking: parseBoolean(payload.requiresSpeaking ?? existing?.requiresSpeaking, true),
    requiresTeacherConfirmation: parseBoolean(payload.requiresTeacherConfirmation ?? existing?.requiresTeacherConfirmation, true),
    ceilingLevel: validateCefrValue(payload.ceilingLevel ?? existing?.ceilingLevel, 'ceilingLevel'),
    instructions: toNullableText(payload.instructions ?? existing?.instructions),
    tenant: tenantId,
  };
  validateVersionRange(data);
  return data;
}

function sanitizePublishedAssessmentVersionMetadataPayload(body: any, existing: any) {
  const payload = extractBody(body);
  const disallowedFields = Object.keys(payload).filter((field) => !PUBLISHED_VERSION_METADATA_FIELDS.includes(field as (typeof PUBLISHED_VERSION_METADATA_FIELDS)[number]));
  if (disallowedFields.length > 0) {
    throw new AssessmentManagementError(409, 'PUBLISHED_VERSION_STRUCTURAL_UPDATE_NOT_ALLOWED');
  }
  return {
    title: ensureRequiredText(hasOwnField(payload, 'title') ? payload.title : existing?.title, 'title'),
    description: hasOwnField(payload, 'description') ? toNullableText(payload.description) : toNullableText(existing?.description),
    instructions: hasOwnField(payload, 'instructions') ? toNullableText(payload.instructions) : toNullableText(existing?.instructions),
  };
}

async function sanitizeAssessmentSectionPayload(body: any, tenantId: number | string, existing?: any) {
  const payload = extractBody(body);
  const assessmentVersion = await ensureEntityInTenant(ASSESSMENT_VERSION_UID, payload.assessmentVersion ?? existing?.assessmentVersion, tenantId, 'assessmentVersion');
  const skill = await ensureEntityInTenant(SKILL_UID, payload.skill ?? existing?.skill, tenantId, 'skill');
  const instructionImageAssetRef = hasOwnField(payload, 'instructionImageAsset')
    ? payload.instructionImageAsset
    : hasOwnField(payload, 'instructionImageAssetCode')
      ? payload.instructionImageAssetCode
      : existing?.instructionImageAsset;
  const instructionImageAsset = await ensureEntityInTenant(FILE_ASSET_UID, instructionImageAssetRef, tenantId, 'instructionImageAsset');
  const stimulusRef = hasOwnField(payload, 'stimulus')
    ? payload.stimulus
    : hasOwnField(payload, 'stimulusCode')
      ? payload.stimulusCode
      : existing?.stimulus;
  const stimulus = await ensureEntityInTenant(QUESTION_STIMULUS_UID, stimulusRef, tenantId, 'stimulus');
  const questionDisplayMode = normalizeQuestionDisplayMode(payload.questionDisplayMode ?? existing?.questionDisplayMode);
  const audioPlayLimit = parseOptionalInteger(payload.audioPlayLimit ?? existing?.audioPlayLimit, 'audioPlayLimit');
  if (audioPlayLimit !== null && Number(audioPlayLimit) < 1) {
    throw new AssessmentManagementError(400, 'audioPlayLimit must be greater than or equal to 1');
  }
  return {
    code: ensureRequiredText(payload.code ?? existing?.code, 'code'),
    title: ensureRequiredText(payload.title ?? existing?.title, 'title'),
    description: toNullableText(payload.description ?? existing?.description),
    instruction: toNullableText(payload.instruction ?? existing?.instruction),
    instructionContentType: normalizeHtmlContentType(payload.instructionContentType ?? existing?.instructionContentType),
    instructionImageAsset: instructionImageAsset ? instructionImageAsset.id : null,
    stimulus: stimulus ? stimulus.id : null,
    questionDisplayMode,
    questionLayoutContent: toNullableText(payload.questionLayoutContent ?? existing?.questionLayoutContent),
    questionLayoutContentType: normalizeQuestionLayoutContentType(payload.questionLayoutContentType ?? existing?.questionLayoutContentType),
    shuffleQuestions: hasOwnField(payload, 'shuffleQuestions')
      ? parseBoolean(payload.shuffleQuestions, false)
      : (existing?.shuffleQuestions === true),
    audioPlayLimit,
    order: parseRequiredInteger(payload.order ?? existing?.order ?? 0, 'order'),
    skill: skill ? skill.id : null,
    assessmentVersion: assessmentVersion ? assessmentVersion.id : null,
    tenant: tenantId,
  };
}

async function sanitizeAssessmentQuestionPayload(body: any, tenantId: number | string, existing?: any) {
  const payload = extractBody(body);
  const section = await ensureEntityInTenant(ASSESSMENT_SECTION_UID, payload.section ?? existing?.section, tenantId, 'section');
  const question = await ensureEntityInTenant(QUESTION_UID, payload.question ?? existing?.question, tenantId, 'question');
  const data = {
    section: section ? section.id : null,
    question: question ? question.id : null,
    order: parseRequiredInteger(payload.order ?? existing?.order ?? 0, 'order'),
    points: parseOptionalDecimal(payload.points ?? existing?.points ?? 1, 'points') ?? 1,
    required: parseBoolean(payload.required ?? existing?.required, true),
    audioPlayLimit: parseOptionalInteger(payload.audioPlayLimit ?? existing?.audioPlayLimit, 'audioPlayLimit'),
    allowSeek: parseBoolean(payload.allowSeek ?? existing?.allowSeek, true),
    minListenRatioBeforeAnswer: parseOptionalDecimal(payload.minListenRatioBeforeAnswer ?? existing?.minListenRatioBeforeAnswer, 'minListenRatioBeforeAnswer'),
    minWords: parseOptionalInteger(payload.minWords ?? existing?.minWords, 'minWords'),
    maxWords: parseOptionalInteger(payload.maxWords ?? existing?.maxWords, 'maxWords'),
    config: parseJsonField(payload.config ?? existing?.config, 'config'),
    tenant: tenantId,
  };
  validateAssessmentQuestionConfig(data);
  return data;
}

async function sanitizeAssessmentSpeakingCriterionPayload(body: any, tenantId: number | string, existing?: any) {
  const payload = extractBody(body);
  const assessmentVersion = await ensureEntityInTenant(ASSESSMENT_VERSION_UID, payload.assessmentVersion ?? existing?.assessmentVersion, tenantId, 'assessmentVersion');
  if (!assessmentVersion) throw new AssessmentManagementError(400, 'assessmentVersion is required');
  return {
    assessmentVersion: assessmentVersion.id,
    code: ensureRequiredText(payload.code ?? existing?.code, 'code'),
    label: ensureRequiredText(payload.label ?? existing?.label, 'label'),
    description: toNullableText(payload.description ?? existing?.description),
    guidance: toNullableText(payload.guidance ?? existing?.guidance),
    order: parseRequiredInteger(payload.order ?? existing?.order ?? 0, 'order'),
    maxScore: parseOptionalDecimal(payload.maxScore ?? existing?.maxScore, 'maxScore'),
    weight: parseOptionalDecimal(payload.weight ?? existing?.weight, 'weight'),
    required: parseBoolean(payload.required ?? existing?.required, true),
    status: toText(payload.status ?? existing?.status) || 'active',
    tenant: tenantId,
  };
}

function ensureSpeakingCriteriaEditable(version: any) {
  const versionStatus = toText(version?.versionStatus);
  if (versionStatus === 'retired') {
    throw new AssessmentManagementError(409, 'Retired assessment versions cannot be modified.');
  }
}

async function validatePublishableVersion(versionId: number, tenantId: number | string) {
  const version = await findAssessmentVersionOrThrow(versionId, tenantId, { includeSections: true });
  validateVersionRange(version);
  const sections = Array.isArray(version?.sections) ? version.sections : [];
  if (sections.length === 0) throw new AssessmentManagementError(400, 'Assessment Version must have at least one section before publishing');
  const stats = summarizeAssessmentSections(sections);
  if (stats.totalQuestions === 0) throw new AssessmentManagementError(400, 'Assessment Version must have at least one question before publishing');

  for (const section of sections) {
    if (!Number.isInteger(Number(section?.order))) {
      throw new AssessmentManagementError(400, `Section ${section?.code || ''} has invalid order`);
    }
    const assessmentQuestions = getSectionAssessmentQuestions(section);
    for (const assessmentQuestion of assessmentQuestions) {
      validateAssessmentQuestionConfig(assessmentQuestion);
      const linkedQuestion = assessmentQuestion?.question;
      if (!linkedQuestion?.id) {
        throw new AssessmentManagementError(400, `Assessment question in section ${section?.code || ''} is missing a linked question`);
      }
      if (toText(linkedQuestion?.questionStatus) !== 'active') {
        throw new AssessmentManagementError(400, `Question ${linkedQuestion?.code || ''} must be active before publishing this version`);
      }
    }
  }

  return version;
}

export function getTenantIdFromContext(ctx: any) {
  return resolveCurrentTenantId(ctx);
}

export async function listAssessments(query: Record<string, unknown> = {}, tenantId: number | string) {
  const { page, pageSize, start } = buildPagination(query);
  const q = toText(query?.q || query?.search);
  const assessmentType = toText(query?.assessmentType);
  const subjectRef = toText(query?.subjectId || query?.subject);
  const status = toText(query?.status);
  const whereClauses: any[] = [];

  if (q) {
    whereClauses.push({
      $or: [
        { code: { $containsi: q } },
        { name: { $containsi: q } },
        { description: { $containsi: q } },
      ],
    });
  }
  if (assessmentType) whereClauses.push({ assessmentType });
  if (subjectRef) whereClauses.push({ subject: whereByParam(subjectRef) });
  if (status) whereClauses.push({ status });

  const where = mergeTenantWhere(whereClauses.length > 0 ? { $and: whereClauses } : {}, tenantId);
  const orderBy = normalizeSortInput(query?.sort).length > 0 ? normalizeSortInput(query?.sort) : [{ updatedAt: 'desc' }, { id: 'desc' }];
  const [rows, total] = await Promise.all([
    strapi.db.query(ASSESSMENT_UID).findMany({
      where,
      offset: start,
      limit: pageSize,
      orderBy,
      populate: {
        subject: { select: ['id', 'documentId', 'code', 'title'] },
        versions: { select: ['id', 'code', 'version', 'versionStatus'], orderBy: [{ version: 'desc' }, { id: 'desc' }] },
      },
    }),
    strapi.db.query(ASSESSMENT_UID).count({ where }),
  ]);

  return {
    data: (rows || []).map((row: any) => ({
      ...mapAssessment(row),
      versionCount: Array.isArray(row?.versions) ? row.versions.length : 0,
      latestPublishedVersion: Array.isArray(row?.versions)
        ? row.versions.find((item: any) => toText(item?.versionStatus) === 'published') || null
        : null,
    })),
    meta: { pagination: { page, pageSize, total, pageCount: Math.max(1, Math.ceil(total / pageSize)) } },
  };
}

export async function getAssessmentDetail(id: unknown, tenantId: number | string) {
  const row = await findAssessmentOrThrow(id, tenantId, { includeVersions: true });
  return {
    ...mapAssessment(row),
    versions: Array.isArray(row?.versions) ? row.versions.map((item: any) => mapAssessmentVersion(item)) : [],
  };
}

export async function createAssessment(body: any, tenantId: number | string) {
  const data = await sanitizeAssessmentPayload(body, tenantId);
  await ensureAssessmentCodeUnique(data.code, tenantId);
  const created = await strapi.db.query(ASSESSMENT_UID).create({ data });
  return getAssessmentDetail(created.id, tenantId);
}

export async function updateAssessment(id: unknown, body: any, tenantId: number | string) {
  const existing = await findAssessmentOrThrow(id, tenantId, { includeVersions: true });
  const data = await sanitizeAssessmentPayload(body, tenantId, existing);
  await ensureAssessmentCodeUnique(data.code, tenantId, Number(existing.id));
  await strapi.db.query(ASSESSMENT_UID).update({ where: { id: existing.id }, data });
  return getAssessmentDetail(existing.id, tenantId);
}

export async function archiveAssessment(id: unknown, tenantId: number | string) {
  const existing = await findAssessmentOrThrow(id, tenantId);
  await strapi.db.query(ASSESSMENT_UID).update({ where: { id: existing.id }, data: { status: 'archived' } });
  const row = await findAssessmentOrThrow(existing.id, tenantId);
  return mapAssessment(row);
}

export async function deleteAssessment(id: unknown, tenantId: number | string) {
  const existing = await findAssessmentOrThrow(id, tenantId, { includeVersions: true });
  const versionCount = Array.isArray(existing?.versions) ? existing.versions.length : 0;
  if (versionCount > 0) {
    throw new AssessmentManagementError(409, 'Assessment cannot be deleted because it already has versions');
  }
  await strapi.db.query(ASSESSMENT_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function listAssessmentVersions(query: Record<string, unknown> = {}, tenantId: number | string) {
  const { page, pageSize, start } = buildPagination(query);
  const q = toText(query?.q || query?.search);
  const assessmentRef = toText(query?.assessmentId || query?.assessment);
  const versionStatus = toText(query?.versionStatus || query?.status);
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
  if (assessmentRef) whereClauses.push({ assessment: whereByParam(assessmentRef) });
  if (versionStatus) whereClauses.push({ versionStatus });
  const where = mergeTenantWhere(whereClauses.length > 0 ? { $and: whereClauses } : {}, tenantId);
  const orderBy = normalizeSortInput(query?.sort).length > 0 ? normalizeSortInput(query?.sort) : [{ updatedAt: 'desc' }, { id: 'desc' }];
  const [rows, total] = await Promise.all([
    strapi.db.query(ASSESSMENT_VERSION_UID).findMany({
      where,
      offset: start,
      limit: pageSize,
      orderBy,
      populate: {
        assessment: { select: ['id', 'documentId', 'code', 'name'] },
        sections: {
          select: ['id'],
          populate: {
            questions: { select: ['id', 'documentId', 'points'] },
          },
        },
      },
    }),
    strapi.db.query(ASSESSMENT_VERSION_UID).count({ where }),
  ]);

  return {
    data: (rows || []).map((row: any) => mapAssessmentVersion(row)),
    meta: { pagination: { page, pageSize, total, pageCount: Math.max(1, Math.ceil(total / pageSize)) } },
  };
}

export async function getAssessmentVersionDetail(id: unknown, tenantId: number | string) {
  const row = await findAssessmentVersionOrThrow(id, tenantId, { includeSections: true });
  return mapAssessmentVersion(row, { includeSections: true });
}

export async function validateAssessmentVersion(id: unknown, tenantId: number | string) {
  const version = await findAssessmentVersionOrThrow(id, tenantId, { includeSections: true });
  const checks = [] as Array<{ key: string; level: 'success' | 'warning' | 'error' | 'info'; message: string }>;

  if (!version?.assessment?.id) {
    checks.push({ key: 'assessment', level: 'error', message: 'Phiên bản chưa gắn assessment.' });
  } else {
    checks.push({ key: 'assessment', level: 'success', message: 'Đã gắn assessment.' });
  }

  try {
    validateVersionRange(version);
    checks.push({ key: 'ranges', level: 'success', message: 'Grade range và candidate level range hợp lệ.' });
  } catch (error: any) {
    checks.push({ key: 'ranges', level: 'error', message: error?.message || 'Grade range hoặc candidate level range không hợp lệ.' });
  }

  const sections = Array.isArray(version?.sections) ? version.sections : [];
  const stats = summarizeAssessmentSections(sections);
  if (sections.length === 0) {
    checks.push({ key: 'sections', level: 'error', message: 'Phiên bản chưa có section nào.' });
  } else {
    checks.push({ key: 'sections', level: 'success', message: `Có ${sections.length} section.` });
  }

  let questionWarnings = 0;
  let configErrors = 0;
  for (const section of sections) {
    const assessmentQuestions = getSectionAssessmentQuestions(section);
    for (const assessmentQuestion of assessmentQuestions) {
      try {
        validateAssessmentQuestionConfig(assessmentQuestion);
      } catch {
        configErrors += 1;
      }
      const linkedQuestion = assessmentQuestion?.question;
      if (linkedQuestion?.questionStatus !== 'active') {
        questionWarnings += 1;
      }
    }
  }

  if (stats.totalQuestions === 0) {
    checks.push({ key: 'questions', level: 'error', message: 'Phiên bản chưa có câu hỏi.' });
  } else {
    checks.push({ key: 'questions', level: 'success', message: `Có ${stats.totalQuestions} câu hỏi.` });
  }

  if (stats.totalQuestions === 0) {
    checks.push({ key: 'runtime-config', level: 'info', message: 'Chưa có câu hỏi để kiểm tra runtime config.' });
  } else if (configErrors > 0) {
    checks.push({ key: 'runtime-config', level: 'error', message: `${configErrors} assessment-question có runtime config không hợp lệ.` });
  } else {
    checks.push({ key: 'runtime-config', level: 'success', message: 'Runtime config của assessment-question hợp lệ.' });
  }

  if (stats.totalQuestions === 0) {
    checks.push({ key: 'question-status', level: 'info', message: 'Chưa có câu hỏi để kiểm tra trạng thái.' });
  } else if (questionWarnings > 0) {
    checks.push({ key: 'question-status', level: 'warning', message: `${questionWarnings} câu hỏi chưa active trong Question Bank.` });
  } else {
    checks.push({ key: 'question-status', level: 'success', message: 'Tất cả câu hỏi liên kết đang active.' });
  }

  return {
    version: mapAssessmentVersion(version, { includeSections: true }),
    checks,
    summary: {
      hasErrors: checks.some((item) => item.level === 'error'),
      hasWarnings: checks.some((item) => item.level === 'warning'),
      totalSections: sections.length,
      totalQuestions: stats.totalQuestions,
    },
  };
}

export async function createAssessmentVersion(body: any, tenantId: number | string) {
  const data = await sanitizeAssessmentVersionPayload(body, tenantId);
  await ensureAssessmentVersionCodeUnique(data.code, tenantId);
  await ensureAssessmentVersionNumberUnique(Number(data.assessment), Number(data.version), tenantId);
  const created = await strapi.db.query(ASSESSMENT_VERSION_UID).create({ data });
  const row = await findAssessmentVersionOrThrow(created.id, tenantId, { includeSections: true });
  return mapAssessmentVersion(row, { includeSections: true });
}

export async function updateAssessmentVersion(id: unknown, body: any, tenantId: number | string) {
  const existing = await findAssessmentVersionOrThrow(id, tenantId, { includeSections: true });
  if (toText(existing?.versionStatus) === 'published') {
    const data = sanitizePublishedAssessmentVersionMetadataPayload(body, existing);
    await strapi.db.query(ASSESSMENT_VERSION_UID).update({ where: { id: existing.id }, data });
    const row = await findAssessmentVersionOrThrow(existing.id, tenantId, { includeSections: true });
    return mapAssessmentVersion(row, { includeSections: true });
  }
  if (toText(existing?.versionStatus) === 'retired') {
    throw new AssessmentManagementError(409, 'Retired assessment versions cannot be modified.');
  }
  const data = await sanitizeAssessmentVersionPayload(body, tenantId, existing);
  await ensureAssessmentVersionCodeUnique(data.code, tenantId, Number(existing.id));
  await ensureAssessmentVersionNumberUnique(Number(data.assessment), Number(data.version), tenantId, Number(existing.id));
  await strapi.db.query(ASSESSMENT_VERSION_UID).update({ where: { id: existing.id }, data });
  const row = await findAssessmentVersionOrThrow(existing.id, tenantId, { includeSections: true });
  return mapAssessmentVersion(row, { includeSections: true });
}

export async function publishAssessmentVersion(id: unknown, tenantId: number | string) {
  const version = await validatePublishableVersion(Number((await findAssessmentVersionOrThrow(id, tenantId)).id), tenantId);
  if (toText(version?.versionStatus) === 'retired') {
    throw new AssessmentManagementError(409, 'Retired assessment versions cannot be published');
  }
  await strapi.db.query(ASSESSMENT_VERSION_UID).update({ where: { id: version.id }, data: { versionStatus: 'published' } });
  const row = await findAssessmentVersionOrThrow(version.id, tenantId, { includeSections: true });
  return mapAssessmentVersion(row, { includeSections: true });
}

export async function retireAssessmentVersion(id: unknown, tenantId: number | string) {
  const existing = await findAssessmentVersionOrThrow(id, tenantId, { includeSections: true });
  await strapi.db.query(ASSESSMENT_VERSION_UID).update({ where: { id: existing.id }, data: { versionStatus: 'retired' } });
  const row = await findAssessmentVersionOrThrow(existing.id, tenantId, { includeSections: true });
  return mapAssessmentVersion(row, { includeSections: true });
}

export async function deleteAssessmentVersion(id: unknown, tenantId: number | string) {
  const existing = await findAssessmentVersionOrThrow(id, tenantId, { includeSections: true });
  if (toText(existing?.versionStatus) !== 'draft') {
    throw new AssessmentManagementError(409, 'Only draft assessment versions can be deleted');
  }
  const attemptCount = await strapi.db.query(ASSESSMENT_ATTEMPT_UID).count({
    where: mergeTenantWhere({ assessmentVersion: { id: { $eq: Number(existing.id) } }, sourceType: { $ne: 'admin_test' } }, tenantId),
  });
  if (Number(attemptCount || 0) > 0) {
    throw new AssessmentManagementError(409, 'Assessment Version cannot be deleted because it already has attempts');
  }
  const campaignRuleCount = await strapi.db.query(ASSESSMENT_CAMPAIGN_RULE_UID).count({
    where: mergeTenantWhere({ assessmentVersion: { id: { $eq: Number(existing.id) } } }, tenantId),
  });
  if (Number(campaignRuleCount || 0) > 0) {
    throw new AssessmentManagementError(409, 'Assessment Version cannot be deleted because it is referenced by assessment campaign rules');
  }
  if (Array.isArray(existing?.sections) && existing.sections.length > 0) {
    throw new AssessmentManagementError(409, 'Assessment Version cannot be deleted because it still has sections');
  }
  await strapi.db.query(ASSESSMENT_VERSION_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function cloneAssessmentVersion(id: unknown, body: any, tenantId: number | string) {
  const source = await findAssessmentVersionOrThrow(id, tenantId, { includeSections: true });
  const payload = extractBody(body);
  const cloneMode = parseAssessmentVersionCloneMode(payload.mode);
  const cloneData = await sanitizeAssessmentVersionPayload({
    code: payload.code,
    version: payload.version,
    title: payload.title,
    description: payload.description ?? source.description,
    assessment: source.assessment?.id || source.assessment,
    versionStatus: 'draft',
    durationMinutes: payload.durationMinutes ?? source.durationMinutes,
    gradeFrom: payload.gradeFrom ?? source.gradeFrom,
    gradeTo: payload.gradeTo ?? source.gradeTo,
    candidateLevelFrom: payload.candidateLevelFrom ?? source.candidateLevelFrom,
    candidateLevelTo: payload.candidateLevelTo ?? source.candidateLevelTo,
    resultMode: payload.resultMode ?? source.resultMode,
    requiresSpeaking: payload.requiresSpeaking ?? source.requiresSpeaking,
    requiresTeacherConfirmation: payload.requiresTeacherConfirmation ?? source.requiresTeacherConfirmation,
    ceilingLevel: payload.ceilingLevel ?? source.ceilingLevel,
    instructions: payload.instructions ?? source.instructions,
  }, tenantId);
  await ensureAssessmentVersionCodeUnique(cloneData.code, tenantId);
  await ensureAssessmentVersionNumberUnique(Number(cloneData.assessment), Number(cloneData.version), tenantId);

  const createdVersionId = await strapi.db.transaction(async ({ trx }: any) => {
    const createdVersion = await strapi.db.query(ASSESSMENT_VERSION_UID).create({ data: cloneData, transacting: trx } as any);
    const sections = Array.isArray(source?.sections) ? source.sections : [];
    for (const section of sections) {
      const createdSection = await strapi.db.query(ASSESSMENT_SECTION_UID).create({
        data: {
          code: section.code,
          title: section.title,
          description: section.description,
          instruction: section.instruction,
          instructionContentType: normalizeHtmlContentType(section.instructionContentType),
          instructionImageAsset: extractRelationRef(section.instructionImageAsset) || section.instructionImageAsset?.id || null,
          stimulus: extractRelationRef(section.stimulus) || section.stimulus?.id || null,
          questionDisplayMode: normalizeQuestionDisplayMode(section.questionDisplayMode),
          questionLayoutContent: section.questionLayoutContent || null,
          questionLayoutContentType: normalizeQuestionLayoutContentType(section.questionLayoutContentType),
          shuffleQuestions: section.shuffleQuestions === true,
          audioPlayLimit: section.audioPlayLimit ?? null,
          order: section.order,
          skill: extractRelationRef(section.skill) || section.skill?.id || null,
          assessmentVersion: createdVersion.id,
          tenant: tenantId,
        },
        transacting: trx,
      } as any);
      if (cloneMode === 'full') {
        const assessmentQuestions = getSectionAssessmentQuestions(section);
        for (const assessmentQuestion of assessmentQuestions) {
          await strapi.db.query(ASSESSMENT_QUESTION_UID).create({
            data: {
              section: createdSection.id,
              question: extractRelationRef(assessmentQuestion.question) || assessmentQuestion.question?.id,
              order: assessmentQuestion.order,
              points: assessmentQuestion.points,
              required: assessmentQuestion.required,
              audioPlayLimit: assessmentQuestion.audioPlayLimit,
              allowSeek: assessmentQuestion.allowSeek,
              minListenRatioBeforeAnswer: assessmentQuestion.minListenRatioBeforeAnswer,
              minWords: assessmentQuestion.minWords,
              maxWords: assessmentQuestion.maxWords,
              config: assessmentQuestion.config,
              tenant: tenantId,
            },
            transacting: trx,
          } as any);
        }
      }
    }

    for (const criterion of Array.isArray(source?.speakingCriteria) ? source.speakingCriteria : []) {
      await strapi.db.query(ASSESSMENT_SPEAKING_CRITERION_UID).create({
        data: {
          assessmentVersion: createdVersion.id,
          code: criterion.code,
          label: criterion.label,
          description: criterion.description,
          guidance: criterion.guidance,
          order: criterion.order,
          maxScore: criterion.maxScore,
          weight: criterion.weight,
          required: criterion.required !== false,
          status: criterion.status || 'active',
          tenant: tenantId,
        },
        transacting: trx,
      } as any);
    }
    return normalizeId(createdVersion);
  });

  const row = await findAssessmentVersionOrThrow(createdVersionId, tenantId, { includeSections: true });
  return mapAssessmentVersion(row, { includeSections: true });
}

export async function listAssessmentSpeakingCriteria(query: Record<string, unknown> = {}, tenantId: number | string) {
  const assessmentVersionRef = toText(query?.assessmentVersionId || query?.assessmentVersion);
  if (!assessmentVersionRef) throw new AssessmentManagementError(400, 'assessmentVersion is required');
  const status = toText(query?.status);
  const whereClauses: any[] = [{ assessmentVersion: whereByParam(assessmentVersionRef) }];
  if (status) whereClauses.push({ status });
  const rows = await strapi.db.query(ASSESSMENT_SPEAKING_CRITERION_UID).findMany({
    where: mergeTenantWhere({ $and: whereClauses }, tenantId),
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    populate: { assessmentVersion: { select: ['id', 'documentId', 'code', 'title', 'versionStatus', 'requiresSpeaking'] } },
  });
  return (rows || []).map(mapAssessmentSpeakingCriterion);
}

export async function createAssessmentSpeakingCriterion(body: any, tenantId: number | string) {
  const data = await sanitizeAssessmentSpeakingCriterionPayload(body, tenantId);
  const version = await findAssessmentVersionOrThrow(data.assessmentVersion, tenantId);
  ensureSpeakingCriteriaEditable(version);
  await ensureSpeakingCriterionCodeUnique(Number(data.assessmentVersion), data.code, tenantId);
  const created = await strapi.db.query(ASSESSMENT_SPEAKING_CRITERION_UID).create({ data });
  const row = await findAssessmentSpeakingCriterionOrThrow(created.id, tenantId);
  return mapAssessmentSpeakingCriterion(row);
}

export async function updateAssessmentSpeakingCriterion(id: unknown, body: any, tenantId: number | string) {
  const existing = await findAssessmentSpeakingCriterionOrThrow(id, tenantId);
  ensureSpeakingCriteriaEditable(existing?.assessmentVersion);
  const data = await sanitizeAssessmentSpeakingCriterionPayload(body, tenantId, existing);
  await ensureSpeakingCriterionCodeUnique(Number(data.assessmentVersion), data.code, tenantId, Number(existing.id));
  await strapi.db.query(ASSESSMENT_SPEAKING_CRITERION_UID).update({ where: { id: existing.id }, data });
  const row = await findAssessmentSpeakingCriterionOrThrow(existing.id, tenantId);
  return mapAssessmentSpeakingCriterion(row);
}

export async function deleteAssessmentSpeakingCriterion(id: unknown, tenantId: number | string) {
  const existing = await findAssessmentSpeakingCriterionOrThrow(id, tenantId);
  ensureSpeakingCriteriaEditable(existing?.assessmentVersion);
  await strapi.db.query(ASSESSMENT_SPEAKING_CRITERION_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function createAssessmentSection(body: any, tenantId: number | string) {
  const data = await sanitizeAssessmentSectionPayload(body, tenantId);
  const version = await findAssessmentVersionOrThrow(data.assessmentVersion, tenantId);
  ensureVersionDraft(version);
  await ensureSectionCodeUnique(Number(data.assessmentVersion), data.code, tenantId);
  const created = await strapi.db.query(ASSESSMENT_SECTION_UID).create({ data });
  const row = await findAssessmentSectionOrThrow(created.id, tenantId, { includeQuestions: true });
  return mapAssessmentSection(row);
}

export async function updateAssessmentSection(id: unknown, body: any, tenantId: number | string) {
  const existing = await findAssessmentSectionOrThrow(id, tenantId, { includeQuestions: true });
  ensureVersionDraft(existing?.assessmentVersion);
  const data = await sanitizeAssessmentSectionPayload(body, tenantId, existing);
  await ensureSectionCodeUnique(Number(data.assessmentVersion), data.code, tenantId, Number(existing.id));
  await strapi.db.query(ASSESSMENT_SECTION_UID).update({ where: { id: existing.id }, data });
  const row = await findAssessmentSectionOrThrow(existing.id, tenantId, { includeQuestions: true });
  return mapAssessmentSection(row);
}

export async function deleteAssessmentSection(id: unknown, tenantId: number | string) {
  const existing = await findAssessmentSectionOrThrow(id, tenantId, { includeQuestions: true });
  ensureVersionDraft(existing?.assessmentVersion);
  if (Array.isArray(existing?.questions) && existing.questions.length > 0) {
    throw new AssessmentManagementError(409, 'Assessment Section cannot be deleted because it still has assessment questions');
  }
  await strapi.db.query(ASSESSMENT_SECTION_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function reorderAssessmentSections(versionId: unknown, body: any, tenantId: number | string) {
  const version = await findAssessmentVersionOrThrow(versionId, tenantId, { includeSections: true });
  ensureVersionDraft(version);
  const payload = extractBody(body);
  const items = Array.isArray(payload.items) ? payload.items : null;
  if (!items || items.length === 0) {
    throw new AssessmentManagementError(400, 'items must contain at least one section reorder entry');
  }

  const versionSections = Array.isArray(version?.sections) ? version.sections : [];
  if (versionSections.length === 0) {
    throw new AssessmentManagementError(409, 'Assessment Version does not have any sections to reorder');
  }

  if (items.length !== versionSections.length) {
    throw new AssessmentManagementError(400, 'items must include every section in the assessment version exactly once');
  }

  const sectionMap = new Map<string, any>();
  for (const section of versionSections) {
    const keys = [toRelationKey(section?.id), toRelationKey(section?.documentId), toRelationKey(extractRelationRef(section))].filter(Boolean);
    for (const key of keys) {
      if (key) sectionMap.set(key, section);
    }
  }

  const seenSectionIds = new Set<string>();
  const seenOrders = new Set<number>();
  const normalizedItems = items.map((item, index) => {
    const sectionKey = toRelationKey(item?.id);
    if (!sectionKey) throw new AssessmentManagementError(400, `items[${index}].id is required`);
    if (seenSectionIds.has(sectionKey)) throw new AssessmentManagementError(400, 'Duplicate section id in reorder payload');
    seenSectionIds.add(sectionKey);

    const section = sectionMap.get(sectionKey);
    if (!section?.id) throw new AssessmentManagementError(400, 'Section does not belong to the specified assessment version');

    const order = parseRequiredInteger(item?.order, `items[${index}].order`);
    if (seenOrders.has(order)) throw new AssessmentManagementError(400, 'Duplicate order value in reorder payload');
    seenOrders.add(order);

    return { section, order };
  });

  normalizedItems.sort((left, right) => left.order - right.order);

  for (let index = 0; index < normalizedItems.length; index += 1) {
    const item = normalizedItems[index];
    await strapi.db.query(ASSESSMENT_SECTION_UID).update({
      where: { id: item.section.id },
      data: { order: index + 1 },
    });
  }

  return getAssessmentVersionDetail(version.id, tenantId);
}

function normalizeRandomQuestionDifficulty(value: unknown) {
  const difficulty = toText(value).toLowerCase();
  if (!['easy', 'medium', 'hard'].includes(difficulty)) {
    throw new AssessmentManagementError(400, 'difficulty must be one of: easy, medium, hard');
  }
  return difficulty;
}

function shuffleList<T>(items: T[]) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function getNextQuestionOrder(rows: any[] = []) {
  return (Array.isArray(rows) ? rows : []).reduce((maxOrder, item) => Math.max(maxOrder, Number(item?.order || 0)), 0) + 1;
}

function parseIncludeDraftFlag(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  throw new AssessmentManagementError(400, 'includeDraft must be a boolean');
}

async function getRandomQuestionSelectionContext(section: any, tenantId: number | string, subjectId: unknown, rows: any[], includeDraft = false) {
  const sectionRef = extractRelationRef(section) || section?.id || section?.documentId;
  if (!sectionRef) {
    throw new AssessmentManagementError(400, 'section is invalid');
  }

  const subject = await ensureEntityInTenant(SUBJECT_UID, subjectId, tenantId, 'subject');
  if (!subject) {
    throw new AssessmentManagementError(400, 'subjectId is required');
  }

  const version = await findAssessmentVersionOrThrow(extractRelationRef(section?.assessmentVersion) || section?.assessmentVersion?.id || section?.assessmentVersion?.documentId, tenantId, { includeSections: true });
  const versionUsedQuestionIds = new Set<number>();
  for (const versionSection of Array.isArray(version?.sections) ? version.sections : []) {
    for (const assessmentQuestion of getSectionAssessmentQuestions(versionSection)) {
      const questionId = Number(extractRelationRef(assessmentQuestion?.question) || assessmentQuestion?.question?.id || 0);
      if (Number.isInteger(questionId) && questionId > 0) {
        versionUsedQuestionIds.add(questionId);
      }
    }
  }

  const normalizedRows = rows.map((row, index) => {
    const knowledgeNodeRef = extractRelationRef(row?.knowledgeNodeId) ?? row?.knowledgeNodeId;
    const knowledgeNodeId = toText(knowledgeNodeRef);
    if (!knowledgeNodeId) {
      throw new AssessmentManagementError(400, `rows[${index}].knowledgeNodeId is required`);
    }
    const difficulty = normalizeRandomQuestionDifficulty(row?.difficulty);
    const count = parseRequiredInteger(row?.count, `rows[${index}].count`);
    if (count <= 0) {
      throw new AssessmentManagementError(400, `rows[${index}].count must be greater than 0`);
    }
    const points = parseOptionalDecimal(row?.points ?? 1, `rows[${index}].points`) ?? 1;
    return {
      knowledgeNodeId,
      knowledgeNodeRef: row?.knowledgeNodeId,
      difficulty,
      count,
      points,
      order: index,
    };
  });

  const mergedRows = new Map<string, { knowledgeNodeId: string; difficulty: string; count: number; points: number; order: number }>();
  for (const row of normalizedRows) {
    const key = `${row.knowledgeNodeId}::${row.difficulty}`;
    const current = mergedRows.get(key);
    if (current) {
      current.count += row.count;
      current.points = row.points;
      current.order = Math.min(current.order, row.order);
    } else {
      mergedRows.set(key, { ...row });
    }
  }

  const rowPlans = Array.from(mergedRows.values()).sort((left, right) => left.order - right.order);
  const rowResults = [] as any[];
  const warnings: string[] = [];
  if (rowPlans.length !== normalizedRows.length) {
    warnings.push('Có các hàng ma trận trùng điều kiện; câu hỏi đã chọn sẽ được gộp theo knowledge node + difficulty.');
  }

  for (const row of rowPlans) {
    const knowledgeNode = await ensureEntityInTenant(KNOWLEDGE_NODE_UID, row.knowledgeNodeId, tenantId, 'knowledgeNode', {
      subject: { select: ['id', 'documentId'] },
      tenant: { select: ['id', 'documentId'] },
    });
    if (String(extractRelationRef(knowledgeNode?.subject) || knowledgeNode?.subject?.id || '') !== String(subject.id)) {
      throw new AssessmentManagementError(400, `Knowledge node ${row.knowledgeNodeId} does not belong to the selected subject`);
    }

    const questionStatusFilter = includeDraft
      ? { $or: [{ questionStatus: 'active' }, { questionStatus: 'draft' }] }
      : { questionStatus: 'active' };

    const candidateRows = await strapi.db.query(QUESTION_UID).findMany({
      where: mergeTenantWhere({
        $and: [
          { subject: whereByParam(subject.id) },
          { knowledgeNode: whereByParam(knowledgeNode.id) },
          { difficulty: row.difficulty },
          questionStatusFilter,
        ],
      }, tenantId),
      select: ['id'],
    });

    const matchedIds = (candidateRows || [])
      .map((entry: any) => Number(entry?.id || 0))
      .filter((id: number) => Number.isInteger(id) && id > 0);

    const existingIds = matchedIds.filter((id) => versionUsedQuestionIds.has(id));
    const availableIds = matchedIds.filter((id) => !versionUsedQuestionIds.has(id));
    const requestedCount = Number(row.count);
    const shortageCount = Math.max(0, requestedCount - availableIds.length);

    rowResults.push({
      knowledgeNodeId: Number(knowledgeNode.id),
      knowledgeNodeCode: knowledgeNode.code || knowledgeNode.title || '',
      knowledgeNodeTitle: knowledgeNode.title || knowledgeNode.code || '',
      difficulty: row.difficulty,
      requestedCount,
      points: Number(row.points),
      matchedCount: matchedIds.length,
      existingCount: existingIds.length,
      availableCount: availableIds.length,
      shortageCount,
      status: availableIds.length >= requestedCount ? 'enough' : availableIds.length > 0 ? 'insufficient' : 'none',
      isEnough: availableIds.length >= requestedCount,
      candidateIds: availableIds,
    });
  }

  const totalRequired = rowResults.reduce((sum, row) => sum + Number(row.requestedCount || 0), 0);
  const totalPoints = rowResults.reduce((sum, row) => sum + Number(row.requestedCount || 0) * Number(row.points || 0), 0);
  const globalAvailableIds = new Set<number>();
  for (const row of rowResults) {
    for (const id of row.candidateIds || []) {
      globalAvailableIds.add(Number(id));
    }
  }
  const globalAvailableCount = globalAvailableIds.size;
  const globalShortageCount = Math.max(0, totalRequired - globalAvailableCount);
  const isEnough = globalShortageCount === 0;

  return {
    subject,
    version,
    totalRequired,
    totalPoints,
    totalAvailable: globalAvailableCount,
    totalShortage: globalShortageCount,
    isEnough,
    rows: rowResults,
    warnings,
  };
}

export async function previewRandomQuestionsInSection(sectionId: unknown, body: any, tenantId: number | string) {
  const section = await findAssessmentSectionOrThrow(sectionId, tenantId, { includeQuestions: true });
  ensureVersionDraft(section?.assessmentVersion);
  const payload = extractBody(body);
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  const includeDraft = parseIncludeDraftFlag(payload?.includeDraft);

  const assessmentSubject = resolveAssessmentSubjectFromSection(section);
  if (!assessmentSubject.subjectId) {
    throw new AssessmentManagementError(400, 'Assessment subject is required before adding questions');
  }

  const requestedSubjectIdRaw = payload?.subjectId ?? payload?.subject;
  if (requestedSubjectIdRaw !== undefined && requestedSubjectIdRaw !== null && requestedSubjectIdRaw !== '') {
    const requestedSubjectId = Number(requestedSubjectIdRaw);
    if (!Number.isInteger(requestedSubjectId) || requestedSubjectId <= 0 || requestedSubjectId !== Number(assessmentSubject.subjectId)) {
      throw new AssessmentManagementError(400, 'subjectId does not match assessment subject');
    }
  }

  if (!rows.length) {
    throw new AssessmentManagementError(400, 'rows must contain at least one matrix row');
  }

  const context = await getRandomQuestionSelectionContext(section, tenantId, assessmentSubject.subjectId, rows, includeDraft);
  const insufficientRows = context.rows.filter((row) => !row.isEnough);

  return {
    sectionId: section.id,
    subjectId: context.subject.id,
    totalRequired: context.totalRequired,
    totalPoints: context.totalPoints,
    totalAvailable: context.totalAvailable,
    totalShortage: context.totalShortage,
    isEnough: context.isEnough,
    rows: context.rows.map((row) => ({
      knowledgeNodeId: row.knowledgeNodeId,
      knowledgeNodeCode: row.knowledgeNodeCode,
      knowledgeNodeTitle: row.knowledgeNodeTitle,
      difficulty: row.difficulty,
      requestedCount: row.requestedCount,
      matchedCount: row.matchedCount,
      existingCount: row.existingCount,
      availableCount: row.availableCount,
      shortageCount: row.shortageCount,
      status: row.status,
      points: row.points,
      isEnough: row.isEnough,
    })),
    warnings: context.warnings,
    insufficientRows: insufficientRows.map((row) => ({
      knowledgeNodeId: row.knowledgeNodeId,
      difficulty: row.difficulty,
      requestedCount: row.requestedCount,
      matchedCount: row.matchedCount,
      existingCount: row.existingCount,
      availableCount: row.availableCount,
      shortageCount: row.shortageCount,
    })),
  };
}

export async function executeRandomQuestionsInSection(sectionId: unknown, body: any, tenantId: number | string) {
  const section = await findAssessmentSectionOrThrow(sectionId, tenantId, { includeQuestions: true });
  ensureVersionDraft(section?.assessmentVersion);
  const payload = extractBody(body);
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  const includeDraft = parseIncludeDraftFlag(payload?.includeDraft);

  const assessmentSubject = resolveAssessmentSubjectFromSection(section);
  if (!assessmentSubject.subjectId) {
    throw new AssessmentManagementError(400, 'Assessment subject is required before adding questions');
  }

  const requestedSubjectIdRaw = payload?.subjectId ?? payload?.subject;
  if (requestedSubjectIdRaw !== undefined && requestedSubjectIdRaw !== null && requestedSubjectIdRaw !== '') {
    const requestedSubjectId = Number(requestedSubjectIdRaw);
    if (!Number.isInteger(requestedSubjectId) || requestedSubjectId <= 0 || requestedSubjectId !== Number(assessmentSubject.subjectId)) {
      throw new AssessmentManagementError(400, 'subjectId does not match assessment subject');
    }
  }

  if (!rows.length) {
    throw new AssessmentManagementError(400, 'rows must contain at least one matrix row');
  }

  const context = await getRandomQuestionSelectionContext(section, tenantId, assessmentSubject.subjectId, rows, includeDraft);
  const insufficientRows = context.rows.filter((row) => !row.isEnough);
  if (!context.isEnough || insufficientRows.length > 0) {
    throw new AssessmentManagementError(400, `Không đủ câu hỏi trong ngân hàng để đáp ứng ma trận. Thiếu ${context.totalShortage || 0} câu. Vui lòng giảm số câu hoặc đổi điều kiện lọc.`);
  }

  const sectionQuestions = getSectionAssessmentQuestions(section);
  const baseOrder = getNextQuestionOrder(sectionQuestions);
  const selectedRows: any[] = [];
  const reservedIds = new Set<number>();
  let createdCount = 0;

  await strapi.db.transaction(async ({ trx }: any) => {
    for (const row of context.rows) {
      const availableIds = (row.candidateIds || []).filter((id: number) => !reservedIds.has(id));
      if (availableIds.length < Number(row.requestedCount)) {
        throw new AssessmentManagementError(400, `Không đủ câu hỏi cho knowledgeNode ${row.knowledgeNodeId} - ${row.difficulty}.`);
      }

      const selectedIds: number[] = shuffleList<number>(availableIds).slice(0, Number(row.requestedCount));
      for (const questionId of selectedIds) {
        reservedIds.add(questionId);
      }

      for (const questionId of selectedIds) {
        const created = await strapi.db.query(ASSESSMENT_QUESTION_UID).create({
          data: {
            section: section.id,
            question: questionId,
            order: baseOrder + createdCount,
            points: Number(row.points || 0),
            required: true,
            allowSeek: true,
            tenant: tenantId,
          },
          transacting: trx,
        } as any);

        const mapped = await findAssessmentQuestionOrThrow(created?.id || created?.documentId || questionId, tenantId);
        selectedRows.push(mapAssessmentQuestion(mapped));
        createdCount += 1;
      }
    }
  });

  return {
    sectionId: section.id,
    subjectId: context.subject.id,
    totalRequired: context.totalRequired,
    totalPoints: context.totalPoints,
    totalAdded: selectedRows.length,
    rows: context.rows.map((row) => ({
      knowledgeNodeId: row.knowledgeNodeId,
      difficulty: row.difficulty,
      requestedCount: row.requestedCount,
      points: row.points,
      addedCount: selectedRows.filter((item) => item?.question?.knowledgeNode?.id === row.knowledgeNodeId && item?.question?.difficulty === row.difficulty).length,
    })),
    questions: selectedRows,
  };
}

export async function addAssessmentQuestion(body: any, tenantId: number | string) {
  const data = await sanitizeAssessmentQuestionPayload(body, tenantId);
  const section = await findAssessmentSectionOrThrow(data.section, tenantId, { includeQuestions: true });
  ensureVersionDraft(section?.assessmentVersion);
  const questionEntity = await ensureEntityInTenant(QUESTION_UID, data.question, tenantId, 'question', {
    tenant: { select: ['id', 'documentId'] },
    subject: { select: ['id', 'documentId', 'code', 'title'] },
  });
  const assessmentSubject = resolveAssessmentSubjectFromSection(section);
  if (!assessmentSubject.subjectId) {
    throw new AssessmentManagementError(400, 'Assessment subject is required before adding questions');
  }

  const questionSubjectId = Number(extractRelationRef(questionEntity?.subject) || questionEntity?.subject?.id || 0) || null;
  if (!questionSubjectId) {
    throw new AssessmentManagementError(400, 'Question subject is required');
  }
  if (Number(questionSubjectId) !== Number(assessmentSubject.subjectId)) {
    throw new AssessmentManagementError(400, 'Question subject does not match assessment subject');
  }

  await ensureAssessmentQuestionUnique(Number(data.section), Number(data.question), tenantId);
  let created: any;
  try {
    created = await strapi.db.query(ASSESSMENT_QUESTION_UID).create({ data });
  } catch (error) {
    const documentsApi = typeof strapi.documents === 'function' ? strapi.documents(ASSESSMENT_QUESTION_UID) : null;
    const sectionRelation = toConnectRelation(section?.documentId || section?.id || data.section);
    const questionRelation = toConnectRelation(questionEntity?.documentId || questionEntity?.id || data.question);
    const tenantRelation = toConnectRelation(tenantId);

    if (!documentsApi || !sectionRelation || !questionRelation || !tenantRelation) {
      throw error;
    }

    created = await documentsApi.create({
      data: {
        section: sectionRelation,
        question: questionRelation,
        order: data.order,
        points: data.points,
        required: data.required,
        audioPlayLimit: data.audioPlayLimit,
        allowSeek: data.allowSeek,
        minListenRatioBeforeAnswer: data.minListenRatioBeforeAnswer,
        minWords: data.minWords,
        maxWords: data.maxWords,
        config: data.config,
        tenant: tenantRelation,
      } as any,
    });
  }
  try {
    const row = await findAssessmentQuestionOrThrow(created?.documentId || created?.id, tenantId);
    return mapAssessmentQuestion(row);
  } catch {
    return {
      id: normalizeId(created),
      documentId: created?.documentId || null,
      order: Number(data.order || 0),
      points: data.points ?? 1,
      required: data.required !== false,
      audioPlayLimit: data.audioPlayLimit ?? null,
      allowSeek: data.allowSeek !== false,
      minListenRatioBeforeAnswer: data.minListenRatioBeforeAnswer ?? null,
      minWords: data.minWords ?? null,
      maxWords: data.maxWords ?? null,
      config: data.config ?? null,
      question: null,
    };
  }
}

export async function updateAssessmentQuestion(id: unknown, body: any, tenantId: number | string) {
  const existing = await findAssessmentQuestionOrThrow(id, tenantId);
  const versionStatus = toText(existing?.section?.assessmentVersion?.versionStatus);
  if (versionStatus !== 'draft') {
    throw new AssessmentManagementError(409, 'Only draft assessment versions can be structurally modified');
  }
  const data = await sanitizeAssessmentQuestionPayload(body, tenantId, existing);
  await ensureAssessmentQuestionUnique(Number(data.section), Number(data.question), tenantId, Number(existing.id));
  await strapi.db.query(ASSESSMENT_QUESTION_UID).update({ where: { id: existing.id }, data });
  const row = await findAssessmentQuestionOrThrow(existing.id, tenantId);
  return mapAssessmentQuestion(row);
}

export async function removeAssessmentQuestion(id: unknown, tenantId: number | string) {
  const existing = await findAssessmentQuestionOrThrow(id, tenantId);
  const versionStatus = toText(existing?.section?.assessmentVersion?.versionStatus);
  if (versionStatus !== 'draft') {
    throw new AssessmentManagementError(409, 'Only draft assessment versions can be structurally modified');
  }
  await strapi.db.query(ASSESSMENT_QUESTION_UID).delete({ where: { id: existing.id } });
  return { id: normalizeId(existing) };
}

export async function reorderAssessmentQuestions(sectionId: unknown, body: any, tenantId: number | string) {
  const section = await findAssessmentSectionOrThrow(sectionId, tenantId, { includeQuestions: true });
  ensureVersionDraft(section?.assessmentVersion);
  const payload = extractBody(body);
  const items = Array.isArray(payload.items) ? payload.items : [];
  for (const item of items) {
    const assessmentQuestion = await findAssessmentQuestionOrThrow(item.id, tenantId);
    if (String(extractRelationRef(assessmentQuestion?.section) || assessmentQuestion?.section?.id || '') !== String(section.id)) {
      throw new AssessmentManagementError(400, 'Assessment Question does not belong to the specified section');
    }
    await strapi.db.query(ASSESSMENT_QUESTION_UID).update({
      where: { id: assessmentQuestion.id },
      data: { order: parseRequiredInteger(item.order, 'order') },
    });
  }
  return getAssessmentVersionDetail(extractRelationRef(section.assessmentVersion) || section.assessmentVersion?.id, tenantId);
}
