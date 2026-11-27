import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import XLSX from 'xlsx';
import { mergeTenantWhere, resolveCurrentTenantId, toText, whereByParam } from '../../../utils/tenant-scope';

const ASSESSMENT_SESSION_UID = 'api::assessment-session.assessment-session';
const ASSESSMENT_SESSION_CANDIDATE_UID = 'api::assessment-session-candidate.assessment-session-candidate';
const ASSESSMENT_ATTEMPT_UID = 'api::assessment-attempt.assessment-attempt';
const SESSION_EXAM_FORM_UID = 'api::session-exam-form.session-exam-form';
const SESSION_EXAM_ASSIGNMENT_UID = 'api::session-exam-assignment.session-exam-assignment';
const LEARNER_UID = 'api::learner.learner';
const USER_UID = 'plugin::users-permissions.user';
const USER_TENANT_UID = 'api::user-tenant.user-tenant';

const PREVIEW_TTL_MS = 10 * 60 * 1000;

type ImportAction = 'CREATE' | 'SKIP' | 'WARNING' | 'ERROR';

type ImportInputRow = {
  rowNumber: number;
  sessionCode: string;
  studentCode: string;
  inputFullName: string;
};

type ImportPreviewRow = {
  rowKey: string;
  rowNumber: number;
  sessionCode: string;
  sessionName: string | null;
  studentCode: string;
  inputFullName: string;
  learnerFullName: string | null;
  learnerDateOfBirth: string | null;
  nameMatched: boolean | null;
  action: ImportAction;
  errors: string[];
  warnings: string[];
  message?: string;
};

type PreviewPayload = {
  token: string;
  tenantId: number | string;
  createdAt: number;
  rows: Array<ImportInputRow & { errors?: string[] }>;
};

const PREVIEW_CACHE = new Map<string, PreviewPayload>();

function cleanupPreviewCache() {
  const now = Date.now();
  for (const [token, payload] of PREVIEW_CACHE.entries()) {
    if (now - payload.createdAt > PREVIEW_TTL_MS) {
      PREVIEW_CACHE.delete(token);
    }
  }
}

function makeRowKey(row: Pick<ImportInputRow, 'rowNumber' | 'sessionCode' | 'studentCode'>) {
  return crypto
    .createHash('sha256')
    .update(`${row.rowNumber}|${row.sessionCode.toLowerCase()}|${row.studentCode.toLowerCase()}`)
    .digest('hex')
    .slice(0, 24);
}

function parsePage(value: unknown, fallback: number, max: number) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return Math.min(max, parsed);
}

async function resolveAuthUser(ctx: any) {
  const stateUser = ctx.state?.user;
  if (stateUser?.id) return stateUser;

  const authHeader = ctx.request?.headers?.authorization || ctx.request?.header?.authorization || '';
  const token = typeof authHeader === 'string' && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return null;

  try {
    const jwtService = strapi.plugin('users-permissions')?.service('jwt');
    if (!jwtService) return null;
    const decoded = await jwtService.verify(token);
    if (!decoded?.id) return null;
    return strapi.db.query(USER_UID).findOne({
      where: { id: decoded.id },
      select: ['id', 'email', 'blocked'],
    });
  } catch {
    return null;
  }
}

async function requireAuthenticatedUser(ctx: any) {
  const authUser = await resolveAuthUser(ctx);
  if (!authUser?.id || authUser.blocked) {
    ctx.unauthorized('Unauthorized');
    return null;
  }
  return authUser;
}

async function ensureUserTenantAccess(userId: number, tenantId: number | string, ctx: any) {
  const membership = await strapi.db.query(USER_TENANT_UID).findOne({
    where: {
      user: userId,
      tenant: tenantId,
      userTenantStatus: 'active',
    },
    select: ['id'],
  });
  if (!membership?.id) {
    ctx.forbidden('You do not have access to this tenant');
    return false;
  }
  return true;
}

