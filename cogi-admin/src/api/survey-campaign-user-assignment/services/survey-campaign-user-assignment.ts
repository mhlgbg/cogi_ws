import { listTenantUsers } from '../../admin/services/manage-tenant-users';
import { getSurveyCampaignDetail } from '../../survey-campaign/services/survey-campaign';
import { mergeTenantSoftDeleteWhere } from '../../../utils/soft-delete';
import { extractRelationRef, mergeTenantWhere, normalizeSortInput, toPositiveInt, toText, whereByParam } from '../../../utils/tenant-scope';

const ASSIGNMENT_UID = 'api::survey-campaign-user-assignment.survey-campaign-user-assignment' as any;
const SURVEY_CAMPAIGN_UID = 'api::survey-campaign.survey-campaign' as any;
const USER_TENANT_UID = 'api::user-tenant.user-tenant' as any;
const SURVEY_ASSIGNMENT_UID = 'api::survey-assignment.survey-assignment' as any;
const SURVEY_RESPONSE_UID = 'api::survey-response.survey-response' as any;

type HttpErrorDetails = Record<string, unknown> | Array<Record<string, unknown>> | null;
type GenericRecord = Record<string, unknown>;
type AuthUser = { id: number } | null;

export class SurveyCampaignUserAssignmentError extends Error {
	status: number;
	code?: string | null;
	details?: HttpErrorDetails;

	constructor(status: number, message: string, code?: string | null, details?: HttpErrorDetails) {
		super(message);
		this.status = status;
		this.code = code || null;
		this.details = typeof details === 'undefined' ? null : details;
	}
}

function httpError(status: number, message: string, code?: string, details?: HttpErrorDetails): never {
	throw new SurveyCampaignUserAssignmentError(status, message, code, details);
}

function ensureNoUnknownFields(payload: GenericRecord, allowedFields: string[]) {
	const allowed = new Set(allowedFields);
	const unknown = Object.keys(payload || {}).filter((key) => !allowed.has(key));
	if (unknown.length > 0) {
		httpError(400, 'payload contains unknown fields', 'UNKNOWN_FIELDS', { fields: unknown });
	}
}

function ensureNoUnknownWriteFields(payload: GenericRecord) {
	ensureNoUnknownFields(payload, ['campaign', 'user', 'assignmentStatus', 'assignedAt', 'note']);
	if (Object.prototype.hasOwnProperty.call(payload, 'tenant')) {
		httpError(400, 'tenant is managed by tenant context', 'TENANT_CONTEXT_ONLY');
	}
	if (Object.prototype.hasOwnProperty.call(payload, 'assignedBy')) {
		httpError(400, 'assignedBy is server-managed', 'SERVER_MANAGED_FIELDS');
	}
}

function normalizeOptionalText(value: unknown, maxLength?: number): string | null {
	const text = toText(value);
	if (!text) return null;
	if (maxLength && text.length > maxLength) {
		httpError(400, `Text exceeds max length ${maxLength}`, 'INVALID_TEXT_LENGTH');
	}
	return text;
}

function normalizeAssignmentStatus(value: unknown): 'active' | 'inactive' {
	const text = toText(value).toLowerCase();
	if (text === 'inactive') return 'inactive';
	return 'active';
}

function normalizeDateTime(value: unknown, fieldName: string): string | null {
	const text = toText(value);
	if (!text) return null;
	const date = new Date(text);
	if (Number.isNaN(date.getTime())) {
		httpError(400, `${fieldName} is invalid`, 'INVALID_DATETIME', { field: fieldName });
	}
	return date.toISOString();
}

function mapUser(user: any) {
	if (!user?.id) return null;
	return {
		id: Number(user.id),
		documentId: toText(user.documentId) || null,
		username: toText(user.username) || null,
		email: toText(user.email) || null,
		fullName: toText(user.fullName) || null,
	};
}

function mapCampaign(campaign: any) {
	if (!campaign?.id) return null;
	return {
		id: Number(campaign.id),
		name: toText(campaign.name) || null,
		campaignStatus: toText(campaign.campaignStatus) || null,
		academicYear: toText(campaign.academicYear) || null,
		semester: toText(campaign.semester) || null,
	};
}

function mapAssignmentRow(row: any) {
	return {
		id: Number(row?.id || 0),
		documentId: row?.documentId || null,
		assignmentStatus: toText(row?.assignmentStatus).toLowerCase() || 'active',
		assignedAt: row?.assignedAt || null,
		note: normalizeOptionalText(row?.note),
		campaign: mapCampaign(row?.campaign),
		user: mapUser(row?.user),
		assignedBy: mapUser(row?.assignedBy),
		createdAt: row?.createdAt || null,
		updatedAt: row?.updatedAt || null,
	};
}

