import { factories } from '@strapi/strapi';
import {
	mergeTenantWhere,
	resolveCurrentTenantId,
	toPositiveInt,
	toText,
	whereByParam,
} from '../../../utils/tenant-scope';
import {
	inspectFeeSheetImport,
	normalizeMapping,
	previewFeeSheetImport,
	confirmFeeSheetImport,
	resolveUploadedFile,
	text,
	createFeeSheetImportTemplate,
} from '../services/fee-sheet-import';

const FEE_SHEET_UID = 'api::fee-sheet.fee-sheet';

type GenericRecord = Record<string, unknown>;

async function resolveUserFromJwt(ctx: any) {
	try {
		const authHeader = ctx.request?.headers?.authorization || ctx.request?.header?.authorization || '';
		const token = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
			? authHeader.slice(7).trim()
			: '';

		if (!token) return null;

		const jwtService = strapi.plugin('users-permissions')?.service('jwt');
		if (!jwtService) return null;

		const decoded = await jwtService.verify(token);
		const userId = Number(decoded?.id);
		if (!Number.isInteger(userId) || userId <= 0) return null;

		return strapi.db.query('plugin::users-permissions.user').findOne({
			where: { id: userId },
			select: ['id', 'username', 'email', 'blocked'],
		});
	} catch {
		return null;
	}
}

async function requireAuthenticatedUser(ctx: any) {
	let authUser = ctx.state?.user;
	if (!authUser?.id) {
		authUser = await resolveUserFromJwt(ctx);
		if (authUser?.id) ctx.state.user = authUser;
	}

	if (!authUser?.id) {
		ctx.unauthorized('Unauthorized');
		return null;
	}

	if (authUser?.blocked) {
		ctx.unauthorized('Account is blocked');
		return null;
	}

	return authUser;
}

function resolveRequestData(ctx: any): GenericRecord {
	const body = (ctx.request.body ??= {});
	if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
		body.data = {};
	}

	return body.data as GenericRecord;
}

function toIsoDate(value: unknown) {
	const text = toText(value);
	if (!text) return null;
	const date = new Date(text);
	if (Number.isNaN(date.getTime())) {
		throw new Error('Invalid date value');
	}
	return date.toISOString().slice(0, 10);
}

function normalizeFeeSheet(raw: any) {
	if (!raw) return null;
	const feeSheetStatus = raw.feeSheetStatus || raw.status || 'draft';
	const feeItems = Array.isArray(raw.feeItems) ? raw.feeItems : [];
	return {
		id: raw.id,
		name: raw.name || '',
		code: raw.code || '',
		itemCode: raw.itemCode || '',
		itemName: raw.itemName || '',
		sourceCode: raw.sourceCode || '',
		period: raw.period || '',
		fromDate: raw.fromDate || null,
		toDate: raw.toDate || null,
		feeSheetStatus,
		status: feeSheetStatus,
		isPubliclyPublished: raw.isPubliclyPublished === true,
		note: raw.note || '',
		updatedAt: raw.updatedAt || null,
		feeItems: feeItems.map((item: any) => {
			const allocations = Array.isArray(item.paymentAllocations) ? item.paymentAllocations : [];
			const paidAmount = allocations
				.filter((allocation: any) => (allocation.status || 'active') !== 'reversed')
				.reduce((sum: number, allocation: any) => sum + Number(allocation.amount || 0), 0);
			const amount = Number(item.amount || 0);
			const customItemName = String(item.itemName || '').trim();
			const effectiveItemName = customItemName || String(raw.itemName || '').trim();
			return {
				id: item.id,
				itemName: customItemName || null,
				effectiveItemName,
				learner: item.learner ? { id: item.learner.id, code: item.learner.code || '', name: item.learner.fullName || '' } : null,
				learnerCodeSnapshot: item.learnerCodeSnapshot || item.learner?.code || '',
				learnerNameSnapshot: item.learnerNameSnapshot || item.learner?.fullName || '',
				quantity: Number(item.quantity || 0),
				unitPrice: Number(item.unitPrice || 0),
				discountPercent: Number(item.discountPercent || 0),
				discountAmount: Number(item.discountAmount || 0),
				grossAmount: Number(item.grossAmount || 0),
				amount,
				paidAmount,
				remaining: Math.max(0, amount - paidAmount),
				feeItemPaymentStatus: item.feeItemPaymentStatus || 'unpaid',
				status: item.feeItemPaymentStatus || 'unpaid',
				note: item.note || '',
			};
		}),
		feeItemsCount: feeItems.length,
	};
}

