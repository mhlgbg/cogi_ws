import { createHash, randomInt, randomUUID } from 'node:crypto';
import { mergeTenantWhere, resolveCurrentTenantId, whereByParam } from '../../../utils/tenant-scope';
import {
  buildAssessmentSessionSnapshot,
  ensureVersionIsEligibleForSession,
  extractRelationNumericId,
  isSnapshotComplete,
  relationsMatch,
} from '../../../utils/exam-session-workflow';
import { assessVersionQuality } from '../../assessment-quality/services/assessment-quality';
import { getAssessmentResultDetail, previewAssessmentAttemptRescore, rescoreAssessmentAttempt, scoreAssessmentAttempt } from '../../assessment-scoring/services/assessment-scoring';

const SESSION_UID = 'api::assessment-session.assessment-session';
const CANDIDATE_UID = 'api::assessment-session-candidate.assessment-session-candidate';
const FORM_UID = 'api::session-exam-form.session-exam-form';
const ASSIGNMENT_UID = 'api::session-exam-assignment.session-exam-assignment';
const ASSESSMENT_ATTEMPT_UID = 'api::assessment-attempt.assessment-attempt';
const ASSESSMENT_RESULT_UID = 'api::assessment-result.assessment-result';
const ASSESSMENT_SPEAKING_REVIEW_UID = 'api::assessment-speaking-review.assessment-speaking-review';
const ASSESSMENT_PLACEMENT_CONFIRMATION_UID = 'api::assessment-placement-confirmation.assessment-placement-confirmation';
const CAMPAIGN_UID = 'api::exam-campaign.exam-campaign';
const ASSESSMENT_UID = 'api::assessment.assessment';
const ASSESSMENT_VERSION_UID = 'api::assessment-version.assessment-version';
const SUBJECT_UID = 'api::subject.subject';
const USER_TENANT_UID = 'api::user-tenant.user-tenant';
const RETRY_GRANT_UID = 'api::exam-retry-grant.exam-retry-grant';

type DistributionOptions = {
  mode: 'check' | 'verify' | 'distribute';
  campaignRef?: unknown;
  sessionRefs?: unknown[];
};

function requestData(ctx: any) {
  const body = ctx?.request?.body || {};
  return body?.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : body;
}

function relationId(value: any) {
  return Number(value?.id ?? value ?? 0);
}

function sessionRefFromContext(ctx: any) {
  return ctx?.params?.id ?? ctx?.params?.documentId ?? ctx?.params?.sessionId ?? null;
}

function attemptRefFromContext(ctx: any) {
  return ctx?.params?.attemptId ?? ctx?.params?.attemptDocumentId ?? null;
}

async function resolveAuthUser(ctx: any) {
  const stateUser = ctx.state?.user;
  if (stateUser?.id) return stateUser;
  const header = ctx.request?.headers?.authorization || ctx.request?.header?.authorization || '';
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;
  try {
    const decoded = await strapi.plugin('users-permissions')?.service('jwt')?.verify(token);
    if (!decoded?.id) return null;
    return strapi.db.query('plugin::users-permissions.user').findOne({
      where: { id: decoded.id },
      select: ['id', 'email', 'blocked'],
    });
  } catch {
    return null;
  }
}

async function authorize(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const user = await resolveAuthUser(ctx);
  if (!user?.id || user.blocked) throw Object.assign(new Error('Unauthorized'), { status: 401 });
  const membership = await strapi.db.query(USER_TENANT_UID).findOne({
    where: { user: user.id, tenant: tenantId, userTenantStatus: 'active' },
    select: ['id'],
  });
  if (!membership?.id) throw Object.assign(new Error('You do not have access to this tenant'), { status: 403 });
  return { tenantId, user };
}

async function loadCampaign(ref: unknown, tenantId: number | string) {
  if (!ref) return null;
  return strapi.db.query(CAMPAIGN_UID).findOne({
    where: mergeTenantWhere(whereByParam(ref), tenantId),
    select: ['id', 'documentId', 'code', 'name'],
  });
}

async function loadSession(ref: unknown, tenantId: number | string, trx?: any) {
  const params: any = {
    where: mergeTenantWhere(whereByParam(ref), tenantId),
    populate: ['campaign', 'slot', 'subject'],
  };
  if (trx) params.transacting = trx;
  const session = await strapi.db.query(SESSION_UID).findOne(params);
  if (!session?.subject?.id) {
    const knex = trx || strapi.db.connection;
    const subjectRow = await knex('subjects')
      .join('assessment_sessions_subject_lnk', 'subjects.id', 'assessment_sessions_subject_lnk.subject_id')
      .select('subjects.id', 'subjects.document_id', 'subjects.code', 'subjects.title')
      .where({ 'assessment_sessions_subject_lnk.assessment_session_id': Number(session?.id || 0) })
      .first();
    if (subjectRow) {
      session.subject = {
        id: Number(subjectRow.id),
        documentId: subjectRow.document_id || null,
        code: subjectRow.code || '',
        title: subjectRow.title || '',
      };
    }
  }
  if (!extractRelationNumericId(session?.slot) && !session?.slot?.documentId) {
    const knex = trx || strapi.db.connection;
    const slotRow = await knex('exam_slots')
      .join('assessment_sessions_slot_lnk', 'exam_slots.id', 'assessment_sessions_slot_lnk.exam_slot_id')
      .select('exam_slots.id', 'exam_slots.document_id', 'exam_slots.code', 'exam_slots.name')
      .where({ 'assessment_sessions_slot_lnk.assessment_session_id': Number(session?.id || 0) })
      .first();
    if (slotRow) {
      session.slot = {
        id: Number(slotRow.id),
        documentId: slotRow.document_id || null,
        code: slotRow.code || '',
        name: slotRow.name || '',
      };
    }
  }
  return session;
}

async function loadSessionData(session: any, tenantId: number | string, trx?: any) {
  const common: any = { transacting: trx };
  if (!extractRelationNumericId(session?.subject) && !session?.subject?.documentId) {
    const knex = trx || strapi.db.connection;
    const subjectRow = await knex('subjects')
      .join('assessment_sessions_subject_lnk', 'subjects.id', 'assessment_sessions_subject_lnk.subject_id')
      .select('subjects.id', 'subjects.document_id', 'subjects.code', 'subjects.title')
      .where({ 'assessment_sessions_subject_lnk.assessment_session_id': Number(session?.id || 0) })
      .first();
    if (subjectRow) {
      session.subject = {
        id: Number(subjectRow.id),
        documentId: subjectRow.document_id || null,
        code: subjectRow.code || '',
        title: subjectRow.title || '',
      };
    }
  }
  const [candidates, forms, assignments] = await Promise.all([
    strapi.db.query(CANDIDATE_UID).findMany({
      where: mergeTenantWhere({ assessmentSession: session.id }, tenantId),
      populate: ['learner'],
      orderBy: [{ id: 'asc' }],
      ...common,
    }),
    strapi.db.query(FORM_UID).findMany({
      where: mergeTenantWhere({ assessmentSession: session.id }, tenantId),
      populate: {
        assessmentSession: { select: ['id'] },
        assessment: { select: ['id', 'documentId'], populate: { subject: { select: ['id', 'documentId'] } } },
        assessmentVersion: { select: ['id', 'documentId', 'versionStatus'], populate: { assessment: { select: ['id', 'documentId'] } } },
        tenant: { select: ['id'] },
      },
      orderBy: [{ id: 'asc' }],
      ...common,
    }),
    strapi.db.query(ASSIGNMENT_UID).findMany({
      where: mergeTenantWhere({ assessmentSession: session.id }, tenantId),
      populate: ['sessionCandidate', 'sessionExamForm'],
      orderBy: [{ id: 'asc' }],
      ...common,
    }),
  ]);
  const normalizedForms = await Promise.all((forms || []).map(async (form: any) => {
    let assessment = form.assessment;
    if (!assessment?.id) {
      const assessmentRef = extractRelationNumericId(form.assessment);
      if (assessmentRef) {
        assessment = await strapi.db.query(ASSESSMENT_UID).findOne({
          where: mergeTenantWhere({ id: assessmentRef }, tenantId),
          populate: { subject: { select: ['id', 'documentId', 'code', 'title'] } },
          ...common,
        });
      }
    } else if (!assessment.subject) {
      assessment = await strapi.db.query(ASSESSMENT_UID).findOne({
        where: mergeTenantWhere({ id: Number(assessment.id) }, tenantId),
        populate: { subject: { select: ['id', 'documentId', 'code', 'title'] } },
        ...common,
      });
    }
    if (assessment?.id && !assessment.subject) {
      const knex = trx || strapi.db.connection;
      const subjectRow = await knex('subjects')
        .join('assessments_subject_lnk', 'subjects.id', 'assessments_subject_lnk.subject_id')
        .select('subjects.id', 'subjects.document_id', 'subjects.code', 'subjects.title')
        .where({ 'assessments_subject_lnk.assessment_id': Number(assessment.id) })
        .first();
      if (subjectRow) {
        assessment = {
          ...assessment,
          subject: {
            id: Number(subjectRow.id),
            documentId: subjectRow.document_id || null,
            code: subjectRow.code || '',
            title: subjectRow.title || '',
          },
        };
      }
    }

    let version = form.assessmentVersion;
    if (!version?.id) {
      const versionRef = extractRelationNumericId(form.assessmentVersion);
      if (versionRef) {
        version = await strapi.db.query(ASSESSMENT_VERSION_UID).findOne({
          where: mergeTenantWhere({ id: versionRef }, tenantId),
          populate: { assessment: { select: ['id', 'documentId'] } },
          ...common,
        });
      }
    }

    return {
      ...form,
      assessmentSession: form.assessmentSession?.id ? form.assessmentSession : { id: Number(session.id), documentId: session.documentId || null },
      assessment,
      assessmentVersion: version,
    };
  }));

  return { candidates: candidates || [], forms: normalizedForms, assignments: assignments || [] };
}

function inspectFormRelations(session: any, form: any) {
  if (relationId(form?.assessmentSession) !== Number(session?.id || 0)) {
    return 'Đề không thuộc phiên hiện tại';
  }
  if (!form?.assessment?.id || !form?.assessmentVersion?.id) {
    return 'Đề thiếu Assessment hoặc Assessment Version nguồn';
  }
  if (!relationsMatch(form.assessmentVersion?.assessment, form.assessment)) {
    return 'Assessment Version không thuộc Assessment đã liên kết';
  }
  if (!session?.subject) {
    return 'Không thể tải quan hệ Subject của phiên';
  }
  if (!form?.assessment?.subject) {
    return 'Không thể tải quan hệ Subject của Assessment';
  }
  if (!relationsMatch(form.assessment?.subject, session?.subject)) {
    return 'Assessment không thuộc môn thi của phiên';
  }
  if (String(form.assessmentVersion?.versionStatus || '').toLowerCase() === 'retired') {
    return 'Assessment Version nguồn đã ngừng sử dụng';
  }
  return null;
}

function summarizeSession(session: any, data: any) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const duplicateLearnerIds = new Set<number>();
  const seenLearnerIds = new Set<number>();

  const sessionStatus = String(session?.status || '').toLowerCase();
  if (sessionStatus !== 'draft') {
    errors.push('Phiên không còn ở trạng thái nháp, không thể tạo thêm assignment dự kiến');
  }

  if (!data.forms.length) errors.push('Phiên chưa có đề');
  const validForms = data.forms.filter((form: any) => {
    const error = inspectFormRelations(session, form);
    if (error) {
      errors.push(`Một đề trong bộ đề không hợp lệ: ${error}`);
      return false;
    }
    return true;
  });

  const eligibleCandidates = data.candidates.filter((candidate: any) => {
    const learner = candidate?.learner;
    const eligible = String(candidate?.enrollmentStatus || '').toLowerCase() === 'enrolled'
      && learner?.id
      && String(learner?.learnerStatus || 'active').toLowerCase() === 'active';
    if (!eligible) return false;
    const learnerId = Number(learner.id);
    if (seenLearnerIds.has(learnerId)) duplicateLearnerIds.add(learnerId);
    seenLearnerIds.add(learnerId);
    return true;
  });

  if (duplicateLearnerIds.size) {
    errors.push(`Phát hiện ${duplicateLearnerIds.size} thí sinh bị ghi danh trùng trong phiên`);
  }
  if (!eligibleCandidates.length) errors.push('Phiên không có thí sinh đủ điều kiện');

  const eligibleKeys = new Set(eligibleCandidates.map((candidate: any) => Number(candidate.id)));
  const assignmentsForEligible = data.assignments.filter((assignment: any) => eligibleKeys.has(relationId(assignment.sessionCandidate)));
  const assignedCandidateIds = new Set(assignmentsForEligible.map((assignment: any) => relationId(assignment.sessionCandidate)));
  const alreadyAssigned = assignedCandidateIds.size;
  const unassigned = Math.max(0, eligibleCandidates.length - alreadyAssigned);

  if (alreadyAssigned !== assignmentsForEligible.length) {
    errors.push('Phát hiện nhiều assignment cho cùng một thí sinh');
  }
  const validFormIds = new Set(validForms.map((form: any) => Number(form.id)));
  for (const assignment of data.assignments) {
    if (!eligibleKeys.has(relationId(assignment.sessionCandidate)) || !validFormIds.has(relationId(assignment.sessionExamForm))) {
      errors.push('Phát hiện assignment không còn khớp thí sinh hoặc đề hợp lệ');
      break;
    }
  }

  const confirmedAssignments = data.assignments.filter(
    (assignment: any) => String(assignment?.assignmentStatus || '').toLowerCase() === 'confirmed',
  ).length;
  const provisionalAssignments = data.assignments.filter(
    (assignment: any) => !assignment?.assignmentStatus
      || String(assignment.assignmentStatus).toLowerCase() === 'provisional',
  ).length;
  const distributionState = !data.forms.length
    ? 'no_forms'
    : !eligibleCandidates.length
      ? 'no_candidates'
      : errors.length
        ? 'blocked'
        : confirmedAssignments === eligibleCandidates.length
          ? 'confirmed'
          : unassigned === 0
            ? 'complete_provisional'
            : alreadyAssigned > 0
              ? 'partial'
              : 'unassigned';

  return {
    sessionId: session.id,
    sessionDocumentId: session.documentId || null,
    sessionCode: session.code || '',
    sessionName: session.name || '',
    slotId: relationId(session.slot) || null,
    subjectId: relationId(session.subject) || null,
    eligibleCandidates: eligibleCandidates.length,
    alreadyAssigned,
    unassigned,
    sessionStatus,
    selectedExamForms: data.forms.length,
    lockedExamForms: data.forms.filter((form: any) => String(form?.status || '').toLowerCase() === 'locked').length,
    examForms: validForms.length,
    provisionalAssignments,
    confirmedAssignments,
    distributionState,
    canDistributeProvisional: errors.length === 0 && validForms.length > 0,
    canOpenExam: false,
    errors,
    warnings,
    validForms,
    eligibleCandidatesList: eligibleCandidates,
    assignedCandidateIds,
    assignments: data.assignments,
  };
}