function buildListWhere(query: Record<string, unknown>) {
	const clauses: Array<Record<string, unknown>> = [];
	const keyword = toText(query.search ?? query.q);
	const campaign = extractRelationRef(query.campaign);
	const user = extractRelationRef(query.user);
	const assignmentStatus = toText(query.assignmentStatus ?? query.status).toLowerCase();
	const activeOnly = toText(query.activeOnly).toLowerCase();

	if (keyword) {
		clauses.push({
			$or: [
				{ note: { $containsi: keyword } },
				{ campaign: { name: { $containsi: keyword } } },
				{ user: { username: { $containsi: keyword } } },
				{ user: { email: { $containsi: keyword } } },
				{ user: { fullName: { $containsi: keyword } } },
			],
		});
	}

	if (campaign) {
		const campaignWhere = whereByParam(campaign);
		if (campaignWhere?.id) clauses.push({ campaign: { id: { $eq: campaignWhere.id } } });
		if (campaignWhere?.documentId) clauses.push({ campaign: { documentId: { $eq: campaignWhere.documentId } } });
	}
	if (user) {
		const userId = Number(user);
		if (Number.isInteger(userId) && userId > 0) clauses.push({ user: { id: { $eq: userId } } });
	}
	if (assignmentStatus === 'active' || assignmentStatus === 'inactive') clauses.push({ assignmentStatus: { $eq: assignmentStatus } });
	if (activeOnly === 'true') clauses.push({ assignmentStatus: { $eq: 'active' } });

	if (clauses.length === 0) return {};
	if (clauses.length === 1) return clauses[0];
	return { $and: clauses };
}

function resolveOrderBy(query: Record<string, unknown>) {
	const normalizedSort = normalizeSortInput(query?.sort);
	if (normalizedSort.length > 0) {
		const allowed = new Set(['assignmentStatus', 'assignedAt', 'updatedAt', 'createdAt']);
		const safe = normalizedSort
			.map((entry) => {
				const key = Object.keys(entry)[0];
				if (!allowed.has(key)) return null;
				return { [key]: entry[key] } as Record<string, 'asc' | 'desc'>;
			})
			.filter(Boolean) as Array<Record<string, 'asc' | 'desc'>>;
		if (safe.length > 0) return safe;
	}
	return [{ assignmentStatus: 'asc' }, { assignedAt: 'desc' }, { id: 'desc' }];
}

async function findCampaignInTenant(campaignRef: unknown, tenantId: number | string, transacting?: any) {
	const where = whereByParam(campaignRef);
	if (!where) {
		httpError(404, 'Survey campaign not found', 'SURVEY_CAMPAIGN_NOT_FOUND');
	}
	const campaign = await strapi.db.query(SURVEY_CAMPAIGN_UID).findOne({
		where: mergeTenantSoftDeleteWhere(where, tenantId),
		select: ['id', 'name', 'campaignStatus', 'academicYear', 'semester'],
		...(transacting ? { transacting } : {}),
	} as any);
	if (!campaign?.id) {
		httpError(400, 'campaign must belong to current tenant and be active', 'SURVEY_CAMPAIGN_OUTSIDE_TENANT', { field: 'campaign' });
	}
	return campaign;
}

async function ensureUserInTenant(userRef: unknown, tenantId: number | string) {
	const userId = Number(extractRelationRef(userRef));
	if (!Number.isInteger(userId) || userId <= 0) {
		httpError(400, 'user is invalid', 'INVALID_USER', { field: 'user' });
	}
	const membership = await strapi.db.query(USER_TENANT_UID).findOne({
		where: {
			user: userId,
			tenant: tenantId,
			userTenantStatus: 'active',
		},
		populate: {
			user: {
				select: ['id', 'documentId', 'username', 'email', 'fullName'],
			},
		},
	});
	if (!membership?.user?.id) {
		httpError(400, 'user must be an active user in current tenant', 'USER_NOT_IN_TENANT', { field: 'user' });
	}
	return membership.user;
}

