import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { mergeTenantWhere, resolveCurrentTenantId, whereByParam } from '../../../utils/tenant-scope';
import { resolveCurrentLearner } from '../../exam-round/services/exam-round-management';
import { getAssessmentVersionDetail } from '../../assessment-management/services/assessment-management';
import { buildAttemptSnapshots, buildAttemptDefinitionSnapshot } from '../../assessment-runtime/services/assessment-runtime';
import { assessVersionQuality } from '../../assessment-quality/services/assessment-quality';

const SESSION_UID = 'api::assessment-session.assessment-session';
const CANDIDATE_UID = 'api::assessment-session-candidate.assessment-session-candidate';
const ASSIGNMENT_UID = 'api::session-exam-assignment.session-exam-assignment';
const FORM_UID = 'api::session-exam-form.session-exam-form';
const ATTEMPT_UID = 'api::assessment-attempt.assessment-attempt';
const RETRY_GRANT_UID = 'api::exam-retry-grant.exam-retry-grant';
const USER_UID = 'plugin::users-permissions.user';
const ASSESSMENT_VERSION_UID = 'api::assessment-version.assessment-version';

async function resolveAuthUser(ctx: any) {
  let user = ctx?.state?.user;
  if (!user?.id) {
    const header = ctx?.request?.headers?.authorization || ctx?.request?.header?.authorization || '';
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return null;
    try {
      const decoded = await strapi.plugin('users-permissions')?.service('jwt')?.verify(token);
      if (!decoded?.id) return null;
      user = await strapi.db.query(USER_UID).findOne({
        where: { id: decoded.id },
        select: ['id', 'username', 'email', 'fullName', 'blocked'],
      });
      if (user?.id) ctx.state.user = user;
    } catch {
      return null;
    }
  }
  return user?.blocked ? null : user;
}

function relationId(value: any) {
  return Number(value?.id ?? value ?? 0);
}

function canonicalJson(value: any): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function supportedQuestionType(type: unknown) {
  return new Set([
    'single_choice',
    'multiple_choice',
    'true_false',
    'short_answer',
    'essay',
    'fill_blank',
  ]).has(String(type || '').trim());
}

function safeCandidateSnapshot(formSnapshot: any) {
  const source = formSnapshot && typeof formSnapshot === 'object' ? formSnapshot : null;
  if (!source) return null;
  return {
    snapshotVersion: 1,
    assessment: source.assessment || null,
    version: source.version || source.assessmentVersion || null,
    campaign: source.campaign || null,
    slot: source.slot || null,
    subject: source.subject || null,
    durationMinutes: Number(source.durationMinutes || source.version?.durationMinutes || 0),
    sections: (Array.isArray(source.sections) ? source.sections : []).map((section: any) => ({
      ...section,
      questions: (Array.isArray(section?.questions) ? section.questions : []).map((item: any) => ({
        ...item,
        assessmentQuestionId: item?.assessmentQuestionId || item?.id || item?.documentId || null,
        assessmentQuestionDocumentId: item?.assessmentQuestionDocumentId || item?.documentId || null,
        question: (() => {
          if (!item?.question) return null;
          const {
            correctAnswer: _correctAnswer,
            rubric: _rubric,
            explanation: _explanation,
            ...safeQuestion
          } = item.question;
          void _correctAnswer;
          void _rubric;
          void _explanation;
          return {
            ...safeQuestion,
            options: (Array.isArray(item.question.options) ? item.question.options : []).map((option: any) => {
              const { isCorrect: _isCorrect, ...safeOption } = option;
              void _isCorrect;
              return {
                id: safeOption.id,
                documentId: safeOption.documentId,
                label: safeOption.label,
                value: safeOption.value,
                content: safeOption.content,
                order: safeOption.order,
                imageAsset: safeOption.imageAsset,
              };
            }),
          };
        })(),
      })),
    })),
  };
}