function shuffle<T>(items: T[]) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function chooseBalancedForm(forms: any[], formCounts: Map<number, number>) {
  const minCount = Math.min(...forms.map((form) => formCounts.get(Number(form.id)) || 0));
  const leastUsed = forms.filter((form) => (formCounts.get(Number(form.id)) || 0) === minCount);
  return leastUsed[randomInt(leastUsed.length)];
}

async function lockSession(sessionId: number, trx: any) {
  const client = String((strapi as any)?.db?.connection?.client?.config?.client || '').toLowerCase();
  if (client.includes('pg')) {
    await trx.raw('SELECT pg_advisory_xact_lock(?, ?)', [Number(sessionId), 730017]);
  }
}

function resolveRequestedRefs(ctx: any, supplied: unknown[], campaignScoped: boolean) {
  if (supplied.length) return supplied;
  const payload = requestData(ctx);
  const raw = payload?.sessionIds ?? payload?.sessions ?? payload?.sessionRefs ?? [];
  if (Array.isArray(raw) && raw.length) return raw;
  if (campaignScoped) return [];
  const single = sessionRefFromContext(ctx);
  return single ? [single] : [];
}

function assertSessionCampaign(session: any, campaign: any) {
  if (!campaign) return;
  if (relationId(session?.campaign) !== Number(campaign.id)) {
    throw new Error(`Phiên ${session?.code || session?.id} không thuộc đợt thi hiện tại`);
  }
}

async function loadSummaries(ctx: any, options: DistributionOptions) {
  const { tenantId } = await authorize(ctx);
  const campaign = await loadCampaign(options.campaignRef, tenantId);
  if (options.campaignRef && !campaign) throw new Error('Campaign not found');
  const refs = resolveRequestedRefs(ctx, options.sessionRefs || [], Boolean(campaign));
  if (!refs.length) {
    if (!campaign) throw new Error('At least one assessment session is required');
    const campaignSessions = await strapi.db.query(SESSION_UID).findMany({
      where: mergeTenantWhere({ campaign: campaign.id }, tenantId),
      orderBy: [{ createdAt: 'asc' }],
    });
    return Promise.all((campaignSessions || []).map(async (session: any) => {
      const data = await loadSessionData(session, tenantId);
      return summarizeSession(session, data);
    }));
  }

  const summaries = [];
  const seen = new Set<number>();
  for (const ref of refs) {
    const session = await loadSession(ref, tenantId);
    if (!session?.id) throw new Error(`Assessment session not found: ${String(ref)}`);
    assertSessionCampaign(session, campaign);
    if (seen.has(Number(session.id))) continue;
    seen.add(Number(session.id));
    summaries.push(summarizeSession(session, await loadSessionData(session, tenantId)));
  }
  return summaries;
}

function publicSummary(summary: any) {
  const {
    validForms: _validForms,
    eligibleCandidatesList: _eligibleCandidates,
    assignedCandidateIds: _assignedCandidateIds,
    assignments: _assignments,
    ...safe
  } = summary;
  return safe;
}

export async function inspectExamDistribution(ctx: any, campaignRef?: unknown) {
  const summaries = await loadSummaries(ctx, { mode: 'check', campaignRef });
  return {
    sessions: summaries.map(publicSummary),
    totals: {
      sessions: summaries.length,
      eligibleCandidates: summaries.reduce((sum, row) => sum + row.eligibleCandidates, 0),
      alreadyAssigned: summaries.reduce((sum, row) => sum + row.alreadyAssigned, 0),
      unassigned: summaries.reduce((sum, row) => sum + row.unassigned, 0),
      eligibleSessions: summaries.filter((row) => row.canDistributeProvisional).length,
    },
  };
}

export async function distributeExams(ctx: any, campaignRef?: unknown) {
  const { tenantId, user } = await authorize(ctx);
  const campaign = await loadCampaign(campaignRef, tenantId);
  if (campaignRef && !campaign) throw new Error('Campaign not found');
  const refs = resolveRequestedRefs(ctx, [], Boolean(campaign));
  if (!refs.length) throw new Error('At least one assessment session is required');
  const results: any[] = [];
  const operationId = randomUUID();

  for (const ref of refs) {
    const outcome = {
      sessionCode: '',
      sessionDocumentId: null as string | null,
      beforeAssigned: 0,
      newlyAssigned: 0,
      afterAssigned: 0,
      remaining: 0,
      skipped: false,
      errors: [] as string[],
      warnings: [] as string[],
    };

    try {
      await strapi.db.transaction(async ({ trx }: any) => {
        const session = await loadSession(ref, tenantId, trx);
        if (!session?.id) throw new Error('Assessment session not found');
        assertSessionCampaign(session, campaign);
        await lockSession(Number(session.id), trx);
        const data = await loadSessionData(session, tenantId, trx);
        const summary = summarizeSession(session, data);
        outcome.sessionCode = summary.sessionCode;
        outcome.sessionDocumentId = summary.sessionDocumentId;
        outcome.beforeAssigned = summary.alreadyAssigned;
        outcome.errors = summary.errors;
        outcome.warnings = summary.warnings;

        if (!summary.canDistributeProvisional) {
          outcome.skipped = true;
          outcome.afterAssigned = summary.alreadyAssigned;
          outcome.remaining = summary.unassigned;
          return;
        }

        const toAssign = shuffle<any>(summary.eligibleCandidatesList.filter(
          (candidate: any) => !summary.assignedCandidateIds.has(Number(candidate.id)),
        ));
        const formCounts = new Map<number, number>();
        for (const form of summary.validForms) formCounts.set(Number(form.id), 0);
        for (const assignment of summary.assignments) {
          const formId = relationId(assignment.sessionExamForm);
          if (formCounts.has(formId)) formCounts.set(formId, (formCounts.get(formId) || 0) + 1);
        }

        const assignedAt = new Date().toISOString();
        for (const candidate of toAssign) {
          const learnerId = Number(candidate?.learner?.id || 0);
          const form = chooseBalancedForm(summary.validForms, formCounts);
          const formId = Number(form.id);
          const distributionKey = `${String(tenantId)}:${Number(session.id)}:${learnerId}`;
          await strapi.db.query(ASSIGNMENT_UID).create({
            data: {
              tenant: tenantId,
              assessmentSession: session.id,
              sessionCandidate: candidate.id,
              sessionExamForm: formId,
              distributionKey,
              assignedAt,
              assignmentStatus: 'provisional',
              assignedBy: user.id,
              metadata: { operationId },
            },
            transacting: trx,
          } as any);
          formCounts.set(formId, (formCounts.get(formId) || 0) + 1);
          outcome.newlyAssigned += 1;
        }

        const refreshed = await loadSessionData(session, tenantId, trx);
        const verified = summarizeSession(session, refreshed);
        if (verified.errors.length || verified.assignments.length !== verified.eligibleCandidates - verified.unassigned) {
          throw new Error('Không thể đối soát số assignment sau khi phân phối');
        }
        outcome.afterAssigned = verified.alreadyAssigned;
        outcome.remaining = verified.unassigned;
      });
    } catch (error: any) {
      outcome.errors = [error?.message || 'Không thể phân phối phiên'];
      outcome.skipped = false;
      outcome.newlyAssigned = 0;
      outcome.afterAssigned = outcome.beforeAssigned;
    }
    results.push(outcome);
  }

  const totalNewlyAssigned = results.reduce((sum, row) => sum + row.newlyAssigned, 0);
  strapi.log.info(
    `[exam-distribution] operation=${operationId} actor=${user.id} tenant=${tenantId} sessions=${results.length} newlyAssigned=${totalNewlyAssigned}`,
  );
  return {
    operationId,
    sessions: results,
    totals: {
      sessions: results.length,
      successful: results.filter((row) => !row.errors.length && !row.skipped).length,
      skipped: results.filter((row) => row.skipped).length,
      failed: results.filter((row) => row.errors.length && !row.skipped).length,
      newlyAssigned: totalNewlyAssigned,
    },
  };
}

export async function verifyExamDistribution(ctx: any, campaignRef?: unknown) {
  const checked = await inspectExamDistribution(ctx, campaignRef);
  return {
    ...checked,
    verificationOnly: true,
  };
}

function canonicalJson(value: any): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

async function loadFullVersion(form: any, tenantId: number | string, trx?: any) {
  const versionId = relationId(form?.assessmentVersion);
  if (!versionId) return null;
  const params: any = {
    where: mergeTenantWhere({ id: versionId }, tenantId),
    populate: {
      assessment: { populate: ['subject'] },
      sections: {
        populate: {
          questions: {
            populate: {
              question: { populate: ['options'] },
            },
          },
        },
      },
    },
  };
  if (trx) params.transacting = trx;
  return strapi.db.query(ASSESSMENT_VERSION_UID).findOne(params);
}

function compareExamFormsSummary(forms: any[]) {
  const warnings: string[] = [];
  const questionCounts = Array.from(new Set(forms.map((form) => Number(form.questionCount || 0))));
  const pointTotals = Array.from(new Set(forms.map((form) => Number(form.totalPoints || 0))));
  const durations = Array.from(new Set(forms.map((form) => Number(form.durationMinutes || 0))));
  const sectionCounts = Array.from(new Set(forms.map((form) => Number(form.sectionCount || 0))));
  if (questionCounts.length > 1) warnings.push('Các đề có số câu hỏi khác nhau.');
  if (pointTotals.length > 1) warnings.push('Các đề có tổng điểm khác nhau.');
  if (durations.length > 1) warnings.push('Các đề có thời lượng khác nhau.');
  if (sectionCounts.length > 1) warnings.push('Các đề có số Section khác nhau.');
  return warnings;
}