async function findAssignmentInTenant(assignmentRef: unknown, tenantId: number | string, transacting?: any) {
	const where = whereByParam(assignmentRef);
	if (!where) {
		httpError(404, 'Survey campaign user assignment not found', 'SURVEY_CAMPAIGN_USER_ASSIGNMENT_NOT_FOUND');
	}
	const row = await strapi.db.query(ASSIGNMENT_UID).findOne({
		where: mergeTenantWhere(where, tenantId),
		populate: {
			campaign: { select: ['id', 'name', 'campaignStatus', 'academicYear', 'semester'] },
			user: { select: ['id', 'documentId', 'username', 'email', 'fullName'] },
			assignedBy: { select: ['id', 'documentId', 'username', 'email', 'fullName'] },
		},
		...(transacting ? { transacting } : {}),
	} as any);
	if (!row?.id) {
		httpError(404, 'Survey campaign user assignment not found', 'SURVEY_CAMPAIGN_USER_ASSIGNMENT_NOT_FOUND');
	}
	return row;
}

async function findAssignmentByCampaignAndUser(tenantId: number | string, campaignId: number | string, userId: number | string, transacting?: any) {
	return await strapi.db.query(ASSIGNMENT_UID).findOne({
		where: mergeTenantWhere({
			campaign: { id: { $eq: campaignId } },
			user: { id: { $eq: userId } },
		}, tenantId),
		select: ['id', 'assignmentStatus', 'assignedAt', 'documentId'],
		...(transacting ? { transacting } : {}),
	} as any);
}

function isPostgresClient() {
	const client = String(strapi.db?.connection?.client?.config?.client || '').toLowerCase();
	return client.includes('pg');
}

async function acquireAssignmentLock(trx: any, tenantId: number | string, campaignId: number | string, userId: number | string) {
	if (!isPostgresClient()) return;
	await trx.raw('select pg_advisory_xact_lock(hashtext(?), hashtext(?))', [String(tenantId), `survey-campaign-user-assignment:${String(campaignId)}:${String(userId)}`]);
}

function prepareWriteData(input: GenericRecord, existing?: any) {
	const assignmentStatus = Object.prototype.hasOwnProperty.call(input, 'assignmentStatus')
		? normalizeAssignmentStatus(input.assignmentStatus)
		: normalizeAssignmentStatus(existing?.assignmentStatus);
	const assignedAt = Object.prototype.hasOwnProperty.call(input, 'assignedAt')
		? normalizeDateTime(input.assignedAt, 'assignedAt')
		: (existing?.assignedAt || null);
	return {
		campaignRef: Object.prototype.hasOwnProperty.call(input, 'campaign') ? extractRelationRef(input.campaign) : extractRelationRef(existing?.campaign),
		userRef: Object.prototype.hasOwnProperty.call(input, 'user') ? extractRelationRef(input.user) : extractRelationRef(existing?.user),
		assignmentStatus,
		assignedAt,
		note: Object.prototype.hasOwnProperty.call(input, 'note') ? normalizeOptionalText(input.note) : normalizeOptionalText(existing?.note),
	};
}

function parseErrorMessage(error: any) {
	return toText(error?.message || error?.details?.message || error?.response?.data?.error?.message);
}

export function handleSurveyCampaignUserAssignmentError(ctx: any, error: any) {
	if (error instanceof SurveyCampaignUserAssignmentError) {
		ctx.status = error.status;
		ctx.body = {
			error: {
				status: error.status,
				name: 'SurveyCampaignUserAssignmentError',
				message: error.message,
				code: error.code || undefined,
				details: error.details || undefined,
			},
		};
		return;
	}
	const message = parseErrorMessage(error);
	if (message) {
		ctx.badRequest(message);
		return;
	}
	strapi.log.error('[survey-campaign-user-assignment] unexpected error', error);
	ctx.internalServerError('Failed to process survey campaign user assignment request');
}

export async function listTenantSurveyCampaignUserAssignments(query: Record<string, unknown>, tenantId: number | string) {
	const page = toPositiveInt(query.page, 1);
	const pageSize = toPositiveInt(query.pageSize, 10);
	const start = (page - 1) * pageSize;
	const where = mergeTenantWhere(buildListWhere(query), tenantId);
	const orderBy = resolveOrderBy(query);
	const [rows, total] = await Promise.all([
		strapi.db.query(ASSIGNMENT_UID).findMany({
			where,
			orderBy,
			offset: start,
			limit: pageSize,
			populate: {
				campaign: { select: ['id', 'name', 'campaignStatus', 'academicYear', 'semester'] },
				user: { select: ['id', 'documentId', 'username', 'email', 'fullName'] },
				assignedBy: { select: ['id', 'documentId', 'username', 'email', 'fullName'] },
			},
		} as any),
		strapi.db.query(ASSIGNMENT_UID).count({ where } as any),
	]);
	return {
		rows: (rows || []).map((row: any) => mapAssignmentRow(row)),
		pagination: {
			page,
			pageSize,
			pageCount: Math.max(1, Math.ceil(total / pageSize)),
			total,
		},
	};
}

