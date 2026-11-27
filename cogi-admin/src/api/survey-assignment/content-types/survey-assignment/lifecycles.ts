import { extractRelationRef } from '../../../../utils/tenant-scope';
import {
  buildSurveyAssignmentBusinessIdentity,
  buildSurveyAssignmentDedupeKey,
  normalizeSurveyAssignmentContextType,
  SurveyAssignmentContextType,
} from '../../services/assignment-identity';

const SURVEY_ASSIGNMENT_UID = 'api::survey-assignment.survey-assignment';

function toTrimmedString(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toUpperIdentifier(value: unknown): string {
  return toTrimmedString(value).toUpperCase();
}

function toPositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function resolveRelationId(value: unknown): number | null {
  return toPositiveInt(extractRelationRef(value));
}

function toBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  const normalized = toTrimmedString(value).toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return null;
}

async function loadExistingAssignment(where: unknown) {
  const assignmentId = toPositiveInt((where as any)?.id ?? where);
  const documentId = toTrimmedString((where as any)?.documentId);
  const targetWhere = assignmentId
    ? { id: assignmentId }
    : (documentId ? { documentId } : null);

  if (!targetWhere) return null;

  return strapi.db.query(SURVEY_ASSIGNMENT_UID).findOne({
    where: targetWhere,
    select: ['id', 'contextType', 'courseId', 'classSectionId', 'lecturerId', 'isDeleted'],
    populate: {
      tenant: { select: ['id'] },
      survey_campaign: { select: ['id'] },
      respondent: { select: ['id'] },
    },
  });
}

function resolveContextType(value: unknown, fallback?: unknown): SurveyAssignmentContextType | null {
  const direct = normalizeSurveyAssignmentContextType(value);
  if (direct) return direct;
  return normalizeSurveyAssignmentContextType(fallback);
}

function resolveIsDeleted(value: unknown, fallback?: unknown): boolean {
  const direct = toBoolean(value);
  if (direct !== null) return direct;
  const backup = toBoolean(fallback);
  return backup === null ? false : backup;
}

function resolveBusinessIdentityFromData(input: {
  data: Record<string, unknown>;
  existing?: any;
}) {
  const data = input.data || {};
  const existing = input.existing;

  const contextType = resolveContextType(data.contextType, existing?.contextType);
  const tenantId = resolveRelationId(data.tenant) || resolveRelationId(existing?.tenant);
  const campaignId = resolveRelationId(data.survey_campaign) || resolveRelationId(existing?.survey_campaign);
  const respondentId = resolveRelationId(data.respondent) || resolveRelationId(existing?.respondent);

  if (!contextType || !tenantId || !campaignId || !respondentId) {
    return null;
  }

  const courseId = toUpperIdentifier(
    Object.prototype.hasOwnProperty.call(data, 'courseId') ? data.courseId : existing?.courseId,
  );
  const classSectionId = toUpperIdentifier(
    Object.prototype.hasOwnProperty.call(data, 'classSectionId') ? data.classSectionId : existing?.classSectionId,
  );
  const lecturerId = toUpperIdentifier(
    Object.prototype.hasOwnProperty.call(data, 'lecturerId') ? data.lecturerId : existing?.lecturerId,
  );

  return buildSurveyAssignmentBusinessIdentity({
    tenantId,
    campaignId,
    respondentId,
    contextType,
    courseId,
    classSectionId,
    lecturerId,
  });
}

function normalizeIdentifierFields(data: Record<string, unknown>) {
  if (Object.prototype.hasOwnProperty.call(data, 'courseId')) {
    data.courseId = toUpperIdentifier(data.courseId);
  }
  if (Object.prototype.hasOwnProperty.call(data, 'classSectionId')) {
    data.classSectionId = toUpperIdentifier(data.classSectionId);
  }
  if (Object.prototype.hasOwnProperty.call(data, 'lecturerId')) {
    data.lecturerId = toUpperIdentifier(data.lecturerId);
  }
  if (Object.prototype.hasOwnProperty.call(data, 'contextType')) {
    const normalized = normalizeSurveyAssignmentContextType(data.contextType);
    data.contextType = normalized || data.contextType;
  }
}

async function applyDedupeKeyInLifecycle(event: any, existing?: any) {
  const data = (event.params?.data || {}) as Record<string, unknown>;
  normalizeIdentifierFields(data);

  const nextIsDeleted = resolveIsDeleted(data.isDeleted, existing?.isDeleted);
  const identity = resolveBusinessIdentityFromData({
    data,
    existing,
  });

  if (!identity) {
    if (nextIsDeleted) return;
    throw new Error('Survey assignment business identity is incomplete');
  }

  data.dedupeKey = buildSurveyAssignmentDedupeKey(identity);
}

export default {
  async beforeCreate(event: any) {
    await applyDedupeKeyInLifecycle(event);
  },

  async beforeUpdate(event: any) {
    const existing = await loadExistingAssignment(event?.params?.where);
    await applyDedupeKeyInLifecycle(event, existing);
  },
};