export async function inspectSessionFinalization(ctx: any, campaignRef?: unknown) {
  const { tenantId } = await authorize(ctx);
  const campaign = await loadCampaign(campaignRef, tenantId);
  let refs = resolveRequestedRefs(ctx, [], Boolean(campaign));
  if (!refs.length && campaign) {
    const campaignSessions = await strapi.db.query(SESSION_UID).findMany({
      where: mergeTenantWhere({ campaign: campaign.id }, tenantId),
      select: ['id', 'documentId'],
      orderBy: [{ id: 'asc' }],
    });
    refs = (campaignSessions || []).map((session: any) => session.documentId || session.id);
  }
  if (!refs.length) throw new Error('At least one assessment session is required');

  const sessions: any[] = [];
  for (const ref of refs) {
    const session = await loadSession(ref, tenantId);
    if (!session?.id) {
      sessions.push({
        sessionCode: '',
        sessionDocumentId: String(ref),
        errors: ['Phiên thi không tồn tại trong tenant hiện tại'],
        warnings: [],
        canFinalize: false,
      });
      continue;
    }
    if (campaign && relationId(session.campaign) !== Number(campaign.id)) {
      sessions.push({
        sessionId: session.id,
        sessionDocumentId: session.documentId || null,
        sessionCode: session.code || '',
        errors: ['Phiên không thuộc đợt thi hiện tại'],
        warnings: [],
        canFinalize: false,
      });
      continue;
    }

    const data = await loadSessionData(session, tenantId);
    const errors: string[] = [];
    const warnings: string[] = [];
    const status = String(session.status || '').toLowerCase();
    if (status !== 'draft') errors.push('Phiên không còn ở trạng thái draft');
    if (!session.campaign) errors.push('Phiên thiếu Đợt thi');
    if (!session.slot) errors.push('Phiên thiếu Ca thi');
    if (!session.subject) errors.push('Phiên thiếu Môn thi');
    if (!session.startAt || !session.endAt) warnings.push('Phiên chưa có đầy đủ thời gian bắt đầu/kết thúc');
    else if (new Date(session.endAt).getTime() <= new Date(session.startAt).getTime()) {
      errors.push('Thời gian kết thúc phiên không hợp lệ');
    }
    if (!Number.isInteger(Number(session.durationMinutes)) || Number(session.durationMinutes) <= 0) {
      errors.push('Thời lượng làm bài phiên không hợp lệ');
    }

    if (!data.forms.length) errors.push('Phiên chưa có Session Exam Form');
    const fullFormSummaries: any[] = [];
    for (const form of data.forms) {
      const version = await loadFullVersion(form, tenantId);
      const assessment = form.assessment?.id
        ? await strapi.db.query(ASSESSMENT_UID).findOne({
            where: mergeTenantWhere({ id: Number(form.assessment.id) }, tenantId),
            populate: { subject: { select: ['id', 'documentId', 'code', 'title'] } },
          })
        : null;
      if (!assessment || !version) {
        errors.push(`Đề #${form.id} thiếu Assessment hoặc Assessment Version nguồn`);
        continue;
      }
      if (!relationsMatch(assessment.subject, session.subject)) {
        errors.push(`Đề #${form.id} thuộc môn khác môn thi của phiên`);
      }
      if (!relationsMatch(version.assessment, assessment)) {
        errors.push(`Đề #${form.id} có Assessment Version không thuộc Assessment`);
      }
      try {
        ensureVersionIsEligibleForSession(version, assessment, session.subject, { allowDraft: true });
      } catch (error: any) {
        errors.push(`Đề #${form.id}: ${error?.message || 'dữ liệu nguồn không hợp lệ'}`);
        continue;
      }

      const quality = assessVersionQuality({
        ...version,
        assessment: {
          ...assessment,
          subject: assessment.subject || session.subject,
        },
      }, tenantId);
      if (!quality.canUseForExam) {
        for (const issue of quality.errors) {
          errors.push(`Đề #${form.id}: ${issue.message}`);
        }
        continue;
      }

      const snapshot = buildAssessmentSessionSnapshot(version, {
        campaign: session.campaign,
        slot: session.slot,
        subject: session.subject,
        assessment,
      });
      if (!snapshot || !isSnapshotComplete(snapshot)) {
        let missingTextCount = 0;
        for (const section of (snapshot?.sections || [])) {
          for (const question of (section?.questions || [])) {
            if (!String(question?.question?.questionText || '').trim()) missingTextCount += 1;
          }
        }
        if (missingTextCount > 0) {
          errors.push(`Đề #${form.id} không thể tạo snapshot: ${missingTextCount} câu thiếu nội dung`);
        } else {
          errors.push(`Đề #${form.id} không thể tạo snapshot đầy đủ`);
        }
      } else {
        const sections = Array.isArray(snapshot.sections) ? snapshot.sections : [];
        let questionCount = 0;
        let totalPoints = 0;
        for (const section of sections) {
          questionCount += Array.isArray(section.questions) ? section.questions.length : 0;
          for (const question of (section.questions || [])) totalPoints += Number(question.points || 0);
        }
        fullFormSummaries.push({
          id: form.id,
          sectionCount: sections.length,
          questionCount,
          totalPoints,
          durationMinutes: Number(version.durationMinutes || 0),
        });
      }
    }
    warnings.push(...compareExamFormsSummary(fullFormSummaries));

    const eligibleCandidates = data.candidates.filter((candidate: any) =>
      String(candidate.enrollmentStatus || '').toLowerCase() === 'enrolled'
      && candidate.learner?.id
      && String(candidate.learner?.learnerStatus || 'active').toLowerCase() === 'active'
    );

    if (!eligibleCandidates.length) errors.push('Phiên không có thí sinh hợp lệ');
    const candidateIds = eligibleCandidates.map((candidate: any) => Number(candidate.id));
    const uniqueCandidateIds = new Set(candidateIds);
    if (candidateIds.length !== uniqueCandidateIds.size) errors.push('Phát hiện candidate thí sinh trùng trong phiên');

    const assignmentRows = data.assignments || [];
    const assignmentCandidateIds = assignmentRows
      .map((assignment: any) => relationId(assignment.sessionCandidate))
      .filter((id: number) => id > 0);
    if (new Set(assignmentCandidateIds).size !== assignmentCandidateIds.length) {
      errors.push('Phát hiện assignment trùng');
    }
    for (const candidateId of candidateIds) {
      if (!assignmentCandidateIds.includes(candidateId)) {
        errors.push('Còn thí sinh đủ điều kiện chưa có assignment');
        break;
      }
    }
    for (const assignment of assignmentRows) {
      const candidateId = relationId(assignment.sessionCandidate);
      const formId = relationId(assignment.sessionExamForm);
      if (!candidateIds.includes(candidateId)) errors.push('Phát hiện assignment thuộc candidate không hợp lệ');
      if (!data.forms.some((form: any) => Number(form.id) === formId)) {
        errors.push('Phát hiện assignment trỏ đến đề không thuộc bộ đề');
      }
      const statusValue = String(assignment.assignmentStatus || '').toLowerCase();
      if (statusValue && !['provisional', 'confirmed'].includes(statusValue)) {
        errors.push('Phát hiện assignment có trạng thái không hợp lệ');
      }
    }

    sessions.push({
      sessionId: session.id,
      sessionDocumentId: session.documentId || null,
      sessionCode: session.code || '',
      sessionName: session.name || '',
      sessionStatus: status,
      examForms: data.forms.length,
      eligibleCandidates: eligibleCandidates.length,
      alreadyAssigned: new Set(assignmentCandidateIds.filter((id: number) => candidateIds.includes(id))).size,
      missingAssignments: Math.max(0, eligibleCandidates.length - new Set(assignmentCandidateIds.filter((id: number) => candidateIds.includes(id))).size),
      provisionalAssignments: assignmentRows.filter((assignment: any) =>
        !assignment.assignmentStatus || String(assignment.assignmentStatus).toLowerCase() === 'provisional'
      ).length,
      confirmedAssignments: assignmentRows.filter((assignment: any) =>
        String(assignment.assignmentStatus || '').toLowerCase() === 'confirmed'
      ).length,
      errors,
      warnings,
      canFinalize: errors.length === 0,
    });
  }

  return {
    sessions,
    totals: {
      sessions: sessions.length,
      eligibleSessions: sessions.filter((session) => session.canFinalize).length,
      blockedSessions: sessions.filter((session) => !session.canFinalize).length,
      examForms: sessions.reduce((sum, session) => sum + Number(session.examForms || 0), 0),
      eligibleCandidates: sessions.reduce((sum, session) => sum + Number(session.eligibleCandidates || 0), 0),
      alreadyAssigned: sessions.reduce((sum, session) => sum + Number(session.alreadyAssigned || 0), 0),
      missingAssignments: sessions.reduce((sum, session) => sum + Number(session.missingAssignments || 0), 0),
    },
  };
}

export async function finalizePreparedSession(ctx: any, campaignRef?: unknown) {
  const { tenantId, user } = await authorize(ctx);
  const campaign = await loadCampaign(campaignRef, tenantId);
  const refs = resolveRequestedRefs(ctx, [], Boolean(campaign));
  if (!refs.length) throw new Error('At least one assessment session is required');

  const operationId = randomUUID();
  const results: any[] = [];
  for (const ref of refs) {
    const result: any = {
      sessionCode: '',
      sessionDocumentId: null,
      sessionId: null,
      lockedExamForms: 0,
      confirmedAssignments: 0,
      warnings: [],
      status: 'failed',
      errors: [],
    };

    try {
      await strapi.db.transaction(async ({ trx }: any) => {
        const session = await loadSession(ref, tenantId, trx);
        if (!session?.id) throw new Error('Assessment session not found');
        result.sessionId = session.id;
        result.sessionDocumentId = session.documentId || null;
        result.sessionCode = session.code || '';
        if (campaign && relationId(session.campaign) !== Number(campaign.id)) {
          throw new Error(`Phiên ${session.code || session.id} không thuộc đợt thi hiện tại`);
        }
        await lockSession(Number(session.id), trx);

        const data = await loadSessionData(session, tenantId, trx);
        const directErrors: string[] = [];
        if (String(session.status || '').toLowerCase() !== 'draft') {
          directErrors.push('Phiên không còn ở trạng thái draft');
        }
        if (!data.forms.length) directErrors.push('Phiên chưa có Session Exam Form');

        const eligibleCandidates = data.candidates.filter((candidate: any) =>
          String(candidate.enrollmentStatus || '').toLowerCase() === 'enrolled'
          && candidate.learner?.id
          && String(candidate.learner?.learnerStatus || 'active').toLowerCase() === 'active'
        );
        if (!eligibleCandidates.length) directErrors.push('Phiên không có thí sinh hợp lệ');

        const candidateIds = eligibleCandidates.map((candidate: any) => Number(candidate.id));
        const assignmentCandidateIds = (data.assignments || [])
          .map((assignment: any) => relationId(assignment.sessionCandidate))
          .filter((id: number) => candidateIds.includes(id));
        if (new Set(assignmentCandidateIds).size !== assignmentCandidateIds.length) {
          directErrors.push('Phát hiện assignment trùng');
        }
        for (const candidateId of candidateIds) {
          if (!assignmentCandidateIds.includes(candidateId)) {
            directErrors.push('Còn thí sinh đủ điều kiện chưa có assignment');
            break;
          }
        }
        for (const assignment of (data.assignments || [])) {
          if (!candidateIds.includes(relationId(assignment.sessionCandidate))) {
            directErrors.push('Phát hiện assignment thuộc candidate không hợp lệ');
            break;
          }
          if (!data.forms.some((form: any) => Number(form.id) === relationId(assignment.sessionExamForm))) {
            directErrors.push('Phát hiện assignment trỏ đến đề không thuộc bộ đề');
            break;
          }
        }
        if (directErrors.length) {
          throw new Error(directErrors.join('; '));
        }

        result.sessionId = session.id;
        result.sessionDocumentId = session.documentId || null;
        result.sessionCode = session.code || '';
        result.warnings = [];

        const snapshots: any[] = [];
        for (const form of data.forms) {
          const version = await loadFullVersion(form, tenantId, trx);
          const assessment = await strapi.db.query(ASSESSMENT_UID).findOne({
            where: mergeTenantWhere({ id: Number(form.assessment?.id || 0) }, tenantId),
            populate: { subject: { select: ['id', 'documentId', 'code', 'title'] } },
            transacting: trx,
          } as any);
          if (!version || !assessment) throw new Error(`Đề #${form.id} thiếu dữ liệu nguồn`);
          ensureVersionIsEligibleForSession(version, assessment, session.subject, { allowDraft: true });

          const quality = assessVersionQuality({
            ...version,
            assessment: {
              ...assessment,
              subject: assessment.subject || session.subject,
            },
          }, tenantId);
          if (!quality.canUseForExam) {
            throw new Error((quality.errors || []).map((issue: any) => issue.message).join('; ') || `Đề #${form.id} không đủ điều kiện chốt`);
          }

          const snapshot = buildAssessmentSessionSnapshot(version, {
            campaign: session.campaign,
            slot: session.slot,
            subject: session.subject,
            assessment,
          });
          if (!snapshot || !isSnapshotComplete(snapshot)) {
            throw new Error(`Đề #${form.id} không thể tạo snapshot đầy đủ`);
          }
          const snapshotHash = createHash('sha256').update(canonicalJson(snapshot)).digest('hex');
          await strapi.db.query(FORM_UID).update({
            where: { id: form.id },
            data: {
              status: 'locked',
              snapshot,
              snapshotHash,
              snapshotCompletedAt: new Date().toISOString(),
              metadata: {
                ...(form.metadata || {}),
                finalizedByUserId: user.id,
                finalizedOperationId: operationId,
                snapshotHash,
              },
            },
            transacting: trx,
          } as any);
          snapshots.push({ id: form.id, snapshotHash, snapshot });
          result.lockedExamForms += 1;
        }

        let confirmedAssignments = 0;
        for (const assignment of data.assignments) {
          if (String(assignment.assignmentStatus || '').toLowerCase() !== 'confirmed') {
            await strapi.db.query(ASSIGNMENT_UID).update({
              where: { id: assignment.id },
              data: {
                assignmentStatus: 'confirmed',
                metadata: {
                  ...(assignment.metadata || {}),
                  confirmedAt: new Date().toISOString(),
                  confirmedByUserId: user.id,
                  confirmedOperationId: operationId,
                },
              },
              transacting: trx,
            } as any);
            confirmedAssignments += 1;
          } else {
            confirmedAssignments += 1;
          }
        }

        await strapi.db.query(SESSION_UID).update({
          where: { id: session.id },
          data: {
            status: 'ready',
            snapshot: snapshots,
            snapshotCompletedAt: new Date().toISOString(),
            snapshotLockedBy: user.id,
            lockedForExecution: true,
          },
          transacting: trx,
        } as any);

        result.confirmedAssignments = confirmedAssignments;
        result.status = 'success';
      });
    } catch (error: any) {
      result.status = 'failed';
      result.errors = [error?.message || 'Không thể chốt phiên'];
    }
    results.push(result);
  }

  strapi.log.info(
    `[exam-finalization] operation=${operationId} actor=${user.id} tenant=${tenantId} sessions=${results.length} successful=${results.filter((row) => row.status === 'success').length}`,
  );
  return {
    operationId,
    sessions: results,
    totals: {
      sessions: results.length,
      successful: results.filter((row) => row.status === 'success').length,
      failed: results.filter((row) => row.status === 'failed').length,
      lockedExamForms: results.reduce((sum, row) => sum + Number(row.lockedExamForms || 0), 0),
      confirmedAssignments: results.reduce((sum, row) => sum + Number(row.confirmedAssignments || 0), 0),
    },
  };
}

function examModeFromSession(session: any) {
  const mode = String(session?.settings?.examMode || '').toLowerCase();
  return mode === 'practice' || mode === 'official' ? mode : 'official';
}

function examAccessStatusFromSession(session: any) {
  const status = String(session?.settings?.examAccessStatus || '').toLowerCase();
  return status === 'open' || status === 'closed' ? status : 'not_open';
}

function examResultPublicationStatusFromSession(session: any) {
  const status = String(session?.settings?.examResultPublicationStatus || '').toLowerCase();
  return status === 'published' ? 'published' : 'hidden';
}

function parseExamAttemptSourceRef(sourceRef: unknown) {
  const matched = /^exam-session:\d+:(\d+):candidate:(\d+)/.exec(String(sourceRef || '').trim());
  if (!matched) return null;
  return {
    sessionId: Number(matched[1]),
    candidateId: Number(matched[2]),
  };
}