export async function getTenantSurveyCampaignUserAssignment(assignmentRef: unknown, tenantId: number | string) {
	const row = await findAssignmentInTenant(assignmentRef, tenantId);
	return mapAssignmentRow(row);
}

export async function createTenantSurveyCampaignUserAssignment(input: GenericRecord, tenantId: number | string, authUser: AuthUser = null) {
	ensureNoUnknownWriteFields(input || {});
	const prepared = prepareWriteData(input || {});
	const campaignRef = prepared.campaignRef;
	const userRef = prepared.userRef;
	if (!campaignRef) httpError(400, 'campaign is required', 'INVALID_REQUEST_BODY', { field: 'campaign' });
	if (!userRef) httpError(400, 'user is required', 'INVALID_REQUEST_BODY', { field: 'user' });

	const assignmentId = await strapi.db.connection.transaction(async (trx: any) => {
		const campaign = await findCampaignInTenant(campaignRef, tenantId, trx);
		const user = await ensureUserInTenant(userRef, tenantId);
		await acquireAssignmentLock(trx, tenantId, Number(campaign.id), Number(user.id));
		const existing = await findAssignmentByCampaignAndUser(tenantId, Number(campaign.id), Number(user.id), trx);
		const assignedAt = prepared.assignedAt || new Date().toISOString();

		if (existing?.id) {
			if (toText(existing.assignmentStatus).toLowerCase() === 'active') {
				httpError(409, 'User này đã được phân công cho campaign.', 'SURVEY_CAMPAIGN_USER_ASSIGNMENT_ALREADY_ACTIVE');
			}
			await strapi.db.query(ASSIGNMENT_UID).update({
				where: { id: Number(existing.id) },
				data: {
					assignmentStatus: 'active',
					assignedAt,
					assignedBy: authUser?.id || null,
					note: prepared.note,
				},
				transacting: trx,
			} as any);
			return Number(existing.id);
		}

		const created = await strapi.db.query(ASSIGNMENT_UID).create({
			data: {
				tenant: tenantId,
				campaign: Number(campaign.id),
				user: Number(user.id),
				assignmentStatus: 'active',
				assignedAt,
				assignedBy: authUser?.id || null,
				note: prepared.note,
			},
			transacting: trx,
		} as any);
		return Number(created.id);
	});

	return await getTenantSurveyCampaignUserAssignment(assignmentId, tenantId);
}

export async function updateTenantSurveyCampaignUserAssignment(assignmentRef: unknown, input: GenericRecord, tenantId: number | string, authUser: AuthUser = null) {
	ensureNoUnknownWriteFields(input || {});
	const existing = await findAssignmentInTenant(assignmentRef, tenantId);
	const prepared = prepareWriteData(input || {}, existing);
	const campaignRef = prepared.campaignRef;
	const userRef = prepared.userRef;
	if (!campaignRef) httpError(400, 'campaign is required', 'INVALID_REQUEST_BODY', { field: 'campaign' });
	if (!userRef) httpError(400, 'user is required', 'INVALID_REQUEST_BODY', { field: 'user' });

	await strapi.db.connection.transaction(async (trx: any) => {
		const campaign = await findCampaignInTenant(campaignRef, tenantId, trx);
		const user = await ensureUserInTenant(userRef, tenantId);
		await acquireAssignmentLock(trx, tenantId, Number(campaign.id), Number(user.id));
		const duplicate = await findAssignmentByCampaignAndUser(tenantId, Number(campaign.id), Number(user.id), trx);
		if (duplicate?.id && Number(duplicate.id) !== Number(existing.id)) {
			httpError(409, 'User này đã có assignment với campaign này.', 'SURVEY_CAMPAIGN_USER_ASSIGNMENT_DUPLICATE');
		}
		await strapi.db.query(ASSIGNMENT_UID).update({
			where: { id: Number(existing.id) },
			data: {
				tenant: tenantId,
				campaign: Number(campaign.id),
				user: Number(user.id),
				assignmentStatus: prepared.assignmentStatus,
				assignedAt: prepared.assignedAt || existing.assignedAt || new Date().toISOString(),
				assignedBy: authUser?.id || existing.assignedBy?.id || null,
				note: prepared.note,
			},
			transacting: trx,
		} as any);
	});

	return await getTenantSurveyCampaignUserAssignment(existing.id, tenantId);
}