function normalizeSpacing(value: string) {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeNameForCompare(value: unknown) {
  return normalizeSpacing(toText(value).normalize('NFC')).toLocaleLowerCase('vi-VN');
}

function parseImportCell(value: unknown) {
  const text = toText(value);
  return normalizeSpacing(text);
}

function parseImportRow(row: Record<string, unknown>, rowNumber: number): ImportInputRow & { errors: string[] } {
  const sessionCode = parseImportCell(row.sessionCode ?? row['session_code'] ?? row['mã phiên thi'] ?? row['ma phien thi']);
  const studentCode = parseImportCell(row.studentCode ?? row['student_code'] ?? row['mã sinh viên'] ?? row['ma sinh vien'] ?? row.learnerCode ?? row['learner_code']);
  const inputFullName = parseImportCell(row.fullName ?? row['full_name'] ?? row['họ và tên'] ?? row['họ tên'] ?? row['ho va ten'] ?? row['ho ten']);

  const errors: string[] = [];
  if (!sessionCode) errors.push('Thiếu mã phiên thi (sessionCode)');
  if (!studentCode) errors.push('Thiếu mã sinh viên (studentCode)');
  if (!inputFullName) errors.push('Thiếu họ và tên (fullName)');

  return {
    rowNumber,
    sessionCode,
    studentCode,
    inputFullName,
    errors,
  };
}

function ensureSessionMutable(session: any) {
  const status = String(session?.status || '').toLowerCase();
  if (!['draft', 'ready'].includes(status)) {
    throw new Error('Phiên thi không cho phép ghi danh thí sinh ở trạng thái hiện tại');
  }
}

async function getSessionOrThrow(sessionRef: unknown, tenantId: number | string) {
  const where = whereByParam(sessionRef);
  if (!where) throw new Error('Session reference is required');
  const session = await strapi.db.query(ASSESSMENT_SESSION_UID).findOne({
    where: mergeTenantWhere(where, tenantId),
    populate: ['tenant', 'assessmentVersion'],
  });
  if (!session?.id) {
    throw new Error('Assessment session not found');
  }
  return session;
}

async function readWorkbookRows(file: any) {
  const filePath = file?.filepath || file?.path;
  if (!filePath) throw new Error('Import file is missing');
  const buffer = await fs.readFile(filePath);
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames?.[0];
  if (!firstSheetName) throw new Error('Workbook không có sheet dữ liệu');
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheetName], {
    defval: '',
    raw: false,
  });
}

function buildSessionSummary(rows: ImportPreviewRow[]) {
  const summaryMap = new Map<string, any>();
  for (const row of rows) {
    const key = row.sessionCode || 'UNKNOWN';
    const current = summaryMap.get(key) || {
      sessionCode: key,
      sessionName: row.sessionName || null,
      total: 0,
      create: 0,
      skip: 0,
      warning: 0,
      error: 0,
    };
    current.total += 1;
    if (row.action === 'CREATE') current.create += 1;
    else if (row.action === 'SKIP') current.skip += 1;
    else if (row.action === 'WARNING') current.warning += 1;
    else current.error += 1;
    if (!current.sessionName && row.sessionName) current.sessionName = row.sessionName;
    summaryMap.set(key, current);
  }
  return Array.from(summaryMap.values()).sort((a, b) => String(a.sessionCode).localeCompare(String(b.sessionCode), 'vi'));
}

async function findSessionsByCodes(sessionCodes: string[], tenantId: number | string) {
  if (sessionCodes.length === 0) return [];
  const where = {
    $or: sessionCodes.map((code) => ({ code: { $eqi: code } })),
  };
  return strapi.db.query(ASSESSMENT_SESSION_UID).findMany({
    where: mergeTenantWhere(where, tenantId),
    select: ['id', 'documentId', 'code', 'name', 'status', 'startAt', 'endAt'],
  });
}

async function findLearnersByCodes(studentCodes: string[], tenantId: number | string) {
  if (studentCodes.length === 0) return [];
  const where = {
    $or: studentCodes.map((code) => ({ code: { $eqi: code } })),
  };
  return strapi.db.query(LEARNER_UID).findMany({
    where: mergeTenantWhere(where, tenantId),
    select: ['id', 'documentId', 'code', 'fullName', 'dateOfBirth'],
  });
}

async function findExistingEnrollments(sessionIds: number[], learnerIds: number[], tenantId: number | string) {
  if (sessionIds.length === 0 || learnerIds.length === 0) return [];
  return strapi.db.query(ASSESSMENT_SESSION_CANDIDATE_UID).findMany({
    where: mergeTenantWhere({
      assessmentSession: { id: { $in: sessionIds } },
      learner: { id: { $in: learnerIds } },
    }, tenantId),
    populate: {
      assessmentSession: { select: ['id', 'code'] },
      learner: { select: ['id', 'code'] },
    },
    select: ['id'],
  });
}