function deriveResultWorkflowState(attempt: any, result: any, speakingReview: any, confirmation: any) {
  const attemptStatus = String(attempt?.status || '').toLowerCase();
  if (attemptStatus === 'cancelled') return 'cancelled';
  if (attemptStatus === 'expired') return 'expired';
  if (attemptStatus !== 'submitted') return attempt?.id ? 'in_progress' : 'not_started';
  if (!result?.id) return 'scoring';
  if (Number(result?.pendingManualCount || 0) > 0) return 'manual_scoring_pending';
  if (String(confirmation?.status || '').toLowerCase() === 'confirmed' && confirmation?.confirmedLevel) return 'confirmed';
  if (result?.speakingReviewStatus !== null && result?.speakingReviewStatus !== undefined) {
    const speakingStatus = String(speakingReview?.status || '').toLowerCase();
    if (!speakingReview?.id || speakingStatus === 'pending') return 'speaking_pending';
    if (speakingStatus === 'in_review') return 'speaking_in_review';
  }
  if (result?.confirmationStatus !== null && result?.confirmationStatus !== undefined) return 'confirmation_pending';
  return 'provisional_ready';
}

function toEpoch(value: unknown) {
  if (!value) return null;
  const epoch = new Date(String(value)).getTime();
  return Number.isFinite(epoch) ? epoch : null;
}

function getAttemptSequenceValue(attempt: any) {
  const value = Number(attempt?.examAttemptSequence || 0);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function compareAttemptsByOrderEvidenceDesc(left: any, right: any) {
  const leftSequence = getAttemptSequenceValue(left);
  const rightSequence = getAttemptSequenceValue(right);
  if (leftSequence !== null || rightSequence !== null) {
    if (leftSequence === null) return 1;
    if (rightSequence === null) return -1;
    if (leftSequence !== rightSequence) return rightSequence - leftSequence;
  }
  const leftSubmitted = toEpoch(left?.submittedAt);
  const rightSubmitted = toEpoch(right?.submittedAt);
  if (leftSubmitted !== null || rightSubmitted !== null) {
    if (leftSubmitted === null) return 1;
    if (rightSubmitted === null) return -1;
    if (leftSubmitted !== rightSubmitted) return rightSubmitted - leftSubmitted;
  }
  const leftStarted = toEpoch(left?.startedAt);
  const rightStarted = toEpoch(right?.startedAt);
  if (leftStarted !== null || rightStarted !== null) {
    if (leftStarted === null) return 1;
    if (rightStarted === null) return -1;
    if (leftStarted !== rightStarted) return rightStarted - leftStarted;
  }
  return 0;
}

function sortAttemptsByOrderEvidenceDesc(attempts: any[]) {
  return [...(Array.isArray(attempts) ? attempts : [])].sort(compareAttemptsByOrderEvidenceDesc);
}

function isAttemptOrderAmbiguous(attempts: any[]) {
  if (!Array.isArray(attempts) || attempts.length < 2) return false;
  const [first, second] = sortAttemptsByOrderEvidenceDesc(attempts);
  if (!first?.id || !second?.id) return false;
  if (compareAttemptsByOrderEvidenceDesc(first, second) !== 0) return false;
  return getAttemptSequenceValue(first) === null && getAttemptSequenceValue(second) === null;
}

function isActiveInProgressAttempt(attempt: any, nowEpoch = Date.now()) {
  if (!attempt?.id) return false;
  const status = String(attempt?.status || '').toLowerCase();
  if (!['created', 'in_progress'].includes(status)) return false;
  const expiresAt = toEpoch(attempt?.expiresAt);
  return expiresAt === null || expiresAt > nowEpoch;
}

function isCompletedAttemptStatus(status: unknown) {
  const normalized = String(status || '').toLowerCase();
  return normalized === 'submitted' || normalized === 'expired';
}

function hasScoredResultPayload(result: any) {
  if (!result?.id) return false;
  if (result?.rawScore === null || result?.rawScore === undefined) return false;
  if (result?.maxScore === null || result?.maxScore === undefined) return false;
  const maxScore = Number(result?.maxScore || 0);
  if (!Number.isFinite(maxScore) || maxScore <= 0) return false;
  if (!result?.scoredAt) return false;
  const status = String(result?.status || '').toLowerCase();
  return !['cancelled', 'superseded'].includes(status);
}

function resolveCurrentResultAttempt(candidateAttempts: any[], resultByAttemptId: Map<number, any>) {
  const orderedAttempts = sortAttemptsByOrderEvidenceDesc(candidateAttempts || []);
  const scoredAttempts = orderedAttempts.filter((attempt) => isCompletedAttemptStatus(attempt?.status))
    .filter((attempt) => hasScoredResultPayload(resultByAttemptId.get(Number(attempt.id))));
  if (!scoredAttempts.length) {
    return { attempt: null, result: null, ambiguous: false };
  }
  const orderedScored = sortAttemptsByOrderEvidenceDesc(scoredAttempts);
  const ambiguous = isAttemptOrderAmbiguous(orderedScored);
  if (ambiguous) {
    return { attempt: null, result: null, ambiguous: true };
  }
  const attempt = orderedScored[0];
  return { attempt, result: resultByAttemptId.get(Number(attempt.id)) || null, ambiguous: false };
}

function readPublishedCandidateSnapshot(settings: any) {
  const snapshot = settings?.examResultPublishedCandidates;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return {};
  return snapshot;
}

function resolvePublishedAttemptIdForCandidate(settings: any, candidateId: number) {
  const snapshot = readPublishedCandidateSnapshot(settings);
  const record = snapshot?.[String(candidateId)];
  if (record === null || record === undefined) return null;
  if (typeof record === 'number') return Number.isInteger(record) && record > 0 ? record : null;
  if (typeof record === 'object') {
    const value = Number((record as any)?.attemptId || 0);
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  return null;
}

function mergeSessionSettings(session: any, patch: Record<string, any>) {
  const current = session?.settings && typeof session.settings === 'object' && !Array.isArray(session.settings)
    ? session.settings
    : {};
  return { ...current, ...patch };
}

function countSnapshotQuestions(definitionSnapshot: any) {
  return (Array.isArray(definitionSnapshot?.sections) ? definitionSnapshot.sections : []).reduce((sum: number, section: any) =>
    sum + (Array.isArray(section?.questions) ? section.questions.length : 0),
  0);
}

function countScoringQuestions(scoringSnapshot: any) {
  return (Array.isArray(scoringSnapshot?.sections) ? scoringSnapshot.sections : []).reduce((sum: number, section: any) =>
    sum + (Array.isArray(section?.questions) ? section.questions.length : 0),
  0);
}

function isLockedFormSnapshotRecoverable(form: any) {
  if (!form?.id) return false;
  if (String(form?.status || '').toLowerCase() !== 'locked') return false;
  if (!form?.snapshot || !form?.snapshotHash) return false;
  const actualHash = createHash('sha256').update(canonicalJson(form.snapshot)).digest('hex');
  if (actualHash !== String(form.snapshotHash)) return false;
  return countSnapshotQuestions(form.snapshot) > 0;
}

function buildProcessingIssue(attempt: any, result: any, workflowState: string) {
  if (!attempt?.id) return null;
  if (String(attempt?.status || '').toLowerCase() !== 'submitted') return 'attempt_not_submitted';
  if (!attempt?.scoringSnapshot || typeof attempt.scoringSnapshot !== 'object') {
    return attempt?.fallbackScoringSnapshotAvailable ? 'missing_scoring_snapshot_recoverable' : 'missing_scoring_snapshot';
  }
  if (countScoringQuestions(attempt.scoringSnapshot) <= 0) return 'invalid_scoring_snapshot';
  if (!result?.id) return 'grading_not_executed_or_failed';
  if (workflowState === 'manual_scoring_pending') return 'manual_scoring_pending';
  if (workflowState === 'speaking_pending' || workflowState === 'speaking_in_review') return 'speaking_pending';
  if (workflowState === 'confirmation_pending') return 'confirmation_pending';
  return null;
}

async function withAttemptLock<T>(attemptId: number, run: () => Promise<T>) {
  const client = String((strapi as any)?.db?.connection?.client?.config?.client || '').toLowerCase();
  if (!client.includes('pg')) return run();
  const namespace = 730119;
  await (strapi as any).db.connection.raw('SELECT pg_advisory_lock(?, ?)', [Number(attemptId), namespace]);
  try {
    return await run();
  } finally {
    await (strapi as any).db.connection.raw('SELECT pg_advisory_unlock(?, ?)', [Number(attemptId), namespace]);
  }
}

async function buildSessionResultRows(session: any, tenantId: number | string) {
  const candidates = await strapi.db.query(CANDIDATE_UID).findMany({
    where: mergeTenantWhere({ assessmentSession: { id: session.id } }, tenantId),
    populate: ['learner'],
    orderBy: [{ enrolledAt: 'asc' }, { id: 'asc' }],
  });
  const attempts = await strapi.db.query(ASSESSMENT_ATTEMPT_UID).findMany({
    where: mergeTenantWhere({
      sourceType: 'exam',
      sourceRef: { $contains: `exam-session:${tenantId}:${session.id}:candidate:` },
    }, tenantId),
    populate: ['assessmentVersion', 'answers'],
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
  });
  const assignments = await strapi.db.query(ASSIGNMENT_UID).findMany({
    where: mergeTenantWhere({
      assessmentSession: { id: session.id },
      assignmentStatus: 'confirmed',
    }, tenantId),
    populate: ['sessionCandidate', 'sessionExamForm'],
    orderBy: [{ id: 'asc' }],
  });

  const attemptIds = (attempts || []).map((item: any) => Number(item.id)).filter((id: number) => Number.isInteger(id) && id > 0);
  const [results, speakingReviews, confirmations] = attemptIds.length > 0
    ? await (async () => {
        const resultRows = await strapi.db.query(ASSESSMENT_RESULT_UID).findMany({
          where: mergeTenantWhere({ attempt: { id: { $in: attemptIds } }, isCurrent: true }, tenantId),
          populate: ['attempt', 'assessmentVersion'],
          orderBy: [{ scoredAt: 'desc' }, { id: 'desc' }],
        });
        const resultIds = (resultRows || []).map((item: any) => Number(item.id)).filter((id: number) => Number.isInteger(id) && id > 0);
        if (!resultIds.length) return [resultRows, [], []];
        const [reviewRows, confirmationRows] = await Promise.all([
          strapi.db.query(ASSESSMENT_SPEAKING_REVIEW_UID).findMany({
            where: mergeTenantWhere({ assessmentResult: { id: { $in: resultIds } } }, tenantId),
            populate: ['assessmentResult'],
            orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }],
          }),
          strapi.db.query(ASSESSMENT_PLACEMENT_CONFIRMATION_UID).findMany({
            where: mergeTenantWhere({ assessmentResult: { id: { $in: resultIds } }, isCurrent: true }, tenantId),
            populate: ['assessmentResult'],
            orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
          }),
        ]);
        return [resultRows, reviewRows, confirmationRows];
      })()
    : [[], [], []];

  const attemptsByCandidate = new Map<number, any[]>();
  const assignmentByCandidateId = new Map<number, any>();
  for (const attempt of attempts || []) {
    const parsed = parseExamAttemptSourceRef(attempt?.sourceRef);
    if (!parsed || parsed.sessionId !== Number(session.id)) continue;
    if (!attemptsByCandidate.has(parsed.candidateId)) attemptsByCandidate.set(parsed.candidateId, []);
    attemptsByCandidate.get(parsed.candidateId)!.push(attempt);
  }
  for (const [candidateId, candidateAttempts] of attemptsByCandidate.entries()) {
    attemptsByCandidate.set(candidateId, sortAttemptsByOrderEvidenceDesc(candidateAttempts));
  }
  for (const assignment of assignments || []) {
    const candidateId = relationId(assignment?.sessionCandidate);
    if (!candidateId) continue;
    if (!assignmentByCandidateId.has(candidateId)) assignmentByCandidateId.set(candidateId, assignment);
  }

  const resultByAttemptId = new Map<number, any>();
  for (const result of results || []) {
    const attemptId = relationId(result?.attempt);
    if (attemptId > 0 && !resultByAttemptId.has(attemptId)) resultByAttemptId.set(attemptId, result);
  }

  const speakingByResultId = new Map<number, any>();
  for (const review of speakingReviews || []) {
    const resultId = relationId(review?.assessmentResult);
    if (resultId > 0 && !speakingByResultId.has(resultId)) speakingByResultId.set(resultId, review);
  }
  const confirmationByResultId = new Map<number, any>();
  for (const confirmation of confirmations || []) {
    const resultId = relationId(confirmation?.assessmentResult);
    if (resultId > 0 && !confirmationByResultId.has(resultId)) confirmationByResultId.set(resultId, confirmation);
  }

  const rows = (candidates || []).map((candidate: any) => {
    const candidateAttempts = attemptsByCandidate.get(Number(candidate.id)) || [];
    const assignment = assignmentByCandidateId.get(Number(candidate.id)) || null;
    const fallbackScoringSnapshotAvailable = isLockedFormSnapshotRecoverable(assignment?.sessionExamForm || null);
    const latestAttempt = candidateAttempts[0] || null;
    const latestAttemptResult = latestAttempt?.id ? resultByAttemptId.get(Number(latestAttempt.id)) || null : null;
    const resolvedCurrent = resolveCurrentResultAttempt(candidateAttempts, resultByAttemptId);
    const currentResultAttempt = resolvedCurrent?.attempt || null;
    const currentResult = resolvedCurrent?.result || null;
    const latestSpeakingReview = latestAttemptResult?.id ? speakingByResultId.get(Number(latestAttemptResult.id)) || null : null;
    const latestConfirmation = latestAttemptResult?.id ? confirmationByResultId.get(Number(latestAttemptResult.id)) || null : null;
    const speakingReview = currentResult?.id ? speakingByResultId.get(Number(currentResult.id)) || null : null;
    const confirmation = currentResult?.id ? confirmationByResultId.get(Number(currentResult.id)) || null : null;
    const workflowState = resolvedCurrent?.ambiguous
      ? 'result_selection_ambiguous'
      : deriveResultWorkflowState(latestAttempt, latestAttemptResult, latestSpeakingReview, latestConfirmation);
    const publishedAttemptId = resolvePublishedAttemptIdForCandidate(session?.settings || {}, Number(candidate.id));
    const learnerVisibleResult = examResultPublicationStatusFromSession(session) === 'published'
      ? Boolean(currentResultAttempt?.id) && Number(currentResultAttempt.id) === Number(publishedAttemptId || 0)
      : false;
    const learner = candidate.learner || null;
    return {
      candidateId: Number(candidate.id),
      candidateDocumentId: candidate.documentId || null,
      studentCode: candidate.studentCode || learner?.code || '',
      fullName: candidate.fullName || learner?.fullName || '',
      enrollmentStatus: candidate.enrollmentStatus || 'enrolled',
      attemptCount: candidateAttempts.length,
      latestAttempt: latestAttempt ? {
        id: latestAttempt.id,
        documentId: latestAttempt.documentId || null,
        status: latestAttempt.status || null,
        startedAt: latestAttempt.startedAt || null,
        submittedAt: latestAttempt.submittedAt || null,
        examAttemptSequence: latestAttempt.examAttemptSequence || null,
        answerCount: Array.isArray(latestAttempt.answers) ? latestAttempt.answers.length : 0,
        snapshotQuestionCount: countSnapshotQuestions(latestAttempt.definitionSnapshot),
        scoringQuestionCount: countScoringQuestions(latestAttempt.scoringSnapshot),
        fallbackScoringSnapshotAvailable,
      } : null,
      currentResultAttempt: currentResultAttempt ? {
        id: currentResultAttempt.id,
        documentId: currentResultAttempt.documentId || null,
        status: currentResultAttempt.status || null,
        startedAt: currentResultAttempt.startedAt || null,
        submittedAt: currentResultAttempt.submittedAt || null,
        examAttemptSequence: currentResultAttempt.examAttemptSequence || null,
      } : null,
      result: currentResult ? {
        id: currentResult.id,
        documentId: currentResult.documentId || null,
        status: currentResult.status || 'pending',
        scoredAt: currentResult.scoredAt || null,
        rawScore: currentResult.rawScore ?? null,
        maxScore: currentResult.maxScore ?? null,
        percentage: currentResult.percentage ?? null,
        provisionalLevel: currentResult.provisionalLevel || null,
        confirmedLevel: confirmation?.confirmedLevel || null,
        pendingManualCount: Number(currentResult.pendingManualCount || 0),
      } : null,
      publication: {
        status: examResultPublicationStatusFromSession(session),
        learnerVisibleResult,
        publishedAttemptId: publishedAttemptId || null,
      },
      workflowState,
    };
  });

  return rows;
}