export async function activateTenantSurveyCampaignUserAssignment(assignmentRef: unknown, tenantId: number | string, authUser: AuthUser = null) {
	const existing = await findAssignmentInTenant(assignmentRef, tenantId);
	if (toText(existing.assignmentStatus).toLowerCase() === 'active') return mapAssignmentRow(existing);
	const campaignId = Number(existing?.campaign?.id || 0);
	const userId = Number(existing?.user?.id || 0);

	await strapi.db.connection.transaction(async (trx: any) => {
		await acquireAssignmentLock(trx, tenantId, campaignId, userId);
		const duplicate = await findAssignmentByCampaignAndUser(tenantId, campaignId, userId, trx);
		if (duplicate?.id && Number(duplicate.id) !== Number(existing.id) && toText(duplicate.assignmentStatus).toLowerCase() === 'active') {
			httpError(409, 'User này đã có assignment active với campaign này.', 'SURVEY_CAMPAIGN_USER_ASSIGNMENT_DUPLICATE_ACTIVE');
		}
		await strapi.db.query(ASSIGNMENT_UID).update({
			where: { id: Number(existing.id) },
			data: {
				assignmentStatus: 'active',
				assignedAt: new Date().toISOString(),
				assignedBy: authUser?.id || null,
			},
			transacting: trx,
		} as any);
	});

	return await getTenantSurveyCampaignUserAssignment(existing.id, tenantId);
}

export async function deactivateTenantSurveyCampaignUserAssignment(assignmentRef: unknown, tenantId: number | string) {
	const existing = await findAssignmentInTenant(assignmentRef, tenantId);
	if (toText(existing.assignmentStatus).toLowerCase() === 'inactive') return mapAssignmentRow(existing);
	await strapi.db.query(ASSIGNMENT_UID).update({
		where: { id: Number(existing.id) },
		data: { assignmentStatus: 'inactive' },
	} as any);
	return await getTenantSurveyCampaignUserAssignment(existing.id, tenantId);
}

export async function listAssignableTenantUsers(query: Record<string, unknown>, tenantId: number | string) {
	const page = toPositiveInt(query.page, 1);
	const pageSize = Math.min(100, toPositiveInt(query.pageSize, 10));
	const result = await listTenantUsers({
		tenantId: Number(tenantId),
		page,
		pageSize,
		search: toText(query.search ?? query.q),
	});
	return {
		rows: (Array.isArray(result?.data) ? result.data : []).map((item: any) => ({
			userTenantId: Number(item?.userTenantId || 0) || null,
			user: mapUser(item?.user),
			userTenantStatus: toText(item?.userTenantStatus) || null,
			joinedAt: item?.joinedAt || null,
			label: toText(item?.label) || null,
			activeRoleIds: Array.isArray(item?.activeRoleIds) ? item.activeRoleIds : [],
		})),
		pagination: result?.meta || { page, pageSize, total: 0, pageCount: 1 },
	};
}

export async function assertUserCanAccessSurveyCampaign(userId: number, campaignId: unknown, tenantId: number | string) {
	const normalizedUserId = Number(userId);
	const normalizedCampaignId = Number(campaignId);
	if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
		httpError(401, 'Unauthorized', 'UNAUTHORIZED');
	}
	if (!Number.isInteger(normalizedCampaignId) || normalizedCampaignId <= 0) {
		httpError(400, 'Campaign id is invalid', 'INVALID_CAMPAIGN_ID');
	}

	const row = await strapi.db.query(ASSIGNMENT_UID).findOne({
		where: mergeTenantWhere({
			user: { id: { $eq: normalizedUserId } },
			campaign: { id: { $eq: normalizedCampaignId } },
			assignmentStatus: { $eq: 'active' },
		}, tenantId),
		select: ['id'],
	} as any);
	if (!row?.id) {
		httpError(403, 'Bạn không được phân công quản lý campaign này.', 'SURVEY_CAMPAIGN_ASSIGNMENT_REQUIRED');
	}
}