async function evaluateImportRows(inputRows: Array<ImportInputRow & { errors?: string[] }>, tenantId: number | string) {
  const sessionCodeSet = new Set<string>();
  const studentCodeSet = new Set<string>();
  for (const row of inputRows) {
    if (row.sessionCode) sessionCodeSet.add(row.sessionCode);
    if (row.studentCode) studentCodeSet.add(row.studentCode);
  }

  const [sessions, learners] = await Promise.all([
    findSessionsByCodes(Array.from(sessionCodeSet), tenantId),
    findLearnersByCodes(Array.from(studentCodeSet), tenantId),
  ]);

  const sessionByCode = new Map<string, any>();
  for (const session of sessions || []) {
    const key = toText(session?.code).toLocaleLowerCase('vi-VN');
    if (key && !sessionByCode.has(key)) sessionByCode.set(key, session);
  }

  const learnerByCode = new Map<string, any>();
  for (const learner of learners || []) {
    const key = toText(learner?.code).toLocaleLowerCase('vi-VN');
    if (key && !learnerByCode.has(key)) learnerByCode.set(key, learner);
  }

  const sessionIds = Array.from(new Set((sessions || []).map((row: any) => Number(row.id)).filter((id: number) => id > 0)));
  const learnerIds = Array.from(new Set((learners || []).map((row: any) => Number(row.id)).filter((id: number) => id > 0)));
  const enrollments = await findExistingEnrollments(sessionIds, learnerIds, tenantId);
  const enrollmentKeys = new Set(
    (enrollments || []).map((row: any) => `${Number(row?.assessmentSession?.id || 0)}:${Number(row?.learner?.id || 0)}`),
  );

  const seenFileKeys = new Set<string>();
  const resultRows: ImportPreviewRow[] = [];
  for (const baseRow of inputRows) {
    const rowKey = makeRowKey(baseRow);
    const row: ImportPreviewRow = {
      rowKey,
      rowNumber: baseRow.rowNumber,
      sessionCode: baseRow.sessionCode,
      sessionName: null,
      studentCode: baseRow.studentCode,
      inputFullName: baseRow.inputFullName,
      learnerFullName: null,
      learnerDateOfBirth: null,
      nameMatched: null,
      action: 'CREATE',
      errors: Array.isArray(baseRow.errors) ? [...baseRow.errors] : [],
      warnings: [],
    };

    const fileKey = `${row.sessionCode.toLocaleLowerCase('vi-VN')}::${row.studentCode.toLocaleLowerCase('vi-VN')}`;
    if (seenFileKeys.has(fileKey)) {
      row.errors.push('Trùng sessionCode + studentCode trong file import');
    } else {
      seenFileKeys.add(fileKey);
    }

    const session = sessionByCode.get(toText(row.sessionCode).toLocaleLowerCase('vi-VN'));
    if (!session?.id) {
      row.errors.push('Không tìm thấy phiên thi theo sessionCode trong tenant hiện tại');
    } else {
      row.sessionName = toText(session.name) || null;
      try {
        ensureSessionMutable(session);
      } catch (error: any) {
        row.errors.push(error?.message || 'Phiên thi không cho phép ghi danh');
      }
    }

    const learner = learnerByCode.get(toText(row.studentCode).toLocaleLowerCase('vi-VN'));
    if (!learner?.id) {
      row.errors.push('Không tìm thấy Learner theo studentCode trong tenant hiện tại');
    } else {
      row.learnerFullName = toText(learner.fullName) || null;
      row.learnerDateOfBirth = learner.dateOfBirth || null;
      const importNameNormalized = normalizeNameForCompare(row.inputFullName);
      const learnerNameNormalized = normalizeNameForCompare(learner.fullName);
      row.nameMatched = importNameNormalized && learnerNameNormalized
        ? importNameNormalized === learnerNameNormalized
        : null;
      if (row.nameMatched === false) {
        row.warnings.push(`Họ tên không khớp. Excel: "${row.inputFullName}" | Learner: "${toText(learner.fullName)}"`);
      }

      if (session?.id) {
        const enrollmentKey = `${Number(session.id)}:${Number(learner.id)}`;
        if (enrollmentKeys.has(enrollmentKey)) {
          row.action = 'SKIP';
          row.message = 'Learner đã được ghi danh vào phiên thi';
        }
      }
    }

    if (row.errors.length > 0) {
      row.action = 'ERROR';
    } else if (row.action !== 'SKIP' && row.warnings.length > 0) {
      row.action = 'WARNING';
      row.message = 'Cần xác nhận thủ công trước khi ghi danh';
    } else if (row.action !== 'SKIP') {
      row.action = 'CREATE';
      row.message = 'Sẵn sàng ghi danh';
    }

    resultRows.push(row);
  }

  const createCount = resultRows.filter((row) => row.action === 'CREATE').length;
  const skipCount = resultRows.filter((row) => row.action === 'SKIP').length;
  const warningCount = resultRows.filter((row) => row.action === 'WARNING').length;
  const errorCount = resultRows.filter((row) => row.action === 'ERROR').length;

  return {
    rows: resultRows,
    summary: {
      totalRows: resultRows.length,
      validRows: createCount + skipCount + warningCount,
      createCount,
      skipCount,
      warningCount,
      errorCount,
    },
    bySession: buildSessionSummary(resultRows),
  };
}