export async function inspectSessionMonitoring(ctx: any) {
  const { tenantId } = await authorize(ctx);
  const session = await loadSession(sessionRefFromContext(ctx), tenantId);
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });

  const candidates = await strapi.db.query(CANDIDATE_UID).findMany({
    where: mergeTenantWhere({ assessmentSession: { id: session.id } }, tenantId),
    populate: ['learner', 'assessmentSession'],
    orderBy: [{ enrolledAt: 'asc' }, { id: 'asc' }],
  });
  const attempts = await strapi.db.query(ASSESSMENT_ATTEMPT_UID).findMany({
    where: mergeTenantWhere({
      sourceType: 'exam',
      sourceRef: { $contains: `exam-session:${tenantId}:${session.id}:candidate:` },
    }, tenantId),
    populate: ['assessmentVersion', 'learner', 'answers'],
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
  });
  const retryGrants = await strapi.db.query(RETRY_GRANT_UID).findMany({
    where: mergeTenantWhere({
      assessmentSession: { id: session.id },
    }, tenantId),
    populate: ['grantedBy', 'usedAttempt', 'sessionCandidate'],
    orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
  });
  const attemptIds = (attempts || []).map((item: any) => Number(item?.id || 0)).filter((value: number) => Number.isInteger(value) && value > 0);
  const resultRows = attemptIds.length
    ? await strapi.db.query(ASSESSMENT_RESULT_UID).findMany({
        where: mergeTenantWhere({ attempt: { id: { $in: attemptIds } }, isCurrent: true }, tenantId),
        populate: ['attempt'],
        orderBy: [{ scoredAt: 'desc' }, { id: 'desc' }],
      })
    : [];
  const resultByAttemptId = new Map<number, any>();
  for (const row of resultRows || []) {
    const attemptId = relationId(row?.attempt);
    if (attemptId > 0 && !resultByAttemptId.has(attemptId)) resultByAttemptId.set(attemptId, row);
  }
  const now = Date.now();
  const attemptsByCandidate = new Map<number, any[]>();
  const grantsByCandidate = new Map<number, any[]>();
  for (const attempt of attempts || []) {
    const match = /^exam-session:\d+:(\d+):candidate:(\d+)/.exec(String(attempt.sourceRef || '').trim());
    if (!match) continue;
    const candidateId = Number(match[2]);
    if (!attemptsByCandidate.has(candidateId)) attemptsByCandidate.set(candidateId, []);
    attemptsByCandidate.get(candidateId)!.push(attempt);
  }
  for (const grant of retryGrants || []) {
    const candidateId = relationId(grant.sessionCandidate);
    if (!candidateId) continue;
    if (!grantsByCandidate.has(candidateId)) grantsByCandidate.set(candidateId, []);
    grantsByCandidate.get(candidateId)!.push(grant);
  }

  const rows = (candidates || []).map((candidate: any) => {
    const candidateAttempts = attemptsByCandidate.get(Number(candidate.id)) || [];
    const candidateGrants = grantsByCandidate.get(Number(candidate.id)) || [];
    const pendingGrant = candidateGrants.find((item: any) => String(item.status || '').toLowerCase() === 'pending') || null;
    const latestGrant = candidateGrants[0] || null;
    const latest = candidateAttempts[0] || null;
    let displayStatus = 'not_started';
    if (latest) {
      if (latest.status === 'submitted') displayStatus = 'submitted';
      else if (latest.status === 'cancelled') displayStatus = 'cancelled';
      else if (latest.status === 'expired') displayStatus = 'expired';
      else if (latest.expiresAt && new Date(latest.expiresAt).getTime() < now) displayStatus = 'expired';
      else if (['created', 'in_progress'].includes(String(latest.status))) displayStatus = 'in_progress';
    }
    if (pendingGrant?.id && !isActiveInProgressAttempt(latest, now)) displayStatus = 'retry_granted';
    const canGrantRetry = Boolean(latest?.id) && !pendingGrant?.id && !isActiveInProgressAttempt(latest, now)
      && !['cancelled'].includes(String(latest?.status || '').toLowerCase());
    const answerCount = latest?.answers?.length
      ? latest.answers.length
      : 0;
    const snapshotSections = Array.isArray(latest?.definitionSnapshot?.sections)
      ? latest.definitionSnapshot.sections
      : [];
    const totalQuestions = snapshotSections.reduce((sum: number, section: any) =>
      sum + (Array.isArray(section?.questions) ? section.questions.length : 0),
    0);
    const learner = candidate.learner || null;
    return {
      candidateId: candidate.id,
      candidateDocumentId: candidate.documentId || null,
      studentCode: candidate.studentCode || learner?.code || '',
      fullName: candidate.fullName || learner?.fullName || '',
      enrollmentStatus: candidate.enrollmentStatus || 'enrolled',
      attemptCount: candidateAttempts.length,
      startedAt: latest?.startedAt || null,
      deadlineAt: latest?.expiresAt || null,
      answerCount,
      totalQuestions,
      displayStatus,
      needsAction: canGrantRetry,
      retryGrant: latestGrant ? {
        id: latestGrant.id,
        documentId: latestGrant.documentId || null,
        status: latestGrant.status || 'pending',
        reason: latestGrant.reason || null,
        reasonCode: latestGrant.reasonCode || 'other',
        note: latestGrant.note || null,
        grantedAt: latestGrant.grantedAt || null,
        grantedByUserId: relationId(latestGrant.grantedBy) || null,
        usedAt: latestGrant.usedAt || null,
        usedAttemptId: relationId(latestGrant.usedAttempt) || null,
      } : null,
      latestAttempt: latest ? {
        id: latest.id,
        documentId: latest.documentId || null,
        status: latest.status || null,
        examMode: latest.examMode || null,
      } : null,
      latestResult: latest?.id ? (() => {
        const latestResult = resultByAttemptId.get(Number(latest.id)) || null;
        if (!latestResult?.id) return null;
        return {
          id: latestResult.id,
          documentId: latestResult.documentId || null,
          status: latestResult.status || null,
          rawScore: latestResult.rawScore ?? null,
          maxScore: latestResult.maxScore ?? null,
          scoredAt: latestResult.scoredAt || null,
        };
      })() : null,
      publicationStatus: examResultPublicationStatusFromSession(session),
    };
  });

  const counts = {
    totalCandidates: rows.length,
    notStarted: rows.filter((row: any) => row.displayStatus === 'not_started').length,
    inProgress: rows.filter((row: any) => row.displayStatus === 'in_progress').length,
    submitted: rows.filter((row: any) => row.displayStatus === 'submitted').length,
    expired: rows.filter((row: any) => row.displayStatus === 'expired').length,
    retryGranted: rows.filter((row: any) => row.displayStatus === 'retry_granted').length,
    needsAction: rows.filter((row: any) => row.needsAction).length,
  };
  return { sessionId: session.id, sessionDocumentId: session.documentId || null, sessionCode: session.code || '', serverTime: new Date(now).toISOString(), counts, rows };
}

export async function grantExamRetry(ctx: any) {
  const { tenantId, user } = await authorize(ctx);
  const session = await loadSession(sessionRefFromContext(ctx), tenantId);
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });
  if (String(session.status || '').toLowerCase() !== 'ready') throw Object.assign(new Error('Chỉ có thể cấp thi lại cho phiên đã chốt'), { status: 409 });
  if (String(session.settings?.examMode || '').toLowerCase() !== 'official') throw Object.assign(new Error('Chỉ cấp thi lại cho phiên thi chính thức'), { status: 409 });
  if (examAccessStatusFromSession(session) !== 'open') throw Object.assign(new Error('Phiên thi chưa mở tiếp nhận hoặc đã đóng'), { status: 409 });
  const now = Date.now();
  if (session.startAt && now < new Date(session.startAt).getTime()) throw Object.assign(new Error('Chưa đến thời gian mở phiên thi'), { status: 409 });
  if (session.endAt && now > new Date(session.endAt).getTime()) throw Object.assign(new Error('Phiên thi đã kết thúc'), { status: 409 });

  const payload = requestData(ctx);
  const candidateRef = payload?.candidateId ?? payload?.candidateDocumentId ?? ctx.params?.candidateId;
  const reasonCode = String(payload?.reasonCode || 'other').trim().toLowerCase();
  const note = String(payload?.note || '').trim();
  const reasonText = String(payload?.reason || note || '').trim();
  if (!reasonText && !reasonCode) throw Object.assign(new Error('Lý do cấp lượt thi lại là bắt buộc'), { status: 400 });
  const allowedReasonCodes = ['technical_issue', 'makeup', 'improvement', 'admin_decision', 'other'];
  if (!allowedReasonCodes.includes(reasonCode)) throw Object.assign(new Error('Mã lý do cấp lượt thi lại không hợp lệ'), { status: 400 });
  const finalReason = reasonText || reasonCode;
  const candidate = await strapi.db.query(CANDIDATE_UID).findOne({
    where: mergeTenantWhere({ $and: [whereByParam(candidateRef), { assessmentSession: { id: session.id } }] }, tenantId),
    populate: ['learner', 'assessmentSession'],
  });
  if (!candidate?.id) throw Object.assign(new Error('Thí sinh không thuộc phiên thi này'), { status: 404 });
  if (String(candidate.enrollmentStatus || '').toLowerCase() !== 'enrolled') throw Object.assign(new Error('Thí sinh chưa ở trạng thái ghi danh hợp lệ'), { status: 409 });

  let result: any;
  await strapi.db.transaction(async ({ trx }: any) => {
    if (strapi.db.connection?.client?.config?.client?.includes?.('pg')) {
      await trx.raw('select pg_advisory_xact_lock(hashtext(?), hashtext(?))', [
        String(tenantId),
        `exam-retry:${session.id}:${candidate.id}`,
      ]);
    }
    const pending = await strapi.db.query(RETRY_GRANT_UID).findOne({
      where: mergeTenantWhere({
        assessmentSession: { id: session.id },
        sessionCandidate: { id: candidate.id },
        status: 'pending',
      }, tenantId),
      transacting: trx,
    } as any);
    if (pending?.id) throw Object.assign(new Error('Thí sinh đã có lượt thi lại đang chờ sử dụng'), { status: 409 });

    const previousAttempts = await strapi.db.query(ASSESSMENT_ATTEMPT_UID).findMany({
      where: mergeTenantWhere({
        sourceType: 'exam',
        sourceRef: { $contains: `exam-session:${tenantId}:${session.id}:candidate:${candidate.id}` },
      }, tenantId),
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      limit: 1,
      transacting: trx,
    } as any);
    const previousAttempt = previousAttempts?.[0];
    if (!previousAttempt?.id) throw Object.assign(new Error('Không có Attempt để cấp thi lại'), { status: 409 });
    if (isActiveInProgressAttempt(previousAttempt)) {
      throw Object.assign(new Error('Attempt gần nhất vẫn đang làm bài hợp lệ, chưa thể cấp lượt mới'), { status: 409 });
    }
    if (String(previousAttempt.status || '').toLowerCase() === 'cancelled') {
      throw Object.assign(new Error('Attempt gần nhất đang bị hủy, cần xử lý nghiệp vụ trước khi cấp lượt mới'), { status: 409 });
    }

    const assignment = await strapi.db.query(ASSIGNMENT_UID).findOne({
      where: mergeTenantWhere({
        assessmentSession: { id: session.id },
        sessionCandidate: { id: candidate.id },
      }, tenantId),
      populate: ['sessionExamForm'],
      transacting: trx,
    } as any);
    if (!assignment?.id) throw Object.assign(new Error('Chưa có assignment đề thi cho thí sinh'), { status: 409 });
    if (String(assignment?.assignmentStatus || '').toLowerCase() !== 'confirmed') {
      throw Object.assign(new Error('Assignment đề thi chưa được xác nhận'), { status: 409 });
    }
    const form = assignment?.sessionExamForm;
    if (!form?.id || String(form?.status || '').toLowerCase() !== 'locked' || !form?.snapshot || !form?.snapshotHash) {
      throw Object.assign(new Error('Session Exam Form chưa khóa hoặc snapshot không hợp lệ'), { status: 409 });
    }
    const actualHash = createHash('sha256').update(canonicalJson(form.snapshot)).digest('hex');
    if (actualHash !== String(form.snapshotHash)) {
      throw Object.assign(new Error('Session Exam Form snapshot không toàn vẹn'), { status: 409 });
    }

    const previousResult = await strapi.db.query(ASSESSMENT_RESULT_UID).findOne({
      where: mergeTenantWhere({ attempt: { id: previousAttempt.id }, isCurrent: true }, tenantId),
      select: ['id', 'rawScore', 'maxScore'],
      orderBy: [{ scoredAt: 'desc' }, { id: 'desc' }],
      transacting: trx,
    } as any);

    const grantKey = randomUUID();
    const grant = await strapi.db.query(RETRY_GRANT_UID).create({
      data: {
        tenant: tenantId,
        assessmentSession: session.id,
        sessionCandidate: candidate.id,
        learner: relationId(candidate.learner),
        previousAttempt: previousAttempt.id,
        reason: finalReason,
        reasonCode,
        note: note || null,
        previousAttemptStatus: String(previousAttempt.status || ''),
        previousScore: previousResult?.rawScore ?? null,
        previousMaxScore: previousResult?.maxScore ?? null,
        previousPublishedResultVisible: examResultPublicationStatusFromSession(session) === 'published',
        status: 'pending',
        grantKey,
        grantedBy: user.id,
        grantedAt: new Date().toISOString(),
      },
      transacting: trx,
    } as any);
    result = {
      id: grant.id,
      documentId: grant.documentId || null,
      status: grant.status,
      grantedAt: grant.grantedAt,
      grantKey,
      previousAttemptId: previousAttempt.id,
      candidateId: candidate.id,
      reasonCode: grant.reasonCode || reasonCode,
    };
  });
  strapi.log.info(`[exam-retry] tenant=${tenantId} session=${session.id} candidate=${candidate.id} actor=${user.id}`);
  return result;
}

