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

const SESSION_UID = 'api::assessment-session.assessment-session';
const CANDIDATE_UID = 'api::assessment-session-candidate.assessment-session-candidate';
const FORM_UID = 'api::session-exam-form.session-exam-form';
const ASSIGNMENT_UID = 'api::session-exam-assignment.session-exam-assignment';
const ASSESSMENT_ATTEMPT_UID = 'api::assessment-attempt.assessment-attempt';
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

function mergeSessionSettings(session: any, patch: Record<string, any>) {
  const current = session?.settings && typeof session.settings === 'object' && !Array.isArray(session.settings)
    ? session.settings
    : {};
  return { ...current, ...patch };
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
  const now = Date.now();
  const attemptsByCandidate = new Map<number, any[]>();
  for (const attempt of attempts || []) {
    const match = /^exam-session:\d+:(\d+):candidate:(\d+)/.exec(String(attempt.sourceRef || '').trim());
    if (!match) continue;
    const candidateId = Number(match[2]);
    if (!attemptsByCandidate.has(candidateId)) attemptsByCandidate.set(candidateId, []);
    attemptsByCandidate.get(candidateId)!.push(attempt);
  }

  const rows = (candidates || []).map((candidate: any) => {
    const candidateAttempts = attemptsByCandidate.get(Number(candidate.id)) || [];
    const latest = candidateAttempts[0] || null;
    let displayStatus = 'not_started';
    if (latest) {
      if (latest.status === 'submitted') displayStatus = 'submitted';
      else if (latest.status === 'cancelled') displayStatus = 'cancelled';
      else if (latest.status === 'expired') displayStatus = 'expired';
      else if (latest.expiresAt && new Date(latest.expiresAt).getTime() < now) displayStatus = 'expired';
      else if (['created', 'in_progress'].includes(String(latest.status))) displayStatus = 'in_progress';
    }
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
      needsAction: displayStatus === 'expired',
      latestAttempt: latest ? {
        id: latest.id,
        documentId: latest.documentId || null,
        status: latest.status || null,
        examMode: latest.examMode || null,
      } : null,
    };
  });

  const counts = {
    totalCandidates: rows.length,
    notStarted: rows.filter((row: any) => row.displayStatus === 'not_started').length,
    inProgress: rows.filter((row: any) => row.displayStatus === 'in_progress').length,
    submitted: rows.filter((row: any) => row.displayStatus === 'submitted').length,
    expired: rows.filter((row: any) => row.displayStatus === 'expired').length,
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

  const payload = requestData(ctx);
  const candidateRef = payload?.candidateId ?? payload?.candidateDocumentId ?? ctx.params?.candidateId;
  const reason = String(payload?.reason || '').trim();
  if (!reason) throw Object.assign(new Error('Lý do cấp lượt thi lại là bắt buộc'), { status: 400 });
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
    if (['submitted', 'cancelled'].includes(String(previousAttempt.status))) {
      throw Object.assign(new Error('Không cấp tự động thi lại cho Attempt đã nộp hoặc đã hủy'), { status: 409 });
    }
    const expired = previousAttempt.status === 'expired'
      || (previousAttempt.expiresAt && new Date(previousAttempt.expiresAt).getTime() < Date.now());
    if (!expired) throw Object.assign(new Error('Chỉ cấp thi lại khi Attempt đã hết thời gian'), { status: 409 });

    const grantKey = randomUUID();
    const grant = await strapi.db.query(RETRY_GRANT_UID).create({
      data: {
        tenant: tenantId,
        assessmentSession: session.id,
        sessionCandidate: candidate.id,
        learner: relationId(candidate.learner),
        previousAttempt: previousAttempt.id,
        reason,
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