function mapCandidateRow(row: any) {
  return {
    id: row?.id,
    documentId: row?.documentId || null,
    sessionCode: row?.assessmentSession?.code || '',
    studentCode: row?.studentCode || row?.learner?.code || '',
    fullName: row?.fullName || row?.learner?.fullName || '',
    dateOfBirth: row?.dateOfBirth || row?.learner?.dateOfBirth || null,
    enrollmentStatus: row?.enrollmentStatus || 'enrolled',
    source: row?.source || 'manual',
    enrolledAt: row?.enrolledAt || row?.createdAt || null,
    learner: row?.learner ? {
      id: row.learner.id,
      documentId: row.learner.documentId || null,
      code: row.learner.code || '',
      fullName: row.learner.fullName || '',
      dateOfBirth: row.learner.dateOfBirth || null,
    } : null,
  };
}

function normalizeQueryKeyword(query: any) {
  return toText(query?.q || query?.keyword || query?.search);
}

function buildCandidateWhere(tenantId: number | string, sessionId: number, query: any) {
  const clauses: any[] = [{
    assessmentSession: { id: { $eq: sessionId } },
  }];
  const keyword = normalizeQueryKeyword(query);
  if (keyword) {
    clauses.push({
      $or: [
        { studentCode: { $containsi: keyword } },
        { fullName: { $containsi: keyword } },
        { learner: { code: { $containsi: keyword } } },
        { learner: { fullName: { $containsi: keyword } } },
      ],
    });
  }
  return mergeTenantWhere({ $and: clauses }, tenantId);
}

export async function listSessionCandidates(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const authUser = await requireAuthenticatedUser(ctx);
  if (!authUser?.id) return;
  if (!(await ensureUserTenantAccess(Number(authUser.id), tenantId, ctx))) return;

  const session = await getSessionOrThrow(ctx.params?.id || ctx.params?.sessionId, tenantId);
  const page = parsePage(ctx.query?.page, 1, 10000);
  const pageSize = parsePage(ctx.query?.pageSize, 20, 200);
  const where = buildCandidateWhere(tenantId, Number(session.id), ctx.query || {});
  const [rows, total] = await Promise.all([
    strapi.db.query(ASSESSMENT_SESSION_CANDIDATE_UID).findMany({
      where,
      offset: (page - 1) * pageSize,
      limit: pageSize,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      populate: {
        learner: { select: ['id', 'documentId', 'code', 'fullName', 'dateOfBirth'] },
        assessmentSession: { select: ['id', 'code'] },
      },
    }),
    strapi.db.query(ASSESSMENT_SESSION_CANDIDATE_UID).count({ where }),
  ]);

  return {
    data: (rows || []).map(mapCandidateRow),
    meta: {
      pagination: {
        page,
        pageSize,
        total,
        pageCount: Math.max(1, Math.ceil(total / pageSize)),
      },
      summary: {
        totalCandidates: total,
      },
    },
  };
}