export async function inspectOpenExam(ctx: any, campaignRef?: unknown) {
  const { tenantId } = await authorize(ctx);
  const campaign = await loadCampaign(campaignRef, tenantId);
  let refs = resolveRequestedRefs(ctx, [], Boolean(campaign));
  if (!refs.length && campaign) {
    const sessions = await strapi.db.query(SESSION_UID).findMany({
      where: mergeTenantWhere({ campaign: campaign.id }, tenantId),
      select: ['id', 'documentId'],
    });
    refs = (sessions || []).map((row: any) => row.documentId || row.id);
  }
  if (!refs.length) throw new Error('At least one assessment session is required');

  const sessions: any[] = [];
  for (const ref of refs) {
    const session = await loadSession(ref, tenantId);
    if (!session?.id) {
      sessions.push({ sessionDocumentId: String(ref), canOpen: false, errors: ['Phiên thi không tồn tại trong tenant'], warnings: [], serverTime: new Date().toISOString() });
      continue;
    }
    if (campaign && relationId(session.campaign) !== Number(campaign.id)) {
      sessions.push({ sessionId: session.id, sessionDocumentId: session.documentId || null, sessionCode: session.code || '', canOpen: false, errors: ['Phiên không thuộc đợt thi hiện tại'], warnings: [], serverTime: new Date().toISOString() });
      continue;
    }

    const data = await loadSessionData(session, tenantId);
    const errors: string[] = [];
    const warnings: string[] = [];
    const mode = examModeFromSession(session);
    const accessStatus = examAccessStatusFromSession(session);
    if (mode !== 'official') errors.push('Phiên không ở chế độ thi chính thức');
    if (String(session.status || '').toLowerCase() !== 'ready') errors.push('Phiên chưa ở trạng thái ready');
    if (accessStatus === 'closed') errors.push('Phiên đã đóng');
    if (!session.startAt || !session.endAt) errors.push('Phiên thiếu thời gian bắt đầu/kết thúc');
    if (!Number.isInteger(Number(session.durationMinutes)) || Number(session.durationMinutes) <= 0) errors.push('Thời lượng làm bài không hợp lệ');
    if (session.startAt && session.endAt && new Date(session.endAt).getTime() <= new Date(session.startAt).getTime()) errors.push('Thời gian kết thúc phiên không hợp lệ');

    if (!data.forms.length) errors.push('Phiên chưa có đề');
    const validForms = data.forms.filter((form: any) => {
      if (String(form.status || '').toLowerCase() !== 'locked') {
        errors.push(`Đề #${form.id} chưa được khóa`);
        return false;
      }
      if (!form.snapshot || !form.snapshotHash) {
        errors.push(`Đề #${form.id} thiếu snapshot`);
        return false;
      }
      const actualHash = createHash('sha256').update(canonicalJson(form.snapshot)).digest('hex');
      if (actualHash !== String(form.snapshotHash)) {
        errors.push(`Đề #${form.id} có snapshot không khớp hash`);
        return false;
      }
      return true;
    });

    const eligibleCandidates = data.candidates.filter((candidate: any) =>
      String(candidate.enrollmentStatus || '').toLowerCase() === 'enrolled'
      && candidate.learner?.id
      && String(candidate.learner?.learnerStatus || 'active').toLowerCase() === 'active'
    );
    if (!eligibleCandidates.length) errors.push('Phiên không có thí sinh hợp lệ');
    const candidateIds = eligibleCandidates.map((candidate: any) => Number(candidate.id));
    const uniqueCandidateIds = new Set(candidateIds);
    if (candidateIds.length !== uniqueCandidateIds.size) errors.push('Phát hiện thí sinh trùng trong phiên');

    const assignmentRows = data.assignments || [];
    const assignedCandidateIds = assignmentRows
      .map((assignment: any) => relationId(assignment.sessionCandidate))
      .filter((id: number) => candidateIds.includes(id));
    if (new Set(assignedCandidateIds).size !== assignedCandidateIds.length) errors.push('Phát hiện assignment trùng');
    for (const candidateId of candidateIds) {
      if (!assignedCandidateIds.includes(candidateId)) {
        errors.push('Còn thí sinh đủ điều kiện chưa được phân phối');
        break;
      }
    }
    const validFormIds = new Set(validForms.map((form: any) => Number(form.id)));
    for (const assignment of assignmentRows) {
      if (String(assignment.assignmentStatus || '').toLowerCase() !== 'confirmed') {
        errors.push('Còn assignment chưa được xác nhận');
        break;
      }
      if (!candidateIds.includes(relationId(assignment.sessionCandidate))) {
        errors.push('Phát hiện assignment thuộc candidate không hợp lệ');
        break;
      }
      if (!validFormIds.has(relationId(assignment.sessionExamForm))) {
        errors.push('Phát hiện assignment trỏ đến đề không hợp lệ');
        break;
      }
    }

    sessions.push({
      sessionId: session.id,
      sessionDocumentId: session.documentId || null,
      sessionCode: session.code || '',
      sessionName: session.name || '',
      examMode: mode,
      examAccessStatus: accessStatus,
      openedAt: session.settings?.openedAt || null,
      eligibleCandidates: eligibleCandidates.length,
      confirmedAssignments: assignmentRows.filter((assignment: any) => String(assignment.assignmentStatus || '').toLowerCase() === 'confirmed').length,
      lockedExamForms: validForms.length,
      totalExamForms: data.forms.length,
      serverTime: new Date().toISOString(),
      canOpen: errors.length === 0,
      errors,
      warnings,
    });
  }

  return {
    sessions,
    totals: {
      sessions: sessions.length,
      canOpen: sessions.filter((row) => row.canOpen).length,
      blocked: sessions.filter((row) => !row.canOpen).length,
    },
  };
}

export async function openExam(ctx: any, campaignRef?: unknown) {
  const { tenantId, user } = await authorize(ctx);
  const campaign = await loadCampaign(campaignRef, tenantId);
  const refs = resolveRequestedRefs(ctx, [], Boolean(campaign));
  if (!refs.length) throw new Error('At least one assessment session is required');
  const operationId = randomUUID();
  const results: any[] = [];

  for (const ref of refs) {
    const result: any = { sessionDocumentId: null, sessionCode: '', status: 'failed', errors: [] };
    try {
      await strapi.db.transaction(async ({ trx }: any) => {
        const session = await loadSession(ref, tenantId, trx);
        if (!session?.id) throw new Error('Assessment session not found');
        if (campaign && relationId(session.campaign) !== Number(campaign.id)) throw new Error('Phiên không thuộc đợt thi hiện tại');
        await lockSession(Number(session.id), trx);
        const data = await loadSessionData(session, tenantId, trx);
        const now = new Date();
        const checkCtx = {
          request: { body: { data: { sessionIds: [session.documentId || session.id] } } },
          params: {},
          state: ctx.state,
        };
        const checked = await inspectOpenExam(checkCtx, campaign?.documentId || campaign?.id);
        const row = (checked.sessions || []).find((item: any) => Number(item.sessionId) === Number(session.id));
        if (!row?.canOpen) throw new Error((row?.errors || ['Phiên không đủ điều kiện mở thi']).join('; '));
        if (examAccessStatusFromSession(session) === 'open') {
          const persisted = await strapi.db.query(SESSION_UID).findOne({
            where: { id: session.id },
            select: ['id', 'documentId', 'code', 'status', 'settings'],
            transacting: trx,
          } as any);
          if (examAccessStatusFromSession(persisted) !== 'open') {
            throw new Error('Phiên không duy trì trạng thái mở thi');
          }
          result.status = 'success';
          result.idempotent = true;
          result.openedAt = persisted.settings?.openedAt || session.settings?.openedAt || null;
        } else {
          await strapi.db.query(SESSION_UID).update({
            where: { id: session.id },
            data: {
              settings: mergeSessionSettings(session, {
                examAccessStatus: 'open',
                openedAt: now.toISOString(),
                openedByUserId: user.id,
              }),
            },
            transacting: trx,
          } as any);
          const persisted = await strapi.db.query(SESSION_UID).findOne({
            where: { id: session.id },
            select: ['id', 'documentId', 'code', 'status', 'settings'],
            transacting: trx,
          } as any);
          if (examAccessStatusFromSession(persisted) !== 'open') {
            throw new Error('Trạng thái mở thi không được lưu sau transaction');
          }
          result.status = 'success';
          result.openedAt = now.toISOString();
          result.examAccessStatus = 'open';
          result.statusAfter = persisted.status || session.status || null;
        }
        result.sessionId = session.id;
        result.sessionDocumentId = session.documentId || null;
        result.sessionCode = session.code || '';
        if (!result.openedAt) {
          result.openedAt = session.settings?.openedAt || null;
        }
        result.examAccessStatus = 'open';
        result.statusAfter = session.status || null;
      });
      if (result.status === 'success') {
        const persistedAfterCommit = await strapi.db.query(SESSION_UID).findOne({
          where: mergeTenantWhere({ id: result.sessionId }, tenantId),
          select: ['id', 'documentId', 'code', 'status', 'settings'],
        } as any);
        if (examAccessStatusFromSession(persistedAfterCommit) !== 'open') {
          throw new Error('Không xác nhận được trạng thái open sau khi giao dịch mở thi hoàn tất');
        }
        result.statusAfter = persistedAfterCommit?.status || null;
        result.examAccessStatus = 'open';
        result.openedAt = persistedAfterCommit?.settings?.openedAt || result.openedAt || null;
      }
    } catch (error: any) {
      result.status = 'failed';
      result.errors = [error?.message || 'Không thể mở thi'];
    }
    results.push(result);
  }
  strapi.log.info(`[exam-open] operation=${operationId} actor=${user.id} tenant=${tenantId} sessions=${results.length}`);
  const response = {
    operationId,
    sessions: results,
    totals: {
      sessions: results.length,
      successful: results.filter((row) => row.status === 'success').length,
      failed: results.filter((row) => row.status === 'failed').length,
    },
  };
  if (!campaignRef && results.length === 1 && results[0].status === 'failed') {
    throw new Error((results[0].errors || ['Không thể mở thi'])[0]);
  }
  return response;
}

export async function closeExam(ctx: any, campaignRef?: unknown) {
  const { tenantId, user } = await authorize(ctx);
  const campaign = await loadCampaign(campaignRef, tenantId);
  const refs = resolveRequestedRefs(ctx, [], Boolean(campaign));
  if (!refs.length) throw new Error('At least one assessment session is required');
  const results: any[] = [];

  for (const ref of refs) {
    const result: any = { sessionDocumentId: null, sessionCode: '', status: 'failed', errors: [] };
    try {
      await strapi.db.transaction(async ({ trx }: any) => {
        const session = await loadSession(ref, tenantId, trx);
        if (!session?.id) throw new Error('Assessment session not found');
        if (campaign && relationId(session.campaign) !== Number(campaign.id)) throw new Error('Phiên không thuộc đợt thi hiện tại');
        await lockSession(Number(session.id), trx);
        const now = new Date();
        if (examAccessStatusFromSession(session) === 'closed') {
          result.status = 'success';
          result.idempotent = true;
        } else {
          await strapi.db.query(SESSION_UID).update({
            where: { id: session.id },
            data: {
              settings: mergeSessionSettings(session, {
                examAccessStatus: 'closed',
                closedAt: now.toISOString(),
                closedByUserId: user.id,
              }),
            },
            transacting: trx,
          } as any);
          result.status = 'success';
        }
        result.sessionId = session.id;
        result.sessionDocumentId = session.documentId || null;
        result.sessionCode = session.code || '';
        result.closedAt = now.toISOString();
      });
    } catch (error: any) {
      result.status = 'failed';
      result.errors = [error?.message || 'Không thể đóng thi'];
    }
    results.push(result);
  }
  return { sessions: results, totals: { sessions: results.length, successful: results.filter((row) => row.status === 'success').length, failed: results.filter((row) => row.status === 'failed').length } };
}