function safeScoringSnapshot(formSnapshot: any) {
  const source = formSnapshot && typeof formSnapshot === 'object' ? formSnapshot : null;
  if (!source) return null;
  return {
    snapshotVersion: 1,
    assessment: source.assessment ? {
      id: source.assessment.id ?? source.assessment.documentId ?? null,
      documentId: source.assessment.documentId ?? null,
      code: source.assessment.code || '',
    } : null,
    version: source.version || source.assessmentVersion ? {
      id: source.version?.id ?? source.version?.documentId ?? source.assessmentVersion?.id ?? source.assessmentVersion?.documentId ?? null,
      documentId: source.version?.documentId ?? source.assessmentVersion?.documentId ?? null,
      code: source.version?.code || source.assessmentVersion?.code || '',
      requiresSpeaking: source.version?.requiresSpeaking === true,
      requiresTeacherConfirmation: source.version?.requiresTeacherConfirmation === true,
    } : null,
    sections: (Array.isArray(source.sections) ? source.sections : []).map((section: any) => ({
      id: section?.id ?? section?.documentId ?? null,
      documentId: section?.documentId ?? null,
      code: section?.code || '',
      title: section?.title || '',
      order: Number(section?.order || 0),
      questions: (Array.isArray(section?.questions) ? section.questions : []).map((item: any) => ({
        assessmentQuestionId: item?.assessmentQuestionId || item?.id || item?.documentId || null,
        assessmentQuestionDocumentId: item?.assessmentQuestionDocumentId || item?.documentId || null,
        questionId: item?.question?.id || item?.question?.documentId || null,
        questionDocumentId: item?.question?.documentId || null,
        questionCode: item?.question?.code || '',
        questionType: item?.question?.type || '',
        order: Number(item?.order || 0),
        points: Number(item?.points || 0),
        correctAnswer: item?.question?.correctAnswer ?? null,
        rubric: item?.question?.rubric ?? null,
        explanation: item?.question?.explanation || '',
        options: (Array.isArray(item?.question?.options) ? item.question.options : []).map((option: any) => ({
          id: option?.id ?? option?.documentId ?? null,
          documentId: option?.documentId ?? null,
          label: option?.label || '',
          value: option?.value || '',
          isCorrect: option?.isCorrect === true,
          order: Number(option?.order || 0),
        })),
      })),
    })),
  };
}

async function resolveLearnerContext(ctx: any) {
  const tenantId = Number(resolveCurrentTenantId(ctx));
  const user = await resolveAuthUser(ctx);
  if (!user?.id) throw Object.assign(new Error('Unauthorized'), { status: 401 });
  const learner = await resolveCurrentLearner(ctx, tenantId);
  if (String(learner?.learnerStatus || 'active').toLowerCase() !== 'active') {
    throw Object.assign(new Error('Learner is not active'), { status: 403 });
  }
  return { tenantId, user, learner };
}

async function loadCandidateForLearner(session: any, learnerId: number, tenantId: number | string) {
  return strapi.db.query(CANDIDATE_UID).findOne({
    where: mergeTenantWhere({
      $and: [
        { assessmentSession: { id: { $eq: Number(session.id) } } },
        { learner: { id: { $eq: learnerId } } },
      ],
    }, tenantId),
    populate: ['learner'],
  });
}

async function loadAssignment(candidateId: number, tenantId: number | string) {
  return strapi.db.query(ASSIGNMENT_UID).findOne({
    where: mergeTenantWhere({
      sessionCandidate: { id: { $eq: candidateId } },
    }, tenantId),
    populate: ['assessmentSession', 'sessionCandidate', 'sessionExamForm'],
  });
}

async function loadLatestExamAttempt(sessionId: number, candidateId: number, tenantId: number | string) {
  const baseRef = `exam-session:${tenantId}:${sessionId}:candidate:${candidateId}`;
  return strapi.db.query(ATTEMPT_UID).findOne({
    where: mergeTenantWhere({
      sourceType: 'exam',
      $or: [
        { sourceRef: baseRef },
        { sourceRef: { $contains: `${baseRef}:attempt:` } },
      ],
    }, tenantId),
    select: ['id', 'documentId', 'status', 'startedAt', 'expiresAt', 'submittedAt', 'examMode', 'examAttemptSequence'],
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
  });
}

async function loadPendingRetryGrant(sessionId: number, candidateId: number, tenantId: number | string) {
  return strapi.db.query(RETRY_GRANT_UID).findOne({
    where: mergeTenantWhere({
      assessmentSession: { id: sessionId },
      sessionCandidate: { id: candidateId },
      status: 'pending',
    }, tenantId),
    select: ['id', 'documentId', 'status', 'grantedAt', 'reason', 'reasonCode', 'note'],
  });
}