export async function lookupLearnerForSessionCandidate(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const authUser = await requireAuthenticatedUser(ctx);
  if (!authUser?.id) return;
  if (!(await ensureUserTenantAccess(Number(authUser.id), tenantId, ctx))) return;

  const session = await getSessionOrThrow(ctx.params?.id || ctx.params?.sessionId, tenantId);
  ensureSessionMutable(session);

  const studentCode = normalizeSpacing(toText(ctx.query?.studentCode));
  if (!studentCode) return ctx.badRequest('studentCode is required');

  const learner = await strapi.db.query(LEARNER_UID).findOne({
    where: mergeTenantWhere({ code: { $eqi: studentCode } }, tenantId),
    select: ['id', 'documentId', 'code', 'fullName', 'dateOfBirth', 'learnerStatus'],
  });
  if (!learner?.id) {
    return ctx.badRequest('Không tìm thấy Learner. Vui lòng tạo Learner tại Learner Management trước khi ghi danh.');
  }

  const existed = await strapi.db.query(ASSESSMENT_SESSION_CANDIDATE_UID).findOne({
    where: mergeTenantWhere({
      assessmentSession: { id: { $eq: Number(session.id) } },
      learner: { id: { $eq: Number(learner.id) } },
    }, tenantId),
    select: ['id'],
  });

  ctx.body = {
    data: {
      learner: {
        id: learner.id,
        documentId: learner.documentId || null,
        code: learner.code || '',
        fullName: learner.fullName || '',
        dateOfBirth: learner.dateOfBirth || null,
        learnerStatus: learner.learnerStatus || null,
      },
      alreadyEnrolled: Boolean(existed?.id),
    },
  };
}

export async function downloadSessionCandidateTemplate(ctx: any) {
  const authUser = await requireAuthenticatedUser(ctx);
  if (!authUser?.id) return;

  const workbook = XLSX.utils.book_new();
  const rows = [
    { sessionCode: 'PT003', studentCode: '000123', fullName: 'Nguyễn Văn A' },
    { sessionCode: 'PT004', studentCode: '000456', fullName: 'Trần Thị B' },
  ];
  const sheet = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, sheet, 'Candidates');
  ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  ctx.set('Content-Disposition', 'attachment; filename="assessment-session-candidates-template.xlsx"');
  ctx.body = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
}

export async function previewSessionCandidateImport(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const authUser = await requireAuthenticatedUser(ctx);
  if (!authUser?.id) return;
  if (!(await ensureUserTenantAccess(Number(authUser.id), tenantId, ctx))) return;

  const file = ctx.request?.files?.file;
  if (!file) return ctx.badRequest('file is required');

  const rawRows = await readWorkbookRows(file);
  const inputRows = rawRows.map((item, index) => parseImportRow(item || {}, index + 2));
  const result = await evaluateImportRows(inputRows, tenantId);

  const token = crypto.randomBytes(16).toString('hex');
  cleanupPreviewCache();
  PREVIEW_CACHE.set(token, {
    token,
    tenantId,
    createdAt: Date.now(),
    rows: inputRows,
  });

  ctx.body = {
    data: {
      previewToken: token,
      expiresInSeconds: Math.floor(PREVIEW_TTL_MS / 1000),
      strictMode: true,
      ...result.summary,
      bySession: result.bySession,
      rows: result.rows,
    },
  };
}

async function lockCandidateKey(sessionId: number, learnerId: number, transacting: any) {
  const lockSeed = `${sessionId}:${learnerId}`;
  const lockHash = crypto.createHash('sha256').update(lockSeed).digest('hex').slice(0, 15);
  const lockKey = Number.parseInt(lockHash, 16);
  await strapi.db.connection.raw('SELECT pg_advisory_xact_lock(?)', [lockKey]).transacting(transacting);
}

