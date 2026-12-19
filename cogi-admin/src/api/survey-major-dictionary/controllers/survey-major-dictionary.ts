import { mergeTenantWhere, resolveCurrentTenantId } from '../../../utils/tenant-scope';

const TENANT_CONFIG_UID = 'api::tenant-config.tenant-config';
const CONFIG_KEY = 'survey.analysis.dhcd.majorDictionary';

type Major = { code: string; name: string };

function normalizeText(value: unknown): string {
	return String(value ?? '').trim();
}

function normalizePayloadJson(value: unknown): Record<string, unknown> | null {
	if (typeof value === 'string') {
		try {
			value = JSON.parse(value);
		} catch {
			return null;
		}
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
	return value as Record<string, unknown>;
}

function parseDictionary(value: unknown): { version: number; revision: number; majors: Major[] } {
	const json = normalizePayloadJson(value);
	if (!json || !Array.isArray(json.majors)) {
		throw new Error('Cấu hình từ điển ngành không hợp lệ.');
	}

	const majors: Major[] = [];
	const codes = new Set<string>();
	for (const item of json.majors) {
		if (!item || typeof item !== 'object') throw new Error('Cấu hình từ điển ngành không hợp lệ.');
		const code = normalizeText((item as Record<string, unknown>).code);
		const name = normalizeText((item as Record<string, unknown>).name);
		if (!/^\d{3}$/.test(code)) throw new Error(`Mã ngành gồm đúng 3 chữ số: ${code || '(trống)'}.`);
		if (!name) throw new Error(`Tên ngành của mã ${code} không được trống.`);
		if (codes.has(code)) throw new Error(`Mã ngành ${code} bị trùng.`);
		codes.add(code);
		majors.push({ code, name });
	}

	const version = Number(json.version);
	const revision = Number(json.revision);
	if (!Number.isInteger(version) || version < 1) throw new Error('Phiên bản cấu hình từ điển không hợp lệ.');
	if (!Number.isInteger(revision) || revision < 1) throw new Error('Revision của từ điển không hợp lệ.');

	return {
		version,
		revision,
		majors: majors.slice().sort((left, right) => left.code.localeCompare(right.code)),
	};
}

function validateUpdateMajors(majors: unknown): Major[] {
	if (!Array.isArray(majors)) throw new Error('Danh sách ngành không hợp lệ.');

	const normalized: Major[] = [];
	const codes = new Set<string>();
	for (const item of majors) {
		if (!item || typeof item !== 'object') throw new Error('Mục từ điển không hợp lệ.');
		const code = normalizeText((item as Record<string, unknown>).code);
		const name = normalizeText((item as Record<string, unknown>).name);
		if (!/^\d{3}$/.test(code)) throw new Error('Mã ngành gồm đúng 3 chữ số.');
		if (!name) throw new Error('Tên ngành không được trống.');
		if (codes.has(code)) throw new Error(`Mã ngành ${code} bị trùng.`);
		codes.add(code);
		normalized.push({ code, name });
	}

	return normalized.slice().sort((left, right) => left.code.localeCompare(right.code));
}

function isDhcdTenant(ctx: any): boolean {
	const headerCode = normalizeText(ctx.state?.tenantCode || ctx.get?.('x-tenant-code')).toLowerCase();
	return headerCode === 'dhcd';
}

function handleError(ctx: any, error: any) {
	const status = Number(error?.status || 0);
	const message = typeof error?.message === 'string' && error.message.trim()
		? error.message.trim()
		: 'Không thể xử lý từ điển ngành DHCD.';
	if (status === 409) return ctx.conflict(message);
	return ctx.badRequest(message);
}

export default {
	async get(ctx: any) {
		const tenantId = resolveCurrentTenantId(ctx);
		if (!isDhcdTenant(ctx)) return ctx.forbidden('Từ điển ngành DHCD không áp dụng cho tenant hiện tại.');

		const row = await strapi.db.query(TENANT_CONFIG_UID).findOne({
			where: mergeTenantWhere({ key: { $eq: CONFIG_KEY } }, tenantId),
			select: ['id', 'key', 'jsonContent'],
		});

		if (!row) return ctx.notFound('Cấu hình từ điển ngành DHCD chưa được khởi tạo.');

		try {
			const dictionary = parseDictionary(row.jsonContent);
			ctx.body = {
				configId: row.id,
				key: CONFIG_KEY,
				...dictionary,
			};
		} catch (error: any) {
			handleError(ctx, error);
		}
	},

	async update(ctx: any) {
		const tenantId = resolveCurrentTenantId(ctx);
		if (!isDhcdTenant(ctx)) return ctx.forbidden('Từ điển ngành DHCD không áp dụng cho tenant hiện tại.');

		const body = ctx.request?.body || {};
		const requestedRevision = Number(body.revision);
		if (!Number.isInteger(requestedRevision) || requestedRevision < 1) {
			return ctx.badRequest('Revision không hợp lệ.');
		}

		let majors: Major[];
		try {
			majors = validateUpdateMajors(body.majors);
		} catch (error: any) {
			return ctx.badRequest(error.message);
		}

		try {
			let saved: any = null;
			await strapi.db.connection.transaction(async (trx: any) => {
				const existing = await strapi.db.query(TENANT_CONFIG_UID).findOne({
					where: mergeTenantWhere({ key: { $eq: CONFIG_KEY } }, tenantId),
					select: ['id', 'key', 'jsonContent'],
					transacting: trx,
				} as any);

				if (!existing) {
					const missing: any = new Error('Cấu hình từ điển ngành DHCD chưa được khởi tạo.');
					missing.status = 404;
					throw missing;
				}

				await trx('tenant_configs').where({ id: existing.id }).forUpdate().first();

				const locked = await strapi.db.query(TENANT_CONFIG_UID).findOne({
					where: { id: existing.id },
					select: ['id', 'key', 'jsonContent'],
					transacting: trx,
				} as any);
				if (!locked) throw new Error('Không thể tải lại cấu hình đang cập nhật.');

				const current = parseDictionary(locked.jsonContent);
				if (requestedRevision !== current.revision) {
					const conflict: any = new Error('Từ điển đã được người khác thay đổi. Vui lòng tải lại dữ liệu mới nhất.');
					conflict.status = 409;
					throw conflict;
				}

				const nextJson = {
					version: current.version,
					revision: current.revision + 1,
					majors,
				};
				saved = await strapi.db.query(TENANT_CONFIG_UID).update({
					where: { id: locked.id },
					data: {
						key: CONFIG_KEY,
						description: 'DHCD major dictionary',
						jsonContent: nextJson,
						tenant: tenantId,
					},
					transacting: trx,
				} as any);
			});

			const row = await strapi.db.query(TENANT_CONFIG_UID).findOne({
				where: mergeTenantWhere({ key: { $eq: CONFIG_KEY } }, tenantId),
				select: ['id', 'key', 'jsonContent'],
			});
			const dictionary = parseDictionary(row?.jsonContent);
			ctx.body = {
				configId: row?.id || saved?.id,
				key: CONFIG_KEY,
				...dictionary,
			};
		} catch (error: any) {
			if (Number(error?.status) === 409) return ctx.conflict(error.message);
			if (Number(error?.status) === 404) return ctx.notFound(error.message);
			return ctx.badRequest(error?.message || 'Không thể cập nhật từ điển ngành DHCD.');
		}
	},
};