async function findFeeSheetOrThrow(idParam: unknown, tenantId: number | string) {
	const entity = await strapi.db.query(FEE_SHEET_UID).findOne({
		where: mergeTenantWhere(whereByParam(idParam), tenantId),
		populate: {
			feeItems: {
				populate: {
					learner: { select: ['id', 'code', 'fullName'] },
					paymentAllocations: { select: ['id', 'amount', 'status'] },
				},
			},
		},
	});

	if (!entity) throw new Error('Fee sheet not found');
	return entity;
}

export default factories.createCoreController(FEE_SHEET_UID, () => ({
	async find(ctx) {
		if (!(await requireAuthenticatedUser(ctx))) return;

		const tenantId = Number(resolveCurrentTenantId(ctx));
		const query = (ctx.query || {}) as Record<string, unknown>;
		const page = toPositiveInt((query.pagination as Record<string, unknown> | undefined)?.page, 1);
		const pageSize = Math.min(100, toPositiveInt((query.pagination as Record<string, unknown> | undefined)?.pageSize, 10));
		const start = (page - 1) * pageSize;
		const keyword = toText(query.q);
		const where = mergeTenantWhere(keyword ? {
			name: { $containsi: keyword },
		} : {}, tenantId);

		const [rows, total] = await Promise.all([
			strapi.db.query(FEE_SHEET_UID).findMany({
				where,
				offset: start,
				limit: pageSize,
				orderBy: [{ fromDate: 'desc' }, { id: 'desc' }],
				populate: {
					feeItems: {
						populate: {
							learner: { select: ['id', 'code', 'fullName'] },
							paymentAllocations: { select: ['id', 'amount', 'status'] },
						},
					},
				},
			}),
			strapi.db.query(FEE_SHEET_UID).count({ where }),
		]);

		ctx.body = {
			data: (rows || []).map(normalizeFeeSheet),
			meta: {
				pagination: {
					page,
					pageSize,
					pageCount: Math.max(1, Math.ceil(total / pageSize)),
					total,
				},
			},
		};
	},

	async formOptions(ctx) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const tenantId = Number(resolveCurrentTenantId(ctx));

		ctx.body = {
			data: {
				classes: [],
			},
		};
	},

	async findOne(ctx) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const tenantId = resolveCurrentTenantId(ctx);

		try {
			const entity = await findFeeSheetOrThrow(ctx.params?.id, tenantId);
			ctx.body = { data: normalizeFeeSheet(entity) };
		} catch (error: any) {
			return ctx.notFound(error?.message || 'Fee sheet not found');
		}
	},

	async create(ctx) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const data = resolveRequestData(ctx);

		try {
			const created = await strapi.db.query(FEE_SHEET_UID).create({
				data: {
					name: toText(data.name),
					code: toText(data.code) || null,
					itemCode: toText(data.itemCode) || null,
					itemName: toText(data.itemName) || null,
					sourceCode: toText(data.sourceCode) || null,
					period: toText(data.period) || null,
					fromDate: toIsoDate(data.fromDate),
					toDate: toIsoDate(data.toDate),
					note: toText(data.note) || null,
					feeSheetStatus: toText(data.feeSheetStatus ?? data.status).toLowerCase() || 'draft',
					isPubliclyPublished: data.isPubliclyPublished === true,
					tenant: tenantId,
				},
			});

			const populated = await findFeeSheetOrThrow(created.id, tenantId);
			ctx.body = { data: normalizeFeeSheet(populated) };
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Invalid fee sheet payload');
		}
	},

	async update(ctx) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const data = resolveRequestData(ctx);

		try {
			const feeSheet = await findFeeSheetOrThrow(ctx.params?.id, tenantId);
			await strapi.db.query(FEE_SHEET_UID).update({
				where: { id: feeSheet.id },
				data: {
					name: toText(data.name ?? feeSheet.name),
					code: toText(data.code ?? feeSheet.code) || null,
					itemCode: toText(data.itemCode ?? feeSheet.itemCode) || null,
					itemName: toText(data.itemName ?? feeSheet.itemName) || null,
					sourceCode: toText(data.sourceCode ?? feeSheet.sourceCode) || null,
					period: toText(data.period ?? feeSheet.period) || null,
					fromDate: toIsoDate(data.fromDate ?? feeSheet.fromDate),
					toDate: toIsoDate(data.toDate ?? feeSheet.toDate),
					note: toText(data.note ?? feeSheet.note) || null,
					feeSheetStatus: toText(data.feeSheetStatus ?? data.status ?? feeSheet.feeSheetStatus ?? feeSheet.status).toLowerCase() || feeSheet.feeSheetStatus || feeSheet.status,
					isPubliclyPublished: typeof data.isPubliclyPublished === 'boolean'
						? data.isPubliclyPublished
						: Boolean(feeSheet.isPubliclyPublished),
					tenant: tenantId,
				},
			});

			const populated = await findFeeSheetOrThrow(feeSheet.id, tenantId);
			ctx.body = { data: normalizeFeeSheet(populated) };
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Invalid fee sheet payload');
		}
	},

	async downloadImportTemplate(ctx) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		resolveCurrentTenantId(ctx);
		const withIllustration = text(ctx.query?.mode).toLowerCase() === 'illustrated';
		try {
			const template = createFeeSheetImportTemplate(withIllustration);
			ctx.attachment(template.fileName);
			ctx.type = template.contentType;
			ctx.body = template.buffer;
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Không thể tải file mẫu');
		}
	},

	async inspectImport(ctx) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		resolveCurrentTenantId(ctx);
		const file = resolveUploadedFile(ctx.request?.files);
		if (!file) return ctx.badRequest('File Excel is required');
		try {
			ctx.body = { data: await inspectFeeSheetImport(file) };
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Không thể đọc file Excel');
		}
	},

	async previewImport(ctx) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const authUser = ctx.state?.user;
		const tenantId = Number(resolveCurrentTenantId(ctx));
		const file = resolveUploadedFile(ctx.request?.files);
		if (!file) return ctx.badRequest('File Excel is required');
		const body = (ctx.request?.body?.data && typeof ctx.request.body.data === 'object')
			? ctx.request.body.data
			: (ctx.request?.body || {});
		try {
			const mapping = normalizeMapping(typeof body.mapping === 'string' ? JSON.parse(body.mapping) : body.mapping);
			const metadata = typeof body.metadata === 'string' ? JSON.parse(body.metadata) : (body.metadata || {});
			const preview = await previewFeeSheetImport({
				tenantId,
				feeSheetId: ctx.params?.id ? Number(ctx.params.id) : null,
				metadata,
				file,
				sheetName: text(body.sheetName),
				headerRow: Number(body.headerRow || 1),
				mapping,
				authUserId: Number(authUser?.id || 0),
			});
			ctx.body = { success: true, data: preview };
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Không thể xem trước import');
		}
	},

	async confirmImport(ctx) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const authUser = ctx.state?.user;
		const tenantId = Number(resolveCurrentTenantId(ctx));
		const body = ctx.request?.body?.data && typeof ctx.request.body.data === 'object'
			? ctx.request.body.data
			: (ctx.request?.body || {});
		try {
			const result = await confirmFeeSheetImport({
				tenantId,
				previewToken: text(body.previewToken),
				authUserId: Number(authUser?.id || 0),
				selectedRowNumbers: Array.isArray(body.selectedRowNumbers)
					? body.selectedRowNumbers.map((value: unknown) => Number(value)).filter((value: number) => Number.isInteger(value) && value > 0)
					: [],
			});
			ctx.body = { success: true, data: result };
		} catch (error: any) {
			const message = error?.message || 'Không thể xác nhận import';
			return ctx.conflict(message);
		}
	},

}));