async function createEnrollment({
  tenantId,
  session,
  learner,
  source,
  row,
}: {
  tenantId: number | string;
  session: any;
  learner: any;
  source: 'manual' | 'excel_import';
  row?: ImportPreviewRow;
}) {
  return strapi.db.transaction(async ({ trx }: any) => {
    await lockCandidateKey(Number(session.id), Number(learner.id), trx);

    const existed = await (strapi.db.query(ASSESSMENT_SESSION_CANDIDATE_UID) as any).findOne({
      where: mergeTenantWhere({
        assessmentSession: { id: { $eq: Number(session.id) } },
        learner: { id: { $eq: Number(learner.id) } },
      }, tenantId),
      select: ['id'],
      transacting: trx,
    });
    if (existed?.id) {
      return { created: false, id: existed.id };
    }

    const created = await (strapi.db.query(ASSESSMENT_SESSION_CANDIDATE_UID) as any).create({
      data: {
        tenant: tenantId,
        assessmentSession: session.id,
        learner: learner.id,
        studentCode: learner.code,
        fullName: learner.fullName,
        dateOfBirth: learner.dateOfBirth || null,
        enrollmentStatus: 'enrolled',
        source,
        enrolledAt: new Date(),
        metadata: row ? {
          importInputFullName: row.inputFullName,
          learnerFullNameAtImport: learner.fullName,
          warningConfirmed: row.action === 'WARNING',
        } : null,
      },
      transacting: trx,
    });
    return { created: true, id: created.id };
  });
}

function parseConfirmedWarningKeys(payload: any): Set<string> {
  const values = Array.isArray(payload?.confirmedWarningKeys) ? payload.confirmedWarningKeys : [];
  return new Set(values.map((item) => toText(item)).filter(Boolean));
}

export async function confirmSessionCandidateImport(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const authUser = await requireAuthenticatedUser(ctx);
  if (!authUser?.id) return;
  if (!(await ensureUserTenantAccess(Number(authUser.id), tenantId, ctx))) return;

  cleanupPreviewCache();
  const payload = ctx.request?.body?.data && typeof ctx.request.body.data === 'object'
    ? ctx.request.body.data
    : (ctx.request?.body || {});
  const previewToken = toText(payload?.previewToken);
  if (!previewToken) return ctx.badRequest('previewToken is required');

  const preview = PREVIEW_CACHE.get(previewToken);
  if (!preview) return ctx.badRequest('previewToken is invalid or expired');
  if (String(preview.tenantId) !== String(tenantId)) {
    return ctx.badRequest('previewToken does not belong to current tenant');
  }
  if (Date.now() - preview.createdAt > PREVIEW_TTL_MS) {
    PREVIEW_CACHE.delete(previewToken);
    return ctx.badRequest('previewToken is expired');
  }

  const revalidated = await evaluateImportRows(preview.rows, tenantId);
  const hasErrors = revalidated.rows.some((row) => row.action === 'ERROR');
  if (hasErrors) {
    return ctx.badRequest('Preview has errors. Please fix data and preview again.');
  }

  const confirmedWarningKeys = parseConfirmedWarningKeys(payload);
  const unconfirmedWarnings = revalidated.rows.filter((row) => row.action === 'WARNING' && !confirmedWarningKeys.has(row.rowKey));
  if (unconfirmedWarnings.length > 0) {
    return ctx.badRequest('Có dòng WARNING chưa được xác nhận.');
  }

  const sessions = await findSessionsByCodes(
    Array.from(new Set(revalidated.rows.map((row) => row.sessionCode).filter(Boolean))),
    tenantId,
  );
  const learners = await findLearnersByCodes(
    Array.from(new Set(revalidated.rows.map((row) => row.studentCode).filter(Boolean))),
    tenantId,
  );
  const sessionByCode = new Map<string, any>();
  for (const session of sessions || []) {
    const key = toText(session?.code).toLocaleLowerCase('vi-VN');
    if (key) sessionByCode.set(key, session);
  }
  const learnerByCode = new Map<string, any>();
  for (const learner of learners || []) {
    const key = toText(learner?.code).toLocaleLowerCase('vi-VN');
    if (key) learnerByCode.set(key, learner);
  }

  const created: any[] = [];
  const skipped: any[] = [];
  const errors: any[] = [];
  const warnings: any[] = [];

  for (const row of revalidated.rows) {
    if (row.action === 'SKIP') {
      skipped.push({
        rowKey: row.rowKey,
        rowNumber: row.rowNumber,
        sessionCode: row.sessionCode,
        studentCode: row.studentCode,
        message: row.message || 'Learner đã tồn tại trong phiên thi',
      });
      continue;
    }

    if (row.action === 'WARNING' && !confirmedWarningKeys.has(row.rowKey)) {
      errors.push({
        rowKey: row.rowKey,
        rowNumber: row.rowNumber,
        sessionCode: row.sessionCode,
        studentCode: row.studentCode,
        message: 'Dòng WARNING chưa được xác nhận',
      });
      continue;
    }

    const session = sessionByCode.get(toText(row.sessionCode).toLocaleLowerCase('vi-VN'));
    const learner = learnerByCode.get(toText(row.studentCode).toLocaleLowerCase('vi-VN'));
    if (!session?.id || !learner?.id) {
      errors.push({
        rowKey: row.rowKey,
        rowNumber: row.rowNumber,
        sessionCode: row.sessionCode,
        studentCode: row.studentCode,
        message: 'Dữ liệu đã thay đổi sau preview. Vui lòng preview lại.',
      });
      continue;
    }

    try {
      const createdResult = await createEnrollment({
        tenantId,
        session,
        learner,
        source: 'excel_import',
        row,
      });
      if (createdResult.created) {
        created.push({
          rowKey: row.rowKey,
          rowNumber: row.rowNumber,
          sessionCode: row.sessionCode,
          sessionName: row.sessionName,
          studentCode: row.studentCode,
          learnerFullName: learner.fullName || row.learnerFullName || '',
          message: row.action === 'WARNING' ? 'Đã ghi danh (đã xác nhận WARNING).' : 'Đã ghi danh.',
        });
        if (row.action === 'WARNING') {
          warnings.push({
            rowKey: row.rowKey,
            rowNumber: row.rowNumber,
            sessionCode: row.sessionCode,
            studentCode: row.studentCode,
            message: 'Đã ghi danh dòng WARNING đã được xác nhận.',
          });
        }
      } else {
        skipped.push({
          rowKey: row.rowKey,
          rowNumber: row.rowNumber,
          sessionCode: row.sessionCode,
          studentCode: row.studentCode,
          message: 'Learner đã tồn tại trong phiên thi',
        });
      }
    } catch (error: any) {
      errors.push({
        rowKey: row.rowKey,
        rowNumber: row.rowNumber,
        sessionCode: row.sessionCode,
        studentCode: row.studentCode,
        message: error?.message || 'Ghi danh thất bại',
      });
    }
  }

  PREVIEW_CACHE.delete(previewToken);

  ctx.body = {
    data: {
      strictMode: true,
      summary: {
        totalRows: revalidated.rows.length,
        createdCount: created.length,
        skippedCount: skipped.length,
        warningConfirmedCount: warnings.length,
        errorCount: errors.length,
      },
      created,
      skipped,
      warnings,
      errors,
      bySession: buildSessionSummary(revalidated.rows),
    },
  };
}

