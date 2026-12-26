import { factories } from '@strapi/strapi';
import {
	assertEntityTenantMatch,
	findEntityByRef,
	mergeTenantWhere,
	normalizePopulateInput,
	normalizeSortInput,
	resolveCurrentTenantId,
	toPositiveInt,
	whereByParam,
} from '../../../utils/tenant-scope';
import { bridgeTenantFileAssetToUploadFile, bridgeExternalImageUrlToUploadFile } from '../../../utils/file-asset-upload-bridge';

const ARTICLE_UID = 'api::article.article';
const CATEGORY_UID = 'api::category.category';
const AUTHOR_UID = 'api::author.author';

type GenericRecord = Record<string, unknown>;

function toText(value: unknown): string {
	if (value === null || value === undefined) return '';
	return String(value).trim();
}

function resolveReadStatus(rawStatus: unknown): 'draft' | 'published' {
	return toText(rawStatus).toLowerCase() === 'draft' ? 'draft' : 'published';
}

function resolveWriteStatus(rawStatus: unknown): 'draft' | 'published' {
	return toText(rawStatus).toLowerCase() === 'published' ? 'published' : 'draft';
}

function resolveRequestData(ctx: any): GenericRecord {
	const body = (ctx.request.body ??= {});
	if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
		body.data = {};
	}

	return body.data as GenericRecord;
}

async function resolveExistingArticle(ctx: any, tenantId: number | string) {
	return strapi.db.query(ARTICLE_UID).findOne({
		where: mergeTenantWhere(whereByParam(ctx.params?.id), tenantId),
		select: ['id', 'documentId'],
	});
}

async function validateCategoryTenant(data: GenericRecord, tenantId: number | string, ctx: any) {
	if (!Object.prototype.hasOwnProperty.call(data, 'category')) return;
	if (data.category === null || data.category === undefined || data.category === '') return;

	const category = await findEntityByRef(CATEGORY_UID, data.category, {
		tenant: {
			select: ['id', 'documentId'],
		},
	});

	assertEntityTenantMatch(category, tenantId, 'Selected category does not belong to current tenant', ctx);
}

async function validateAuthorTenant(data: GenericRecord, tenantId: number | string, ctx: any) {
	if (!Object.prototype.hasOwnProperty.call(data, 'author')) return;
	if (data.author === null || data.author === undefined || data.author === '') return;

	const author = await findEntityByRef(AUTHOR_UID, data.author, {
		tenant: {
			select: ['id', 'documentId'],
		},
	});

	assertEntityTenantMatch(author, tenantId, 'Selected author does not belong to current tenant', ctx);
}