function mapSessionStatus(session: any, candidate: any, attempt: any, retryGrant: any) {
  const settings = session?.settings && typeof session.settings === 'object' ? session.settings : {};
  const examMode = ['practice', 'official'].includes(String(settings.examMode || '').toLowerCase())
    ? String(settings.examMode).toLowerCase()
    : 'official';
  let participationStatus = 'not_started';
  const deadlinePassed = attempt?.expiresAt && new Date(attempt.expiresAt).getTime() < Date.now();
  const activeInProgress = (attempt?.status === 'in_progress' || attempt?.status === 'created') && !deadlinePassed;
  if ((attempt?.status === 'in_progress' || attempt?.status === 'created') && !deadlinePassed) participationStatus = 'in_progress';
  if ((attempt?.status === 'in_progress' || attempt?.status === 'created') && deadlinePassed) participationStatus = 'expired';
  if (attempt?.status === 'submitted') participationStatus = 'submitted';
  if (attempt?.status === 'expired') participationStatus = 'expired';
  if (retryGrant?.id && !activeInProgress) participationStatus = 'retry_granted';
  return {
    id: session.id,
    documentId: session.documentId || null,
    code: session.code || '',
    name: session.name || '',
    subject: session.subject ? {
      id: session.subject.id,
      documentId: session.subject.documentId || null,
      code: session.subject.code || '',
      title: session.subject.title || '',
    } : null,
    campaign: session.campaign ? {
      id: session.campaign.id,
      documentId: session.campaign.documentId || null,
      code: session.campaign.code || '',
      name: session.campaign.name || '',
    } : null,
    slot: session.slot ? {
      id: session.slot.id,
      documentId: session.slot.documentId || null,
      code: session.slot.code || '',
      name: session.slot.name || '',
      startAt: session.slot.startAt || null,
      endAt: session.slot.endAt || null,
    } : null,
    startAt: session.startAt || null,
    endAt: session.endAt || null,
    durationMinutes: Number(session.durationMinutes || 0),
    status: session.status || 'draft',
    examMode,
    examAccessStatus: String(session?.settings?.examAccessStatus || '').toLowerCase() === 'open'
      ? 'open'
      : String(session?.settings?.examAccessStatus || '').toLowerCase() === 'closed'
        ? 'closed'
        : 'not_open',
    openedAt: session?.settings?.openedAt || null,
    examLocation: session.examLocation || null,
    roomCode: session.roomCode || null,
    roomName: session.roomName || null,
    candidateStatus: candidate?.enrollmentStatus || null,
    preparationStatus: String(session?.status || '').toLowerCase() === 'draft'
      ? 'preparing'
      : String(session?.status || '').toLowerCase() === 'ready'
        ? 'ready'
        : 'other',
    participationStatus,
    retryGrantPending: Boolean(retryGrant?.id),
    retryGrant: retryGrant ? {
      id: retryGrant.id,
      documentId: retryGrant.documentId || null,
      status: retryGrant.status || 'pending',
      grantedAt: retryGrant.grantedAt || null,
      reasonCode: retryGrant.reasonCode || 'other',
      note: retryGrant.note || null,
    } : null,
    attempt: attempt ? {
      id: attempt.id,
      documentId: attempt.documentId || null,
      status: attempt.status || '',
      startedAt: attempt.startedAt || null,
      expiresAt: attempt.expiresAt || null,
      submittedAt: attempt.submittedAt || null,
      examMode: attempt.examMode || null,
      examAttemptSequence: Number(attempt.examAttemptSequence || 1),
    } : null,
  };
}