export async function inspectSessionResults(ctx: any) {
  const { tenantId } = await authorize(ctx);
  const session = await loadSession(sessionRefFromContext(ctx), tenantId);
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });
  const rows = await buildSessionResultRows(session, tenantId);
  const publicationStatus = examResultPublicationStatusFromSession(session);
  const totals = {
    totalCandidates: rows.length,
    notStarted: rows.filter((row: any) => row.workflowState === 'not_started').length,
    inProgress: rows.filter((row: any) => row.workflowState === 'in_progress').length,
    submitted: rows.filter((row: any) => row.workflowState === 'submitted').length,
    scoring: rows.filter((row: any) => row.workflowState === 'scoring').length,
    ambiguous: rows.filter((row: any) => row.workflowState === 'result_selection_ambiguous').length,
    manualPending: rows.filter((row: any) => row.workflowState === 'manual_scoring_pending').length,
    speakingPending: rows.filter((row: any) => ['speaking_pending', 'speaking_in_review'].includes(row.workflowState)).length,
    confirmationPending: rows.filter((row: any) => row.workflowState === 'confirmation_pending').length,
    provisionalReady: rows.filter((row: any) => row.workflowState === 'provisional_ready').length,
    confirmed: rows.filter((row: any) => row.workflowState === 'confirmed').length,
  };
  return {
    sessionId: Number(session.id),
    sessionDocumentId: session.documentId || null,
    sessionCode: session.code || '',
    publicationStatus,
    publishedAt: session?.settings?.examResultPublishedAt || null,
    publishedByUserId: Number(session?.settings?.examResultPublishedByUserId || 0) || null,
    totals,
    rows,
  };
}

export async function inspectSessionResultProcessing(ctx: any) {
  const { tenantId } = await authorize(ctx);
  const session = await loadSession(sessionRefFromContext(ctx), tenantId);
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });
  const rows = await buildSessionResultRows(session, tenantId);
  const issues = rows
    .map((row: any) => {
      const attempt = row?.latestAttempt || null;
      const result = row?.result || null;
      const workflowState = String(row?.workflowState || '');
      const issue = buildProcessingIssue(attempt, result, workflowState);
      if (!attempt?.id || !issue) return null;
      return {
        candidateId: row.candidateId,
        candidateDocumentId: row.candidateDocumentId || null,
        studentCode: row.studentCode || '',
        fullName: row.fullName || '',
        attemptId: attempt.id,
        attemptDocumentId: attempt.documentId || null,
        attemptStatus: attempt.status || null,
        examAttemptSequence: attempt.examAttemptSequence || null,
        submittedAt: attempt.submittedAt || null,
        workflowState,
        issueCode: issue,
        issueMessage:
          issue === 'missing_scoring_snapshot_recoverable' ? 'Attempt thiếu scoringSnapshot nhưng có snapshot bất biến từ đề đã chốt để chấm bù'
            : issue === 'missing_scoring_snapshot' ? 'Attempt thiếu scoringSnapshot'
            : issue === 'invalid_scoring_snapshot' ? 'Scoring snapshot không hợp lệ'
              : issue === 'grading_not_executed_or_failed' ? 'Đã nộp nhưng chưa có bản ghi kết quả chấm'
                : issue === 'manual_scoring_pending' ? 'Đang chờ chấm tay'
                  : issue === 'speaking_pending' ? 'Đang chờ Speaking hoặc đánh giá Speaking'
                    : issue === 'confirmation_pending' ? 'Đang chờ xác nhận kết quả'
                      : 'Attempt chưa đủ điều kiện xử lý',
        answerCount: Number(attempt?.answerCount || 0),
        snapshotQuestionCount: Number(attempt?.snapshotQuestionCount || 0),
        scoringQuestionCount: Number(attempt?.scoringQuestionCount || 0),
        canRegrade: ['missing_scoring_snapshot_recoverable', 'grading_not_executed_or_failed'].includes(issue),
      };
    })
    .filter(Boolean);
  return {
    sessionId: Number(session.id),
    sessionDocumentId: session.documentId || null,
    sessionCode: session.code || '',
    totals: {
      issues: issues.length,
      regradeEligible: issues.filter((item: any) => item.canRegrade).length,
    },
    issues,
  };
}

export async function regradeSessionPendingResults(ctx: any) {
  const { tenantId, user } = await authorize(ctx);
  const session = await loadSession(sessionRefFromContext(ctx), tenantId);
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });
  const payload = requestData(ctx);
  const requestedAttemptIds = Array.isArray(payload?.attemptIds) ? payload.attemptIds : [];
  if (!requestedAttemptIds.length) throw Object.assign(new Error('Vui lòng chọn ít nhất một attempt để chấm bù'), { status: 400 });
  const report = await inspectSessionResultProcessing(ctx);
  const eligibleById = new Map<number, any>();
  for (const issue of report.issues || []) {
    if (issue.canRegrade) eligibleById.set(Number(issue.attemptId), issue);
  }
  const results: any[] = [];
  for (const item of requestedAttemptIds) {
    const attemptId = Number(item);
    const eligible = eligibleById.get(attemptId);
    if (!eligible) {
      results.push({ attemptId, status: 'skipped', message: 'Attempt không đủ điều kiện chấm bù' });
      continue;
    }
    try {
      await withAttemptLock(attemptId, async () => {
        await scoreAssessmentAttempt(attemptId, tenantId, { scoringVersion: 1 });
      });
      results.push({
        attemptId,
        attemptDocumentId: eligible.attemptDocumentId || null,
        studentCode: eligible.studentCode || '',
        fullName: eligible.fullName || '',
        status: 'success',
      });
    } catch (error: any) {
      results.push({
        attemptId,
        attemptDocumentId: eligible.attemptDocumentId || null,
        studentCode: eligible.studentCode || '',
        fullName: eligible.fullName || '',
        status: 'failed',
        message: error?.message || 'Không thể chấm bù attempt',
      });
    }
  }
  strapi.log.info(`[exam-results-regrade] tenant=${tenantId} session=${session.id} actor=${user.id} total=${results.length} success=${results.filter((item) => item.status === 'success').length} failed=${results.filter((item) => item.status === 'failed').length}`);
  return {
    sessionId: Number(session.id),
    sessionDocumentId: session.documentId || null,
    sessionCode: session.code || '',
    results,
    totals: {
      total: results.length,
      success: results.filter((item) => item.status === 'success').length,
      failed: results.filter((item) => item.status === 'failed').length,
      skipped: results.filter((item) => item.status === 'skipped').length,
    },
  };
}

export async function inspectSessionAttemptReview(ctx: any) {
  const { tenantId } = await authorize(ctx);
  const session = await loadSession(sessionRefFromContext(ctx), tenantId);
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });
  const attemptRef = attemptRefFromContext(ctx);
  if (!attemptRef) throw Object.assign(new Error('Thiếu tham số attempt'), { status: 400 });

  const targetAttempt = await strapi.db.query(ASSESSMENT_ATTEMPT_UID).findOne({
    where: mergeTenantWhere({
      $and: [
        whereByParam(attemptRef),
        {
          sourceType: 'exam',
          sourceRef: { $contains: `exam-session:${tenantId}:${session.id}:candidate:` },
        },
      ],
    }, tenantId),
    populate: ['answers'],
  });
  if (!targetAttempt?.id) throw Object.assign(new Error('Attempt không thuộc phiên thi hiện tại hoặc không tồn tại'), { status: 404 });

  const parsedRef = parseExamAttemptSourceRef(targetAttempt.sourceRef);
  if (!parsedRef || parsedRef.sessionId !== Number(session.id)) {
    throw Object.assign(new Error('Attempt không thuộc phiên thi hiện tại'), { status: 404 });
  }

  const candidate = await strapi.db.query(CANDIDATE_UID).findOne({
    where: mergeTenantWhere({ id: parsedRef.candidateId, assessmentSession: { id: session.id } }, tenantId),
    populate: ['learner'],
  });
  if (!candidate?.id) throw Object.assign(new Error('Không tìm thấy thí sinh của attempt trong phiên thi'), { status: 404 });

  const candidateAttemptRef = `exam-session:${tenantId}:${session.id}:candidate:${candidate.id}`;
  const candidateAttempts = await strapi.db.query(ASSESSMENT_ATTEMPT_UID).findMany({
    where: mergeTenantWhere({
      sourceType: 'exam',
      sourceRef: { $contains: candidateAttemptRef },
    }, tenantId),
    populate: ['answers'],
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
  });

  const attemptIds = (candidateAttempts || []).map((attempt: any) => Number(attempt.id)).filter((id: number) => Number.isInteger(id) && id > 0);
  const resultRows = attemptIds.length
    ? await strapi.db.query(ASSESSMENT_RESULT_UID).findMany({
        where: mergeTenantWhere({ attempt: { id: { $in: attemptIds } }, isCurrent: true }, tenantId),
        populate: ['attempt'],
        orderBy: [{ scoredAt: 'desc' }, { id: 'desc' }],
      })
    : [];
  const resultByAttemptId = new Map<number, any>();
  for (const result of resultRows || []) {
    const attemptId = relationId(result?.attempt);
    if (attemptId > 0 && !resultByAttemptId.has(attemptId)) resultByAttemptId.set(attemptId, result);
  }

  const selectedAttemptId = Number(targetAttempt.id);
  const selectedResult = resultByAttemptId.get(selectedAttemptId) || null;
  const detail = selectedResult?.id ? await getAssessmentResultDetail(selectedResult.id, tenantId) : null;

  return {
    session: {
      id: Number(session.id),
      documentId: session.documentId || null,
      code: session.code || '',
      name: session.name || '',
    },
    candidate: {
      id: Number(candidate.id),
      documentId: candidate.documentId || null,
      studentCode: candidate.studentCode || candidate?.learner?.code || '',
      fullName: candidate.fullName || candidate?.learner?.fullName || '',
      attemptCount: Number(candidateAttempts.length || 0),
    },
    selectedAttempt: {
      id: selectedAttemptId,
      documentId: targetAttempt.documentId || null,
      status: targetAttempt.status || null,
      startedAt: targetAttempt.startedAt || null,
      submittedAt: targetAttempt.submittedAt || null,
      examAttemptSequence: targetAttempt.examAttemptSequence || null,
      answerCount: Array.isArray(targetAttempt.answers) ? targetAttempt.answers.length : 0,
      snapshotQuestionCount: countSnapshotQuestions(targetAttempt.definitionSnapshot),
      scoringQuestionCount: countScoringQuestions(targetAttempt.scoringSnapshot),
      resultId: selectedResult?.id || null,
      resultDocumentId: selectedResult?.documentId || null,
    },
    attemptHistory: (candidateAttempts || []).map((attempt: any) => {
      const attemptResult = resultByAttemptId.get(Number(attempt.id)) || null;
      return {
        id: Number(attempt.id),
        documentId: attempt.documentId || null,
        status: attempt.status || null,
        startedAt: attempt.startedAt || null,
        submittedAt: attempt.submittedAt || null,
        examAttemptSequence: attempt.examAttemptSequence || null,
        answerCount: Array.isArray(attempt.answers) ? attempt.answers.length : 0,
        snapshotQuestionCount: countSnapshotQuestions(attempt.definitionSnapshot),
        scoringQuestionCount: countScoringQuestions(attempt.scoringSnapshot),
        rawScore: attemptResult?.rawScore ?? null,
        maxScore: attemptResult?.maxScore ?? null,
        resultStatus: attemptResult?.status || null,
        isCurrentResult: attemptResult?.isCurrent !== false,
      };
    }),
    review: detail ? {
      result: detail.result,
      versionConfig: detail.versionConfig,
      reviewItems: detail.reviewItems,
      manualScoringItems: detail.manualScoringItems,
    } : null,
  };
}

function normalizeAttemptRefs(value: any): Array<string | number> {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (item === null || item === undefined || item === '') return null;
      if (typeof item === 'number') return Number(item);
      const text = String(item).trim();
      if (!text) return null;
      return /^[0-9]+$/.test(text) ? Number(text) : text;
    })
    .filter(Boolean) as Array<string | number>;
}

async function loadSessionAttemptsByRefs(session: any, tenantId: number | string, refs: Array<string | number>) {
  const filters = refs.map((ref) => whereByParam(ref)).filter(Boolean);
  if (!filters.length) return [];
  return strapi.db.query(ASSESSMENT_ATTEMPT_UID).findMany({
    where: mergeTenantWhere({
      $and: [
        { sourceType: 'exam' },
        { sourceRef: { $contains: `exam-session:${tenantId}:${session.id}:candidate:` } },
        { $or: filters },
      ],
    }, tenantId),
    select: ['id', 'documentId', 'status', 'sourceRef', 'submittedAt', 'examAttemptSequence'],
    orderBy: [{ id: 'asc' }],
  });
}

function buildRescoreEligibility(session: any, preview: any) {
  if (examResultPublicationStatusFromSession(session) === 'published') {
    return { canRescore: false, reasonCode: 'result_already_published', reason: 'Phiên đã công bố kết quả, không thể chấm lại trực tiếp' };
  }
  if (!preview?.currentResult?.id) {
    return { canRescore: false, reasonCode: 'missing_current_result', reason: 'Attempt chưa có kết quả chấm hiện hành' };
  }
  if (preview?.guard?.confirmationLocked) {
    return { canRescore: false, reasonCode: 'confirmed_result_locked', reason: 'Kết quả đã xác nhận, cần workflow phê duyệt riêng' };
  }
  if (preview?.guard?.hasManualScored || preview?.guard?.hasPendingManual) {
    return { canRescore: false, reasonCode: 'manual_scoring_locked', reason: 'Attempt có chấm tay hoặc đang chờ chấm tay, không chấm lại tự động' };
  }
  if (!preview?.guard?.hasDifference) {
    return { canRescore: false, reasonCode: 'no_difference', reason: 'Điểm hiện tại đã khớp với kết quả dự kiến' };
  }
  return { canRescore: true, reasonCode: null, reason: null };
}