function normalizeSourceUrl(value: unknown): string {
	return toText(value).replace(/^https?:\/\/+/i, (match) => match.toLowerCase()).replace(/#.*$/, '').replace(/\/+$/, '');
}

async function validateSourceUrlUnique(data: GenericRecord, tenantId: number | string, existingDocumentId?: unknown) {
	const sourceUrl = normalizeSourceUrl(data.sourceUrl);
	if (!sourceUrl) return;

	const matches = await strapi.db.query(ARTICLE_UID).findMany({
		where: {
			sourceUrl,
			tenant: tenantId,
		},
		select: ['id', 'documentId'],
	});

	const duplicate = (matches || []).find((item: any) => (
		String(item?.documentId || '') !== String(existingDocumentId || '')
		&& String(item?.id || '') !== String(existingDocumentId || '')
	));
	if (duplicate) {
		throw new Error('Article from this source URL already exists');
	}
	data.sourceUrl = sourceUrl;
}

function resolveArticlePopulate(ctx: any) {
	const requestedPopulate = normalizePopulateInput(ctx.query?.populate);
	const basePopulate: Record<string, unknown> = {
		author: {
			populate: ['avatar'],
		},
		category: true,
		tenant: true,
		cover: true,
		seoImage: true,
		blocks: {
			on: {
				'shared.rich-text': true,
				'shared.quote': true,
				'shared.media': {
					populate: ['file'],
				},
				'shared.slider': {
					populate: ['files'],
				},
			},
		},
	};

	if (requestedPopulate === true) return basePopulate;
	if (Array.isArray(requestedPopulate) && requestedPopulate.length > 0) {
		const selectedPopulate: Record<string, unknown> = {};
		for (const keyValue of requestedPopulate) {
			const key = toText(keyValue);
			if (Object.prototype.hasOwnProperty.call(basePopulate, key)) {
				selectedPopulate[key] = basePopulate[key];
			}
		}

		return Object.keys(selectedPopulate).length > 0 ? selectedPopulate : {};
	}

	return basePopulate;
}

async function normalizeMediaRelationRef(value: unknown, tenantId: number | string) {
	if (value && typeof value === 'object' && !Array.isArray(value) && (value as GenericRecord).kind === 'external') {
	  const externalUploadId = await bridgeExternalImageUrlToUploadFile(value, tenantId);
	  if (externalUploadId) return externalUploadId;
	}
	const bridgedUploadId = await bridgeTenantFileAssetToUploadFile(value, tenantId);
	if (bridgedUploadId) return bridgedUploadId;
	return value;
}

async function normalizeArticleMediaRelations(data: GenericRecord, tenantId: number | string) {
	if (Object.prototype.hasOwnProperty.call(data, 'cover')) {
		data.cover = await normalizeMediaRelationRef(data.cover, tenantId);
	}

	if (Object.prototype.hasOwnProperty.call(data, 'seoImage')) {
		data.seoImage = await normalizeMediaRelationRef(data.seoImage, tenantId);
	}

	if (!Array.isArray(data.blocks)) return;

	const nextBlocks = [];
	for (const block of data.blocks as GenericRecord[]) {
		if (!block || typeof block !== 'object') {
			nextBlocks.push(block);
			continue;
		}

		const component = toText((block as GenericRecord).__component);
		if (component === 'shared.media' && Object.prototype.hasOwnProperty.call(block, 'file')) {
			nextBlocks.push({
				...block,
				file: await normalizeMediaRelationRef((block as GenericRecord).file, tenantId),
			});
			continue;
		}

		if (component === 'shared.slider' && Array.isArray((block as GenericRecord).files)) {
			const normalizedFiles = [];
			for (const fileRef of (block as GenericRecord).files as unknown[]) {
				normalizedFiles.push(await normalizeMediaRelationRef(fileRef, tenantId));
			}
			nextBlocks.push({
				...block,
				files: normalizedFiles,
			});
			continue;
		}

		nextBlocks.push(block);
	}

	data.blocks = nextBlocks as unknown as GenericRecord[keyof GenericRecord];
}

async function resolveBatchFileAssetId(value: unknown): Promise<number | null> {
	if (!value || typeof value !== 'object') return null;
	const media = value as GenericRecord;
	const directId = Number(media.fileAssetId || 0);
	if (directId > 0) return directId;
	const providerMetadata = media.provider_metadata || media.providerMetadata;
	if (providerMetadata && typeof providerMetadata === 'object') {
		const bridgedId = Number((providerMetadata as GenericRecord).bridgedFromFileAssetId || 0);
		if (bridgedId > 0) return bridgedId;
	}
	return null;
}

async function resolveBatchRichTextImageRef(src: unknown, tenantId: number | string): Promise<number | null> {
	const url = toText(src);
	if (!url) return null;
	let pathValue = url;
	try {
		if (/^https?:\/\//i.test(url)) pathValue = new URL(url).pathname;
	} catch {
		return null;
	}
	const downloadMatch = pathValue.match(/\/api\/storage\/files\/(\d+)\/download(?:$|[/?])/i);
	if (downloadMatch) {
		const fileAssetId = Number(downloadMatch[1]);
		const fileAsset = await strapi.db.query('api::file-asset.file-asset').findOne({
			where: mergeTenantWhere({ id: fileAssetId }, tenantId),
			select: ['id'],
		});
		return fileAsset?.id ? Number(fileAsset.id) : null;
	}
	if (pathValue.startsWith('/storage/')) {
		const relativePath = pathValue.slice('/storage/'.length).replace(/\\/g, '/');
		const fileAsset = await strapi.db.query('api::file-asset.file-asset').findOne({
			where: mergeTenantWhere({ relativePath: { $eq: relativePath } }, tenantId),
			select: ['id'],
		});
		return fileAsset?.id ? Number(fileAsset.id) : null;
	}
	return null;
}

export default factories.createCoreController(ARTICLE_UID, () => ({
	async find(ctx) {
		const tenantId = resolveCurrentTenantId(ctx);
		const query = (ctx.query || {}) as Record<string, unknown>;
		const page = toPositiveInt((query.pagination as Record<string, unknown> | undefined)?.page, 1);
		const pageSize = toPositiveInt((query.pagination as Record<string, unknown> | undefined)?.pageSize, 10);
		const filters = mergeTenantWhere(query.filters, tenantId);
		const sort = normalizeSortInput(query.sort);
		const populate = resolveArticlePopulate(ctx);
		const status = resolveReadStatus(query.status);

		const [rows, total] = await Promise.all([
			strapi.documents(ARTICLE_UID).findMany({
				filters: filters as any,
				sort: sort.length > 0 ? (sort as any) : undefined,
				status,
				pagination: { page, pageSize },
				populate,
			}),
			strapi.documents(ARTICLE_UID).count({
				filters: filters as any,
				status,
			}),
		]);

		return this.transformResponse(rows, {
			pagination: {
				page,
				pageSize,
				pageCount: Math.max(1, Math.ceil(total / pageSize)),
				total,
			},
		});
	},

	async findOne(ctx) {
		const tenantId = resolveCurrentTenantId(ctx);
		const existing = await resolveExistingArticle(ctx, tenantId);

		if (!existing?.documentId) {
			return ctx.notFound('Article not found');
		}

		const entity = await strapi.documents(ARTICLE_UID).findOne({
			documentId: existing.documentId,
			status: resolveReadStatus(ctx.query?.status),
			populate: resolveArticlePopulate(ctx) as any,
		});

		if (!entity) {
			return ctx.notFound('Article not found');
		}

		return this.transformResponse(entity);
	},

	async create(ctx) {
		const tenantId = resolveCurrentTenantId(ctx);
		const data = resolveRequestData(ctx);
		try {
			await normalizeArticleMediaRelations(data, tenantId);
		} catch (error: any) {
			return ctx.badRequest(String(error?.message || 'Invalid article media reference'));
		}
		await validateCategoryTenant(data, tenantId, ctx);
		await validateAuthorTenant(data, tenantId, ctx);
		await validateSourceUrlUnique(data, tenantId);
		data.tenant = tenantId;
		delete data.publishedAt;

		const created = await strapi.documents(ARTICLE_UID).create({
			data: data as any,
			status: resolveWriteStatus(ctx.query?.status),
			populate: resolveArticlePopulate(ctx) as any,
		});

		return this.transformResponse(created);
	},

	async update(ctx) {
		const tenantId = resolveCurrentTenantId(ctx);
		const existing = await resolveExistingArticle(ctx, tenantId);

		if (!existing?.documentId) {
			return ctx.notFound('Article not found');
		}

		const data = resolveRequestData(ctx);
		try {
			await normalizeArticleMediaRelations(data, tenantId);
		} catch (error: any) {
			return ctx.badRequest(String(error?.message || 'Invalid article media reference'));
		}
		await validateCategoryTenant(data, tenantId, ctx);
		await validateAuthorTenant(data, tenantId, ctx);
		await validateSourceUrlUnique(data, tenantId, existing.documentId);
		data.tenant = tenantId;
		delete data.publishedAt;

		const updated = await strapi.documents(ARTICLE_UID).update({
			documentId: existing.documentId,
			data: data as any,
			status: resolveWriteStatus(ctx.query?.status),
			populate: resolveArticlePopulate(ctx) as any,
		});

		return this.transformResponse(updated);
	},

	async addMissingCovers(ctx: any) {
		const tenantId = resolveCurrentTenantId(ctx);
		const body = ctx.request?.body?.data ?? ctx.request?.body ?? {};
		const rawIds = Array.isArray(body.documentIds) ? body.documentIds : (Array.isArray(body.ids) ? body.ids : []);
		const documentIds = Array.from(new Set(rawIds.map((item: unknown) => toText(item)).filter(Boolean))).slice(0, 50);
		const report = {
			selected: documentIds.length,
			added: 0,
			alreadyHasCover: 0,
			notFoundImage: 0,
			errors: 0,
		};

		for (const documentId of documentIds) {
			try {
				const existing = await strapi.db.query(ARTICLE_UID).findOne({
					where: mergeTenantWhere({ documentId: { $eq: documentId } }, tenantId),
					select: ['id', 'documentId'],
				});
				if (!existing?.documentId) {
					report.errors += 1;
					continue;
				}

				const draft = await strapi.documents(ARTICLE_UID).findOne({
					documentId: existing.documentId,
					status: 'draft',
					populate: resolveArticlePopulate(ctx) as any,
				});
				const published = await strapi.documents(ARTICLE_UID).findOne({
					documentId: existing.documentId,
					status: 'published',
					populate: resolveArticlePopulate(ctx) as any,
				});
				const target = draft || published;
				if (!target) {
					report.errors += 1;
					continue;
				}
				const targetRecord = target as unknown as GenericRecord;
				if (targetRecord.cover) {
					report.alreadyHasCover += 1;
					continue;
				}

				let fileAssetId: number | null = null;
				for (const block of (Array.isArray(targetRecord.blocks) ? targetRecord.blocks : []) as GenericRecord[]) {
					const component = toText(block.__component);
					if (component === 'shared.media') {
						fileAssetId = await resolveBatchFileAssetId(block.file);
					} else if (component === 'shared.slider') {
						for (const file of (Array.isArray(block.files) ? block.files : []) as unknown[]) {
							fileAssetId = await resolveBatchFileAssetId(file);
							if (fileAssetId) break;
						}
					} else if (component === 'shared.rich-text') {
						const html = toText(block.body);
						const srcMatches = Array.from(html.matchAll(/<img[^>]+src\s*=\s*["']([^"']+)["'][^>]*>/gi));
						for (const match of srcMatches) {
							fileAssetId = await resolveBatchRichTextImageRef(match[1], tenantId);
							if (fileAssetId) break;
						}
					}
					if (fileAssetId) break;
				}
				if (!fileAssetId) {
					report.notFoundImage += 1;
					continue;
				}

				if (draft) {
					await strapi.documents(ARTICLE_UID).update({
						documentId: existing.documentId,
						data: { cover: `fa:${fileAssetId}` } as any,
						status: 'draft',
					});
				}
				if (published) {
					await strapi.documents(ARTICLE_UID).update({
						documentId: existing.documentId,
						data: { cover: `fa:${fileAssetId}` } as any,
						status: 'published',
					});
				}
				report.added += 1;
			} catch (error: any) {
				strapi.log.error(`[article.addMissingCovers] document=${documentId} error=${String(error?.message || error)}`);
				report.errors += 1;
			}
		}
		ctx.body = { success: true, data: report };
	},

	async delete(ctx) {
		const tenantId = resolveCurrentTenantId(ctx);
		const existing = await resolveExistingArticle(ctx, tenantId);

		if (!existing?.documentId) {
			return ctx.notFound('Article not found');
		}

		await strapi.documents(ARTICLE_UID).delete({
			documentId: existing.documentId,
		});

		ctx.status = 204;
		return null;
	},
}));