export async function resolveManagedCampaignIdBySurveyAssignment(assignmentRef: unknown, tenantId: number | string) {
	const where = whereByParam(assignmentRef);
	if (!where) {
		httpError(404, 'Survey assignment not found', 'SURVEY_ASSIGNMENT_NOT_FOUND');
	}
	const row = await strapi.db.query(SURVEY_ASSIGNMENT_UID).findOne({
		where: mergeTenantSoftDeleteWhere(where, tenantId, { includeDeleted: true }),
		select: ['id'],
		populate: {
			survey_campaign: {
				select: ['id'],
			},
		},
	} as any);
	const campaignId = Number(row?.survey_campaign?.id || row?.survey_campaign || 0);
	if (!row?.id || !campaignId) {
		httpError(404, 'Survey assignment not found', 'SURVEY_ASSIGNMENT_NOT_FOUND');
	}
	return campaignId;
}

export async function resolveManagedCampaignIdBySurveyResponse(responseRef: unknown, tenantId: number | string) {
	const where = whereByParam(responseRef);
	if (!where) {
		httpError(404, 'Survey response not found', 'SURVEY_RESPONSE_NOT_FOUND');
	}
	const row = await strapi.db.query(SURVEY_RESPONSE_UID).findOne({
		where: mergeTenantWhere(where, tenantId),
		select: ['id'],
		populate: {
			survey_assignment: {
				select: ['id'],
				populate: {
					survey_campaign: {
						select: ['id'],
					},
				},
			},
		},
	} as any);
	const campaignId = Number(row?.survey_assignment?.survey_campaign?.id || 0);
	if (!row?.id || !campaignId) {
		httpError(404, 'Survey response not found', 'SURVEY_RESPONSE_NOT_FOUND');
	}
	return campaignId;
}

export async function listMyManagedSurveyCampaigns(query: Record<string, unknown>, tenantId: number | string, userId: number) {
	const page = toPositiveInt(query.page, 1);
	const pageSize = toPositiveInt(query.pageSize, 20);
	const campaignStatus = toText(query.campaignStatus).toUpperCase();
	const search = toText(query.q).toLowerCase();

	const assignmentRows = await strapi.db.query(ASSIGNMENT_UID).findMany({
		where: mergeTenantWhere({
			user: { id: { $eq: Number(userId) } },
			assignmentStatus: { $eq: 'active' },
		}, tenantId),
		orderBy: [{ assignedAt: 'desc' }, { id: 'desc' }],
		populate: {
			campaign: {
				select: ['id', 'name', 'academicYear', 'semester', 'campaignStatus'],
			},
		},
	} as any);

	const orderedCampaignIds: number[] = [];
	const campaignById = new Map<number, any>();
	for (const row of assignmentRows || []) {
		const campaign = row?.campaign;
		const campaignId = Number(campaign?.id || 0);
		if (!campaignId || campaignById.has(campaignId)) continue;
		campaignById.set(campaignId, campaign);
		orderedCampaignIds.push(campaignId);
	}

	let filteredIds = orderedCampaignIds.filter((campaignId) => {
		const campaign = campaignById.get(campaignId);
		if (!campaign?.id) return false;
		if (campaignStatus && toText(campaign?.campaignStatus).toUpperCase() !== campaignStatus) return false;
		if (search) {
			const haystack = [
				toText(campaign?.name),
				toText(campaign?.academicYear),
				toText(campaign?.semester),
			].join(' ').toLowerCase();
			if (!haystack.includes(search)) return false;
		}
		return true;
	});

	const total = filteredIds.length;
	const pageCount = Math.max(1, Math.ceil(total / pageSize));
	const normalizedPage = Math.min(Math.max(page, 1), pageCount);
	const start = (normalizedPage - 1) * pageSize;
	filteredIds = filteredIds.slice(start, start + pageSize);

	const data = [];
	for (const campaignId of filteredIds) {
		try {
			await assertUserCanAccessSurveyCampaign(userId, campaignId, tenantId);
			const detail = await getSurveyCampaignDetail(campaignId, tenantId);
			data.push(detail);
		} catch {
			continue;
		}
	}

	return {
		data,
		meta: {
			page: normalizedPage,
			pageSize,
			pageCount,
			total,
		},
	};
}

export default {
	listTenantSurveyCampaignUserAssignments,
	getTenantSurveyCampaignUserAssignment,
	createTenantSurveyCampaignUserAssignment,
	updateTenantSurveyCampaignUserAssignment,
	activateTenantSurveyCampaignUserAssignment,
	deactivateTenantSurveyCampaignUserAssignment,
	listAssignableTenantUsers,
	assertUserCanAccessSurveyCampaign,
	resolveManagedCampaignIdBySurveyAssignment,
	resolveManagedCampaignIdBySurveyResponse,
	listMyManagedSurveyCampaigns,
	handleSurveyCampaignUserAssignmentError,
};