export async function addSessionCandidateManual(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const authUser = await requireAuthenticatedUser(ctx);
  if (!authUser?.id) return;
  if (!(await ensureUserTenantAccess(Number(authUser.id), tenantId, ctx))) return;

  const session = await getSessionOrThrow(ctx.params?.id || ctx.params?.sessionId, tenantId);
  ensureSessionMutable(session);

  const payload = ctx.request?.body?.data && typeof ctx.request.body.data === 'object'
    ? ctx.request.body.data
    : (ctx.request?.body || {});
  const studentCode = normalizeSpacing(toText(payload.studentCode));
  if (!studentCode) return ctx.badRequest('studentCode is required');

  const learner = await strapi.db.query(LEARNER_UID).findOne({
    where: mergeTenantWhere({ code: { $eqi: studentCode } }, tenantId),
    select: ['id', 'documentId', 'code', 'fullName', 'dateOfBirth', 'learnerStatus'],
  });
  if (!learner?.id) {
    return ctx.badRequest('Không tìm thấy Learner. Vui lòng tạo Learner tại Learner Management trước khi ghi danh.');
  }

  try {
    const result = await createEnrollment({
      tenantId,
      session,
      learner,
      source: 'manual',
    });
    if (!result.created) {
      return ctx.badRequest('Learner đã được ghi danh trong phiên thi');
    }
    ctx.body = {
      data: {
        id: result.id,
        learner: {
          id: learner.id,
          documentId: learner.documentId || null,
          code: learner.code || '',
          fullName: learner.fullName || '',
          dateOfBirth: learner.dateOfBirth || null,
          learnerStatus: learner.learnerStatus || null,
        },
      },
    };
  } catch (error: any) {
    return ctx.badRequest(error?.message || 'Không thể thêm thí sinh');
  }
}