export async function previewSessionResultRescore(ctx: any) {
  const { tenantId } = await authorize(ctx);
  const session = await loadSession(sessionRefFromContext(ctx), tenantId);
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });

  const payload = requestData(ctx);
  const requestedRefs = normalizeAttemptRefs(payload?.attemptIds);
  const baseRows = await buildSessionResultRows(session, tenantId);
  const candidateByAttemptId = new Map<number, any>();
  const candidateByAttemptDocumentId = new Map<string, any>();
  const autoAttemptRefs: Array<string | number> = [];
  for (const row of baseRows) {
    const latestAttempt = row?.latestAttempt;
    const currentResultAttempt = row?.currentResultAttempt;
    for (const attempt of [latestAttempt, currentResultAttempt]) {
      if (!attempt?.id) continue;
      candidateByAttemptId.set(Number(attempt.id), row);
      if (attempt.documentId) candidateByAttemptDocumentId.set(String(attempt.documentId), row);
    }
    if (currentResultAttempt?.id && row?.result?.id) {
      autoAttemptRefs.push(currentResultAttempt.documentId || Number(currentResultAttempt.id));
    } else if (latestAttempt?.id && String(latestAttempt.status || '').toLowerCase() === 'submitted' && row?.result?.id) {
      autoAttemptRefs.push(latestAttempt.documentId || Number(latestAttempt.id));
    }
  }
  const refs = requestedRefs.length ? requestedRefs : autoAttemptRefs;
  if (!refs.length) {
    return {
      sessionId: Number(session.id),
      sessionDocumentId: session.documentId || null,
      sessionCode: session.code || '',
      publicationStatus: examResultPublicationStatusFromSession(session),
      totals: { checked: 0, differs: 0, eligible: 0, blocked: 0 },
      attempts: [],
    };
  }

  const attempts = await loadSessionAttemptsByRefs(session, tenantId, refs);
  const reportRows: any[] = [];
  for (const attempt of attempts) {
    const candidateRow = candidateByAttemptId.get(Number(attempt.id))
      || candidateByAttemptDocumentId.get(String(attempt.documentId || ''))
      || null;
    try {
      const preview = await previewAssessmentAttemptRescore(attempt.id, tenantId);
      const eligibility = buildRescoreEligibility(session, preview);
      reportRows.push({
        candidateId: candidateRow?.candidateId || null,
        studentCode: candidateRow?.studentCode || '',
        fullName: candidateRow?.fullName || '',
        attemptId: Number(attempt.id),
        attemptDocumentId: attempt.documentId || null,
        attemptStatus: attempt.status || null,
        currentResultId: preview?.currentResult?.id || null,
        currentResultDocumentId: preview?.currentResult?.documentId || null,
        currentResultScoredAt: preview?.currentResult?.scoredAt || null,
        currentScore: preview?.currentResult?.rawScore ?? null,
        currentMaxScore: preview?.currentResult?.maxScore ?? null,
        previewScore: preview?.previewResult?.rawScore ?? null,
        previewMaxScore: preview?.previewResult?.maxScore ?? null,
        deltaScore: preview?.scoreDelta?.rawScoreDelta ?? 0,
        changedQuestionCount: Number(preview?.scoreDelta?.changedQuestionCount || 0),
        hasDifference: preview?.guard?.hasDifference === true,
        canRescore: eligibility.canRescore,
        blockedReasonCode: eligibility.reasonCode,
        blockedReason: eligibility.reason,
      });
    } catch (error: any) {
      reportRows.push({
        candidateId: candidateRow?.candidateId || null,
        studentCode: candidateRow?.studentCode || '',
        fullName: candidateRow?.fullName || '',
        attemptId: Number(attempt.id),
        attemptDocumentId: attempt.documentId || null,
        attemptStatus: attempt.status || null,
        currentResultId: null,
        currentResultDocumentId: null,
        currentResultScoredAt: null,
        currentScore: null,
        currentMaxScore: null,
        previewScore: null,
        previewMaxScore: null,
        deltaScore: 0,
        changedQuestionCount: 0,
        hasDifference: false,
        canRescore: false,
        blockedReasonCode: 'preview_failed',
        blockedReason: error?.message || 'Không thể kiểm tra chênh lệch điểm',
      });
    }
  }

  return {
    sessionId: Number(session.id),
    sessionDocumentId: session.documentId || null,
    sessionCode: session.code || '',
    publicationStatus: examResultPublicationStatusFromSession(session),
    totals: {
      checked: reportRows.length,
      differs: reportRows.filter((item) => item.hasDifference).length,
      eligible: reportRows.filter((item) => item.canRescore).length,
      blocked: reportRows.filter((item) => !item.canRescore).length,
    },
    attempts: reportRows,
  };
}

export async function executeSessionResultRescore(ctx: any) {
  const { tenantId, user } = await authorize(ctx);
  const session = await loadSession(sessionRefFromContext(ctx), tenantId);
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });

  const payload = requestData(ctx);
  const reason = String(payload?.reason || '').trim() || 'Chấm lại do khắc phục lỗi đối chiếu Assessment Answer và scoringSnapshot.';
  const requested = Array.isArray(payload?.attempts) ? payload.attempts : [];
  if (!requested.length) throw Object.assign(new Error('Vui lòng chọn ít nhất một attempt để chấm lại'), { status: 400 });

  const refs = requested.map((item) => item?.attemptId ?? item?.attemptDocumentId).filter(Boolean);
  const attempts = await loadSessionAttemptsByRefs(session, tenantId, normalizeAttemptRefs(refs));
  const attemptById = new Map<number, any>();
  const attemptByDoc = new Map<string, any>();
  for (const attempt of attempts) {
    attemptById.set(Number(attempt.id), attempt);
    if (attempt.documentId) attemptByDoc.set(String(attempt.documentId), attempt);
  }

  const rows = await buildSessionResultRows(session, tenantId);
  const candidateByAttemptId = new Map<number, any>();
  const candidateByAttemptDocumentId = new Map<string, any>();
  for (const row of rows) {
    const attempt = row?.latestAttempt;
    if (!attempt?.id) continue;
    candidateByAttemptId.set(Number(attempt.id), row);
    if (attempt.documentId) candidateByAttemptDocumentId.set(String(attempt.documentId), row);
  }

  const results: any[] = [];
  for (const item of requested) {
    const ref = item?.attemptId ?? item?.attemptDocumentId;
    const attempt = attemptById.get(Number(ref)) || attemptByDoc.get(String(ref || '')) || null;
    if (!attempt?.id) {
      results.push({ attemptId: Number(ref) || null, attemptDocumentId: typeof ref === 'string' ? ref : null, status: 'blocked', message: 'Attempt không thuộc phiên hiện tại' });
      continue;
    }
    const candidateRow = candidateByAttemptId.get(Number(attempt.id)) || candidateByAttemptDocumentId.get(String(attempt.documentId || '')) || null;
    const expectedResultId = Number(item?.expectedResultId || 0) || null;
    const expectedScoredAt = item?.expectedScoredAt ? String(item.expectedScoredAt) : null;
    try {
      const outcome = await withAttemptLock(Number(attempt.id), async () => {
        const preview = await previewAssessmentAttemptRescore(attempt.id, tenantId);
        const eligibility = buildRescoreEligibility(session, preview);
        if (!eligibility.canRescore) {
          return {
            status: 'blocked',
            message: eligibility.reason,
            oldScore: preview?.currentResult?.rawScore ?? null,
            oldMaxScore: preview?.currentResult?.maxScore ?? null,
            changedQuestionCount: Number(preview?.scoreDelta?.changedQuestionCount || 0),
          };
        }
        if ((expectedResultId && Number(preview?.currentResult?.id || 0) !== expectedResultId)
          || (expectedScoredAt && String(preview?.currentResult?.scoredAt || '') !== expectedScoredAt)) {
          return {
            status: 'blocked',
            message: 'Kết quả đã thay đổi sau khi preview, vui lòng kiểm tra lại trước khi chấm lại',
            oldScore: preview?.currentResult?.rawScore ?? null,
            oldMaxScore: preview?.currentResult?.maxScore ?? null,
            changedQuestionCount: Number(preview?.scoreDelta?.changedQuestionCount || 0),
          };
        }
        const rescored = await rescoreAssessmentAttempt(attempt.id, tenantId, { scoringVersion: Number(preview?.currentResult?.scoringVersion || 1) || 1 });
        strapi.log.info(`[exam-results-rescore] tenant=${tenantId} session=${session.id} attempt=${attempt.id} actor=${user.id} reason=${JSON.stringify(reason)} oldScore=${preview?.currentResult?.rawScore ?? 'null'} newScore=${rescored?.rawScore ?? 'null'} maxScore=${rescored?.maxScore ?? 'null'} changedQuestions=${Number(preview?.scoreDelta?.changedQuestionCount || 0)}`);
        return {
          status: 'success',
          message: 'Đã chấm lại thành công',
          oldScore: preview?.currentResult?.rawScore ?? null,
          oldMaxScore: preview?.currentResult?.maxScore ?? null,
          newScore: rescored?.rawScore ?? null,
          newMaxScore: rescored?.maxScore ?? null,
          changedQuestionCount: Number(preview?.scoreDelta?.changedQuestionCount || 0),
          resultId: rescored?.id || null,
          resultDocumentId: rescored?.documentId || null,
        };
      });
      results.push({
        candidateId: candidateRow?.candidateId || null,
        studentCode: candidateRow?.studentCode || '',
        fullName: candidateRow?.fullName || '',
        attemptId: Number(attempt.id),
        attemptDocumentId: attempt.documentId || null,
        ...outcome,
      });
    } catch (error: any) {
      results.push({
        candidateId: candidateRow?.candidateId || null,
        studentCode: candidateRow?.studentCode || '',
        fullName: candidateRow?.fullName || '',
        attemptId: Number(attempt.id),
        attemptDocumentId: attempt.documentId || null,
        status: 'failed',
        message: error?.message || 'Không thể chấm lại attempt',
      });
    }
  }

  return {
    sessionId: Number(session.id),
    sessionDocumentId: session.documentId || null,
    sessionCode: session.code || '',
    reason,
    results,
    totals: {
      total: results.length,
      success: results.filter((item) => item.status === 'success').length,
      blocked: results.filter((item) => item.status === 'blocked').length,
      failed: results.filter((item) => item.status === 'failed').length,
    },
  };
}

export async function publishSessionResults(ctx: any) {
  const { tenantId, user } = await authorize(ctx);
  const session = await loadSession(sessionRefFromContext(ctx), tenantId);
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });
  if (examModeFromSession(session) !== 'official') throw Object.assign(new Error('Chỉ công bố kết quả cho phiên thi chính thức'), { status: 409 });

  let result: any = null;
  await strapi.db.transaction(async ({ trx }: any) => {
    await lockSession(Number(session.id), trx);
    const persisted = await loadSession(session.id, tenantId, trx);
    if (!persisted?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });
    const alreadyPublished = examResultPublicationStatusFromSession(persisted) === 'published';
    const rows = await buildSessionResultRows(persisted, tenantId);
    const blocked = rows.filter((row: any) =>
      ['scoring', 'manual_scoring_pending', 'speaking_pending', 'speaking_in_review', 'confirmation_pending', 'result_selection_ambiguous'].includes(row.workflowState),
    );
    const ready = rows.filter((row: any) => ['provisional_ready', 'confirmed'].includes(row.workflowState));
    if (!ready.length) throw Object.assign(new Error('Chưa có kết quả đủ điều kiện công bố'), { status: 409 });
    if (blocked.length) {
      throw Object.assign(new Error(`Còn ${blocked.length} thí sinh chưa đủ điều kiện công bố kết quả`), { status: 409 });
    }
    const readyCandidateSnapshot = rows.reduce((acc: Record<string, any>, row: any) => {
      const candidateId = Number(row?.candidateId || 0);
      const attemptId = Number(row?.currentResultAttempt?.id || 0);
      if (!candidateId || !attemptId) return acc;
      acc[String(candidateId)] = {
        attemptId,
        attemptDocumentId: row?.currentResultAttempt?.documentId || null,
        resultId: Number(row?.result?.id || 0) || null,
      };
      return acc;
    }, {});
    const existingPublishedCandidates = readPublishedCandidateSnapshot(persisted?.settings || {});
    const publishedCandidates = { ...existingPublishedCandidates, ...readyCandidateSnapshot };
    const nowIso = new Date().toISOString();
    await strapi.db.query(SESSION_UID).update({
      where: { id: persisted.id },
      data: {
        settings: mergeSessionSettings(persisted, {
          examResultPublicationStatus: 'published',
          examResultPublishedAt: persisted?.settings?.examResultPublishedAt || nowIso,
          examResultPublishedByUserId: Number(persisted?.settings?.examResultPublishedByUserId || user.id),
          examResultPublishedUpdatedAt: nowIso,
          examResultPublishedUpdatedByUserId: Number(user.id),
          examResultPublishedCandidates: publishedCandidates,
        }),
      },
      transacting: trx,
    } as any);
    result = {
      sessionId: persisted.id,
      sessionDocumentId: persisted.documentId || null,
      sessionCode: persisted.code || '',
      status: 'success',
      idempotent: alreadyPublished,
      publicationStatus: 'published',
      publishedAt: persisted?.settings?.examResultPublishedAt || nowIso,
      updatedAt: nowIso,
      publishableCandidates: ready.length,
    };
  });
  return result;
}