export async function listLearnerExamSessions(ctx: any) {
  const { tenantId, learner } = await resolveLearnerContext(ctx);
  const candidates = await strapi.db.query(CANDIDATE_UID).findMany({
    where: mergeTenantWhere({
      learner: { id: { $eq: learner.id } },
      enrollmentStatus: 'enrolled',
    }, tenantId),
    populate: {
      assessmentSession: {
        populate: ['campaign', 'slot', 'subject'],
      },
    },
    orderBy: [{ enrolledAt: 'desc' }, { id: 'desc' }],
  });

  const rows = [];
  for (const candidate of candidates || []) {
    const session = candidate.assessmentSession;
    if (!session?.id) continue;
    const [attempt, retryGrant] = await Promise.all([
      loadLatestExamAttempt(Number(session.id), Number(candidate.id), tenantId),
      loadPendingRetryGrant(Number(session.id), Number(candidate.id), tenantId),
    ]);
    rows.push(mapSessionStatus(session, candidate, attempt, retryGrant));
  }
  const serverNow = new Date();
  rows.sort((left: any, right: any) => {
    const rank = (row: any) => {
      const start = row.startAt ? new Date(row.startAt).getTime() : Number.POSITIVE_INFINITY;
      const end = row.endAt ? new Date(row.endAt).getTime() : Number.POSITIVE_INFINITY;
      if (start <= serverNow.getTime() && serverNow.getTime() < end) return 0;
      if (start > serverNow.getTime()) return 1;
      return 2;
    };
    const rankDiff = rank(left) - rank(right);
    if (rankDiff !== 0) return rankDiff;
    const leftStart = left.startAt ? new Date(left.startAt).getTime() : Number.POSITIVE_INFINITY;
    const rightStart = right.startAt ? new Date(right.startAt).getTime() : Number.POSITIVE_INFINITY;
    return leftStart - rightStart;
  });
  return { data: rows, meta: { learnerId: learner.id, tenantId, serverTime: serverNow.toISOString() } };
}

export async function getLearnerExamSession(ctx: any) {
  const { tenantId, learner } = await resolveLearnerContext(ctx);
  const sessionRef = ctx.params?.id || ctx.params?.documentId;
  const session = await strapi.db.query(SESSION_UID).findOne({
    where: mergeTenantWhere(whereByParam(sessionRef), tenantId),
    populate: ['campaign', 'slot', 'subject'],
  });
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });

  const candidate = await loadCandidateForLearner(session, learner.id, tenantId);
  if (!candidate?.id || String(candidate.enrollmentStatus).toLowerCase() !== 'enrolled') {
    throw Object.assign(new Error('Learner không được ghi danh trong phiên thi này'), { status: 403 });
  }

  const [attempt, retryGrant] = await Promise.all([
    loadLatestExamAttempt(Number(session.id), Number(candidate.id), tenantId),
    loadPendingRetryGrant(Number(session.id), Number(candidate.id), tenantId),
  ]);
  return { data: { ...mapSessionStatus(session, candidate, attempt, retryGrant), serverTime: new Date().toISOString() } };
}

