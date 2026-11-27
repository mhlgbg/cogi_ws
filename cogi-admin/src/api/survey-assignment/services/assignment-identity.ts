import { createHash } from 'node:crypto';

export type SurveyAssignmentContextType = 'COURSE_LECTURER' | 'GRADUATION_EXIT';

export type SurveyAssignmentBusinessIdentity = {
  tenantId: number | string;
  campaignId: number;
  respondentId: number;
  contextType: SurveyAssignmentContextType;
  courseId: string;
  classSectionId: string;
  lecturerId: string;
};

export const SURVEY_ASSIGNMENT_ACTIVE_DEDUPE_INDEX = 'ux_survey_assignments_active_dedupe_key';

function toTrimmedString(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function normalizeIdentifier(value: unknown): string {
  return toTrimmedString(value).toUpperCase();
}

export function normalizeSurveyAssignmentContextType(value: unknown): SurveyAssignmentContextType | null {
  const normalized = toTrimmedString(value).toUpperCase();
  if (normalized === 'COURSE_LECTURER' || normalized === 'GRADUATION_EXIT') {
    return normalized;
  }

  return null;
}

export function buildSurveyAssignmentBusinessIdentity(input: {
  tenantId: number | string;
  campaignId: number;
  respondentId: number;
  contextType: SurveyAssignmentContextType;
  courseId?: unknown;
  classSectionId?: unknown;
  lecturerId?: unknown;
}): SurveyAssignmentBusinessIdentity {
  return {
    tenantId: input.tenantId,
    campaignId: Number(input.campaignId),
    respondentId: Number(input.respondentId),
    contextType: input.contextType,
    courseId: normalizeIdentifier(input.courseId),
    classSectionId: normalizeIdentifier(input.classSectionId),
    lecturerId: normalizeIdentifier(input.lecturerId),
  };
}

function buildIdentifierCondition(fieldName: 'courseId' | 'classSectionId' | 'lecturerId', value: string) {
  if (!value) {
    return {
      $or: [
        { [fieldName]: { $eq: '' } },
        { [fieldName]: { $null: true } },
      ],
    };
  }

  return {
    [fieldName]: {
      $eqi: value,
    },
  };
}

export function buildSurveyAssignmentIdentityWhere(
  identity: SurveyAssignmentBusinessIdentity,
  options?: {
    activeOnly?: boolean;
    excludeAssignmentId?: number | null;
  },
) {
  const whereClauses: Record<string, unknown>[] = [
    {
      tenant: {
        id: {
          $eq: identity.tenantId,
        },
      },
    },
    {
      survey_campaign: {
        id: {
          $eq: identity.campaignId,
        },
      },
    },
    {
      respondent: {
        id: {
          $eq: identity.respondentId,
        },
      },
    },
    {
      contextType: {
        $eq: identity.contextType,
      },
    },
    buildIdentifierCondition('courseId', identity.courseId),
    buildIdentifierCondition('classSectionId', identity.classSectionId),
    buildIdentifierCondition('lecturerId', identity.lecturerId),
  ];

  if (options?.activeOnly !== false) {
    whereClauses.push({
      isDeleted: {
        $ne: true,
      },
    });
  }

  if (Number.isInteger(options?.excludeAssignmentId) && Number(options?.excludeAssignmentId) > 0) {
    whereClauses.push({
      id: {
        $ne: Number(options?.excludeAssignmentId),
      },
    });
  }

  return {
    $and: whereClauses,
  };
}

export function toSurveyAssignmentBusinessKey(identity: SurveyAssignmentBusinessIdentity) {
  return [
    String(identity.tenantId),
    String(identity.campaignId),
    String(identity.respondentId),
    identity.contextType,
    identity.courseId,
    identity.classSectionId,
    identity.lecturerId,
  ].join('||');
}

export function toSurveyAssignmentCanonicalIdentityArray(identity: SurveyAssignmentBusinessIdentity): string[] {
  return [
    String(identity.tenantId),
    String(identity.campaignId),
    String(identity.respondentId),
    identity.contextType,
    identity.courseId,
    identity.classSectionId,
    identity.lecturerId,
  ];
}

export function buildSurveyAssignmentDedupeKey(identity: SurveyAssignmentBusinessIdentity) {
  const canonicalPayload = JSON.stringify(toSurveyAssignmentCanonicalIdentityArray(identity));
  return createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

function toErrorText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

export function isSurveyAssignmentDedupeUniqueViolation(error: any): boolean {
  if (toErrorText(error?.code) !== '23505') return false;

  const payload = [
    toErrorText(error?.constraint),
    toErrorText(error?.message),
    toErrorText(error?.detail),
  ].join(' ').toLowerCase();

  return payload.includes(SURVEY_ASSIGNMENT_ACTIVE_DEDUPE_INDEX)
    || payload.includes('dedupe_key');
}