async function buildSessionVersionIds(session: any, tenantId: number | string) {
  const ids = new Set<number>();
  if (session?.assessmentVersion?.id) ids.add(Number(session.assessmentVersion.id));
  const forms = await strapi.db.query(SESSION_EXAM_FORM_UID).findMany({
    where: mergeTenantWhere({
      assessmentSession: { id: { $eq: Number(session.id) } },
    }, tenantId),
    populate: {
      assessmentVersion: { select: ['id'] },
    },
  });
  for (const form of forms || []) {
    const id = Number(form?.assessmentVersion?.id || 0);
    if (id > 0) ids.add(id);
  }
  return Array.from(ids);
}

async function hasExamAttemptForSessionLearner(session: any, learnerId: number, tenantId: number | string) {
  const refTokens = Array.from(new Set([
    toText(session?.code),
    toText(session?.documentId),
    `assessment-session:${String(session?.id || '')}`,
    `session:${String(session?.id || '')}`,
  ].filter(Boolean)));

  const whereClauses: any[] = [];
  if (refTokens.length > 0) {
    whereClauses.push({
      $or: refTokens.map((token) => ({ sourceRef: { $containsi: token } })),
    });
  }

  const versionIds = await buildSessionVersionIds(session, tenantId);
  const hasSessionWindow = Boolean(session?.startAt && session?.endAt);
  if (versionIds.length > 0 && hasSessionWindow) {
    const start = new Date(session.startAt);
    const end = new Date(session.endAt);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      start.setHours(start.getHours() - 24);
      end.setHours(end.getHours() + 24);
      whereClauses.push({
        $and: [
          { assessmentVersion: { id: { $in: versionIds } } },
          { startedAt: { $gte: start.toISOString() } },
          { startedAt: { $lte: end.toISOString() } },
        ],
      });
    }
  }

  if (whereClauses.length === 0) return false;

  const count = await strapi.db.query(ASSESSMENT_ATTEMPT_UID).count({
    where: mergeTenantWhere({
      learner: { id: { $eq: learnerId } },
      sourceType: { $eq: 'exam' },
      $or: whereClauses,
    }, tenantId),
  });
  return count > 0;
}

export async function removeSessionCandidate(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const authUser = await requireAuthenticatedUser(ctx);
  if (!authUser?.id) return;
  if (!(await ensureUserTenantAccess(Number(authUser.id), tenantId, ctx))) return;

  const session = await getSessionOrThrow(ctx.params?.id || ctx.params?.sessionId, tenantId);
  ensureSessionMutable(session);
  const candidateWhere = whereByParam(ctx.params?.candidateId || ctx.params?.candidateRef);
  if (!candidateWhere) return ctx.badRequest('candidateId is required');

  const candidate = await strapi.db.query(ASSESSMENT_SESSION_CANDIDATE_UID).findOne({
    where: mergeTenantWhere({
      ...candidateWhere,
      assessmentSession: { id: { $eq: Number(session.id) } },
    }, tenantId),
    populate: {
      learner: { select: ['id', 'code'] },
    },
  });
  if (!candidate?.id) return ctx.notFound('Candidate not found');

  const hasAssignment = await strapi.db.query(SESSION_EXAM_ASSIGNMENT_UID).findOne({
    where: mergeTenantWhere({
      sessionCandidate: { id: { $eq: Number(candidate.id) } },
      assessmentSession: { id: { $eq: Number(session.id) } },
    }, tenantId),
    select: ['id'],
  });
  if (hasAssignment?.id) {
    return ctx.badRequest('Không thể gỡ thí sinh vì đã được phân phối đề chính thức');
  }

  const learnerId = Number(candidate?.learner?.id || 0);
  if (learnerId > 0) {
    const hasAttempt = await hasExamAttemptForSessionLearner(session, learnerId, tenantId);
    if (hasAttempt) {
      return ctx.badRequest('Không thể gỡ thí sinh vì đã phát sinh lượt thi hoặc kết quả trong phiên thi này');
    }
  }

  await strapi.db.query(ASSESSMENT_SESSION_CANDIDATE_UID).delete({
    where: { id: candidate.id },
  });

  ctx.body = { data: { id: candidate.id, deleted: true } };
}