export async function enterLearnerExamSession(ctx: any) {
  const { tenantId, user, learner } = await resolveLearnerContext(ctx);
  const sessionRef = ctx.params?.id || ctx.params?.documentId;
  const session = await strapi.db.query(SESSION_UID).findOne({
    where: mergeTenantWhere(whereByParam(sessionRef), tenantId),
    populate: ['campaign', 'slot', 'subject'],
  });
  if (!session?.id) throw Object.assign(new Error('Phiên thi không tồn tại'), { status: 404 });
  const examMode = ['practice', 'official'].includes(String(session?.settings?.examMode || '').toLowerCase())
    ? String(session.settings.examMode).toLowerCase()
    : 'official';
  const examAccessStatus = String(session?.settings?.examAccessStatus || '').toLowerCase() || 'not_open';

  const candidate = await loadCandidateForLearner(session, learner.id, tenantId);
  if (!candidate?.id || String(candidate.enrollmentStatus).toLowerCase() !== 'enrolled') {
    throw Object.assign(new Error('Learner không được ghi danh trong phiên thi này'), { status: 403 });
  }

  if (examMode === 'official' && String(session.status).toLowerCase() !== 'ready') {
    throw Object.assign(new Error('Phiên thi chính thức chưa sẵn sàng'), { status: 409 });
  }
  const now = new Date();
  if (session.startAt && now < new Date(session.startAt)) {
    throw Object.assign(new Error('Chưa đến thời gian mở phiên thi'), { status: 409 });
  }
  if (session.endAt && now > new Date(session.endAt)) {
    throw Object.assign(new Error('Phiên thi đã kết thúc'), { status: 409 });
  }
  if (examMode === 'official' && examAccessStatus !== 'open') {
    throw Object.assign(new Error('Phiên thi chính thức chưa được mở'), { status: 409 });
  }

  const sourceRef = `exam-session:${tenantId}:${session.id}:candidate:${candidate.id}`;
  let createdAttemptId: number | null = null;

  await strapi.db.transaction(async ({ trx }: any) => {
    const client = String(strapi.db.connection?.client?.config?.client || '').toLowerCase();
    if (client.includes('pg')) {
      await trx.raw('select pg_advisory_xact_lock(hashtext(?), hashtext(?))', [
        String(tenantId),
        `exam-session:${session.id}:candidate:${candidate.id}`,
      ]);
    }

    const pendingRetryGrant = examMode === 'official'
      ? await strapi.db.query(RETRY_GRANT_UID).findOne({
          where: mergeTenantWhere({
            assessmentSession: { id: session.id },
            sessionCandidate: { id: candidate.id },
            status: 'pending',
          }, tenantId),
          populate: ['previousAttempt'],
          transacting: trx,
        } as any)
      : null;

    const existing = await strapi.db.query(ATTEMPT_UID).findOne({
      where: mergeTenantWhere({
        sourceType: 'exam',
        $or: [
          { sourceRef },
          { sourceRef: { $contains: `${sourceRef}:attempt:` } },
        ],
      }, tenantId),
      populate: ['assessment', 'assessmentVersion', 'user', 'learner'],
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      transacting: trx,
    } as any);
    if (existing?.id && examMode === 'official'
      && (!existing.examMode || String(existing.examMode).toLowerCase() === 'practice')
      && !pendingRetryGrant?.id) {
      throw Object.assign(new Error('Cần được cán bộ cấp lượt thi chính thức mới'), { status: 409 });
    }
    if (existing?.id && (examMode !== 'official' || String(existing.examMode || '').toLowerCase() === 'official')) {
      const existingExpired = Boolean(existing.expiresAt && new Date(existing.expiresAt).getTime() <= now.getTime());
      if (existingExpired) {
        await strapi.db.query(ATTEMPT_UID).update({
          where: { id: existing.id },
          data: { status: 'expired' },
          transacting: trx,
        } as any);
        if (!pendingRetryGrant?.id) {
          throw Object.assign(new Error('Lượt thi đã hết thời gian'), { status: 409 });
        }
      }
      if (['in_progress', 'created'].includes(String(existing.status)) && !existingExpired) {
        createdAttemptId = existing.id;
        return;
      }
      if (!pendingRetryGrant?.id) {
        throw Object.assign(new Error(existingExpired ? 'Lượt thi đã hết thời gian' : 'Lượt thi đã kết thúc hoặc không cho phép bắt đầu lại'), { status: 409 });
      }
      const assignment = await loadAssignment(candidate.id, tenantId);
      const form = assignment?.sessionExamForm?.id
        ? await strapi.db.query(FORM_UID).findOne({
            where: mergeTenantWhere({
              id: relationId(assignment.sessionExamForm),
              assessmentSession: session.id,
            }, tenantId),
            populate: ['assessment', 'assessmentVersion', 'tenant'],
            transacting: trx,
          } as any)
        : null;
      if (form?.id) {
        const existingVersionId = relationId(existing.assessmentVersion);
        if (existingVersionId !== relationId(form.assessmentVersion)) {
          throw Object.assign(new Error('Attempt không khớp Assessment Version đã phân phối'), { status: 409 });
        }
        if (relationId(assignment.assessmentSession) !== Number(session.id)
          || relationId(assignment.sessionCandidate) !== Number(candidate.id)) {
          throw Object.assign(new Error('Attempt không thuộc đúng Candidate và phiên thi'), { status: 409 });
        }
      }
    }

    const assignment = await loadAssignment(candidate.id, tenantId);
    if (!assignment?.id) throw Object.assign(new Error('Chưa có đề được phân phối'), { status: 409 });
    const assignmentStatus = String(assignment.assignmentStatus || '').toLowerCase();
    if (examMode === 'official' && assignmentStatus !== 'confirmed') {
      throw Object.assign(new Error('Phân phối đề chưa được xác nhận'), { status: 409 });
    }
    if (examMode === 'practice' && !['provisional', 'confirmed'].includes(assignmentStatus || 'provisional')) {
      throw Object.assign(new Error('Assignment đề thi không hợp lệ'), { status: 409 });
    }
    if (relationId(assignment.assessmentSession) !== Number(session.id)) {
      throw Object.assign(new Error('Assignment không thuộc phiên thi hiện tại'), { status: 409 });
    }

    const form = await strapi.db.query(FORM_UID).findOne({
      where: mergeTenantWhere({ id: relationId(assignment.sessionExamForm), assessmentSession: session.id }, tenantId),
      populate: ['assessment', 'assessmentVersion'],
      transacting: trx,
    } as any);
    if (!form?.id) throw Object.assign(new Error('Đề được phân phối không tồn tại'), { status: 409 });
    let candidateSnapshot: any = null;
    let scoringSnapshot: any = null;

    if (examMode === 'official') {
      if (String(form.status).toLowerCase() !== 'locked') throw Object.assign(new Error('Bộ đề chưa được chốt'), { status: 409 });
      if (!form.snapshot || !form.snapshotHash) throw Object.assign(new Error('Snapshot đề không hợp lệ'), { status: 409 });
      const actualHash = createHash('sha256').update(canonicalJson(form.snapshot)).digest('hex');
      if (actualHash !== String(form.snapshotHash)) throw Object.assign(new Error('Snapshot đề không toàn vẹn'), { status: 409 });
      candidateSnapshot = safeCandidateSnapshot(form.snapshot);
      scoringSnapshot = safeScoringSnapshot(form.snapshot);
      if (!scoringSnapshot || !Array.isArray(scoringSnapshot.sections) || scoringSnapshot.sections.length === 0) {
        throw Object.assign(new Error('Scoring snapshot đề không hợp lệ'), { status: 409 });
      }
    } else {
      const versionId = relationId(form.assessmentVersion);
      if (!versionId) throw Object.assign(new Error('Assessment Version không tồn tại'), { status: 409 });

      const rawVersion = await strapi.db.query(ASSESSMENT_VERSION_UID).findOne({
        where: mergeTenantWhere({ id: versionId }, tenantId),
        populate: {
          assessment: { populate: { subject: { select: ['id', 'documentId', 'code', 'title'] } } },
          tenant: { select: ['id', 'documentId', 'code'] },
        },
        transacting: trx,
      } as any);
      if (!rawVersion?.id || !rawVersion?.assessment?.id) {
        throw Object.assign(new Error('Nội dung đề thi không hợp lệ'), { status: 409 });
      }
      if (relationId(rawVersion.tenant) !== 0
        && relationId(rawVersion.tenant) !== Number(tenantId)) {
        throw Object.assign(new Error('Assessment Version khác tenant'), { status: 403 });
      }
      if (relationId(rawVersion.assessment) !== relationId(form.assessment)) {
        throw Object.assign(new Error('Assessment Version không thuộc đề đã phân phối'), { status: 409 });
      }

      const versionDetail = await getAssessmentVersionDetail(versionId, tenantId);
      if (!versionDetail?.assessment?.id) throw Object.assign(new Error('Nội dung đề thi không hợp lệ'), { status: 409 });
      const versionAssessmentDocumentId = String(versionDetail.assessment.documentId || '');
      const formAssessmentDocumentId = String(form.assessment?.documentId || '');
      if (versionAssessmentDocumentId && formAssessmentDocumentId
        && versionAssessmentDocumentId !== formAssessmentDocumentId) {
        throw Object.assign(new Error('Assessment Version không thuộc đề đã phân phối'), { status: 409 });
      }
      const normalizedVersionDetail = {
        ...versionDetail,
        assessment: {
          ...versionDetail.assessment,
          subject: rawVersion.assessment.subject || null,
        },
      };
      const quality = assessVersionQuality(normalizedVersionDetail, tenantId);
      if (!quality.canUseForExam) {
        throw Object.assign(new Error('Đề thi không đủ điều kiện làm bài'), { status: 409 });
      }
      const snapshots = buildAttemptSnapshots(normalizedVersionDetail);
      candidateSnapshot = snapshots.definitionSnapshot;
      scoringSnapshot = snapshots.scoringSnapshot;

    }

    const unsupportedTypes = new Set<string>();
    for (const section of (Array.isArray(candidateSnapshot?.sections) ? candidateSnapshot.sections : [])) {
      for (const item of (Array.isArray(section?.questions) ? section.questions : [])) {
        const type = String(item?.question?.type || '').trim();
        if (!supportedQuestionType(type)) unsupportedTypes.add(type || 'unknown');
      }
    }
    if (unsupportedTypes.size) {
      throw Object.assign(new Error(`Loại câu hỏi chưa được hỗ trợ: ${Array.from(unsupportedTypes).join(', ')}`), { status: 409 });
    }
    if (!candidateSnapshot || !Array.isArray(candidateSnapshot.sections) || candidateSnapshot.sections.length === 0) {
      throw Object.assign(new Error('Nội dung đề không thể hiển thị'), { status: 409 });
    }

    if (examMode === 'practice') {
      candidateSnapshot = {
        ...candidateSnapshot,
        practiceSnapshotHash: createHash('sha256').update(canonicalJson(candidateSnapshot)).digest('hex'),
        practiceSnapshotCreatedAt: now.toISOString(),
      };
    }

    candidateSnapshot = buildAttemptDefinitionSnapshot(candidateSnapshot);

    const durationMinutes = Number(session.durationMinutes || candidateSnapshot.durationMinutes || 0);
    if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) {
      throw Object.assign(new Error('Thời lượng phiên thi không hợp lệ'), { status: 409 });
    }
    const expiresFromDuration = new Date(now.getTime() + durationMinutes * 60 * 1000);
    const expiresAt = session.endAt
      ? new Date(Math.min(expiresFromDuration.getTime(), new Date(session.endAt).getTime()))
      : expiresFromDuration;

    const existingExamAttempts = examMode === 'official'
      ? await strapi.db.query(ATTEMPT_UID).findMany({
          where: mergeTenantWhere({
            sourceType: 'exam',
            sourceRef: { $contains: sourceRef },
          }, tenantId),
          select: ['id'],
          transacting: trx,
        } as any)
      : [];
    const retryGrant = pendingRetryGrant;
    const attemptSequence = existingExamAttempts.length + 1;
    const attemptKey = retryGrant?.grantKey || randomUUID();
    const attemptSourceRef = `${sourceRef}:attempt:${examMode}:${attemptKey}`;
    const code = `EXAM-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
    const created = await strapi.db.query(ATTEMPT_UID).create({
      data: {
        code,
        assessment: relationId(form.assessment),
        assessmentVersion: relationId(form.assessmentVersion),
        status: 'in_progress',
        startedAt: now,
        expiresAt,
        user: user.id,
        learner: learner.id,
        candidateNameSnapshot: learner.fullName || learner.code || null,
        sourceType: 'exam',
        sourceRef: attemptSourceRef,
        examMode,
        examAttemptSequence: attemptSequence,
        retryGrant: retryGrant?.id || null,
        definitionSnapshot: candidateSnapshot,
        scoringSnapshot,
        progressState: null,
        tenant: tenantId,
      },
      transacting: trx,
    } as any);
    createdAttemptId = Number(created?.id || 0);
    if (retryGrant?.id && createdAttemptId) {
      await strapi.db.query(RETRY_GRANT_UID).update({
        where: { id: retryGrant.id },
        data: {
          status: 'used',
          usedAt: now.toISOString(),
          usedAttempt: createdAttemptId,
        },
        transacting: trx,
      } as any);
    }
  });

  if (!createdAttemptId) throw Object.assign(new Error('Không thể tạo lượt thi'), { status: 500 });
  const attempt = await strapi.db.query(ATTEMPT_UID).findOne({
    where: mergeTenantWhere({ id: createdAttemptId }, tenantId),
    select: ['id', 'documentId', 'status', 'startedAt', 'expiresAt'],
  });
  return {
    data: {
      attempt,
      session: {
        id: session.id,
        documentId: session.documentId || null,
        code: session.code || '',
        name: session.name || '',
      },
      deadlineAt: attempt?.expiresAt || null,
    },
  };
}
