import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import storageService from '../../../services/storage-service';
import { mergeTenantWhere, parseOptionalPositiveInt, toText } from '../../../utils/tenant-scope';

const { parseDocument } = require('htmlparser2');

const TENANT_UID = 'api::tenant.tenant';
const RESOURCE_UID = 'api::resource.resource';
const RESOURCE_CATEGORY_UID = 'api::resource-category.resource-category';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_LIST_ITEMS = 30;

export class ResourceImportError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function slugify(value: unknown): string {
  return toText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (char) => (char === 'Đ' ? 'D' : 'd'))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 160);
}

function normalizeUrl(value: unknown): string {
  const raw = toText(value);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

export function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const parts = address.split('.').map(Number);
    return parts[0] === 10
      || parts[0] === 127
      || (parts[0] === 169 && parts[1] === 254)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168)
      || parts[0] === 0
      || parts[0] >= 224;
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    return lower === '::1'
      || lower === '::'
      || lower.startsWith('fc')
      || lower.startsWith('fd')
      || lower.startsWith('fe80:')
      || lower.startsWith('ff');
  }
  return false;
}

async function assertSafeUrl(value: unknown): Promise<URL> {
  const normalized = normalizeUrl(value);
  if (!normalized) throw new ResourceImportError(400, 'Invalid URL');
  const url = new URL(normalized);
  const dnsRows = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!dnsRows.length || dnsRows.some((row) => isPrivateAddress(row.address))) {
    throw new ResourceImportError(400, 'URL is blocked by SSRF policy');
  }
  return url;
}

function guessMimeType(url: URL, contentType: string) {
  const lowerType = contentType.toLowerCase();
  if (lowerType.includes('text/html') || lowerType.includes('application/xhtml+xml')) return 'text/html';
  const ext = path.posix.extname(url.pathname).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.doc') return 'application/msword';
  if (ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === '.xls') return 'application/vnd.ms-excel';
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return lowerType.split(';')[0].trim() || 'application/octet-stream';
}

function extractTitleFromHtml(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = match?.[1] ? match[1].replace(/\s+/g, ' ').trim() : '';
  return title || '';
}

function nodeText(node: any): string {
  if (!node) return '';
  if (node.type === 'text') return String(node.data || '');
  return (Array.isArray(node.children) ? node.children : []).map(nodeText).join(' ').replace(/\s+/g, ' ').trim();
}

function hasBlockedAncestor(node: any): boolean {
  const blocked = new Set(['nav', 'header', 'footer', 'aside']);
  let current = node?.parent;
  while (current) {
    const name = String(current.name || '').toLowerCase();
    const className = String(current.attribs?.class || '').toLowerCase();
    if (blocked.has(name) || /(?:sidebar|footer|header|menu|navigation)/.test(className)) return true;
    current = current.parent;
  }
  return false;
}

function classifyCandidateUrl(url: URL): 'file' | 'detail' | 'external' {
  if (/\.(pdf|docx?|xlsx?|pptx?|zip|rar)$/i.test(url.pathname)) return 'file';
  if (/\/download\//i.test(url.pathname) || /(?:download|attachment)=/i.test(url.search)) return 'detail';
  return 'external';
}

export function extractResourceCandidates(html: string, baseUrl: URL) {
  const document = parseDocument(html, {
    decodeEntities: true,
    lowerCaseTags: false,
    recognizeSelfClosing: true,
  });
  const roots: any[] = [];
  const stack: any[] = Array.isArray((document as any)?.children) ? [...(document as any).children] : [];
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    if (node.type === 'tag' && String(node.name || '').toLowerCase() === 'div' && /(?:^|\s)items-leading(?:\s|$)/i.test(String(node.attribs?.class || ''))) {
      roots.push(node);
      continue;
    }
    if (Array.isArray(node.children)) {
      for (let index = node.children.length - 1; index >= 0; index -= 1) stack.push(node.children[index]);
    }
  }

  const searchRoots = roots.length > 0 ? roots : [document];
  const candidates = new Map<string, any>();
  for (const root of searchRoots) {
    const localStack: any[] = Array.isArray(root.children) ? [...root.children] : [];
    let fallbackTitle = '';
    let candidate: any = null;
    while (localStack.length) {
      const node = localStack.pop();
      if (!node) continue;
      if (node.type === 'tag' && /^h[1-6]$/i.test(String(node.name || '')) && !fallbackTitle) {
        fallbackTitle = nodeText(node);
      }
      if (node.type === 'tag' && String(node.name || '').toLowerCase() === 'a' && node.attribs?.href && !hasBlockedAncestor(node) && !candidate) {
        const href = toText(node.attribs.href);
        if (!href || href === '#' || /^(?:mailto|tel|javascript):/i.test(href)) continue;
        let absoluteUrl: URL;
        try {
          absoluteUrl = new URL(href, baseUrl);
        } catch {
          continue;
        }
        if (!['http:', 'https:'].includes(absoluteUrl.protocol)) continue;
        const title = nodeText(node) || fallbackTitle || extractFilenameFromUrl(absoluteUrl);
        candidate = {
          title,
          url: absoluteUrl.toString(),
          sourceUrl: absoluteUrl.toString(),
          kind: classifyCandidateUrl(absoluteUrl),
          warning: classifyCandidateUrl(absoluteUrl) === 'detail' ? 'URL dẫn tới trang tải động; cần thử tải khi import.' : '',
        };
      }
      if (Array.isArray(node.children)) {
        for (let index = node.children.length - 1; index >= 0; index -= 1) localStack.push(node.children[index]);
      }
    }
    if (candidate && !candidates.has(candidate.sourceUrl)) {
      candidates.set(candidate.sourceUrl, candidate);
    }
  }
  return Array.from(candidates.values()).slice(0, MAX_LIST_ITEMS);
}

function extractFilenameFromUrl(url: URL): string {
  const pathname = url.pathname || '';
  const last = pathname.split('/').filter(Boolean).pop() || '';
  return decodeURIComponent(last || 'resource-file');
}

async function fetchUrlWithRedirects(url: URL): Promise<{ buffer: Buffer; finalUrl: URL; contentType: string }> {
  let current = url;
  for (let redirectCount = 0; redirectCount <= 4; redirectCount += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    const response = await fetch(current.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'COGI Resource Import/1.0',
      },
      signal: controller.signal,
    }).finally(() => clearTimeout(timeout));

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new ResourceImportError(400, 'Redirect URL is missing');
      current = await assertSafeUrl(new URL(location, current).toString());
      continue;
    }

    if (!response.ok) throw new ResourceImportError(response.status, `Source returned HTTP ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > MAX_FILE_BYTES) {
      throw new ResourceImportError(413, 'Remote file is invalid or too large');
    }
    return {
      buffer,
      finalUrl: current,
      contentType: response.headers.get('content-type') || 'application/octet-stream',
    };
  }
  throw new ResourceImportError(400, 'Too many redirects');
}

async function resolveTenant(tenantId: number | string) {
  const tenant = await strapi.db.query(TENANT_UID).findOne({
    where: { id: tenantId },
    select: ['id', 'code', 'storageDefaultConfigId'],
  });
  if (!tenant?.id) throw new ResourceImportError(400, 'Invalid tenant');
  return tenant;
}

async function assertCategoryBelongsToTenant(categoryId: number | null, tenantId: number | string) {
  if (!categoryId) return;
  const category = await strapi.db.query(RESOURCE_CATEGORY_UID).findOne({
    where: mergeTenantWhere({ id: { $eq: categoryId } }, tenantId),
    select: ['id'],
  });
  if (!category?.id) throw new ResourceImportError(400, 'categoryId is invalid for this tenant');
}

async function ensureUniqueResourceCodeAndSlug(tenantId: number | string, title: string) {
  const baseSlug = slugify(title || `resource-${Date.now()}`) || `resource-${Date.now()}`;
  let candidate = baseSlug;
  let suffix = 1;
  while (suffix < 999) {
    const exists = await strapi.db.query(RESOURCE_UID).findOne({
      where: mergeTenantWhere({
        $or: [
          { slug: candidate },
          { code: candidate },
        ],
      }, tenantId),
      select: ['id'],
    });
    if (!exists?.id) return candidate;
    suffix += 1;
    candidate = `${baseSlug}-${suffix}`;
  }
  throw new ResourceImportError(409, 'Cannot generate unique resource slug/code');
}

export async function previewUrlImport(input: any, tenantId: number | string) {
  await resolveTenant(tenantId);
  const safeUrl = await assertSafeUrl(input?.url);
  const fetched = await fetchUrlWithRedirects(safeUrl);
  const mimeType = guessMimeType(fetched.finalUrl, fetched.contentType);
  const isHtml = mimeType === 'text/html';
  const htmlText = isHtml ? fetched.buffer.toString('utf8') : '';
  const title = isHtml
    ? (extractTitleFromHtml(htmlText) || extractFilenameFromUrl(fetched.finalUrl))
    : extractFilenameFromUrl(fetched.finalUrl);

  return {
    data: {
      url: fetched.finalUrl.toString(),
      title,
      kind: isHtml ? 'website' : 'file',
      mimeType,
      fileName: extractFilenameFromUrl(fetched.finalUrl),
      size: fetched.buffer.length,
      checksum: crypto.createHash('sha256').update(fetched.buffer).digest('hex'),
      sourceUrl: fetched.finalUrl.toString(),
    },
    meta: {},
  };
}

export async function previewListImport(input: any, tenantId: number | string) {
  await resolveTenant(tenantId);
  const body = input?.data && typeof input.data === 'object' && !Array.isArray(input.data) ? input.data : input || {};
  const pageUrl = toText(body.url || body.sourceUrl);
  if (pageUrl) {
    const safeUrl = await assertSafeUrl(pageUrl);
    const fetched = await fetchUrlWithRedirects(safeUrl);
    const mimeType = guessMimeType(fetched.finalUrl, fetched.contentType);
    if (mimeType !== 'text/html') {
      throw new ResourceImportError(400, 'List import URL must return HTML');
    }
    const candidates = extractResourceCandidates(fetched.buffer.toString('utf8'), fetched.finalUrl);
    const items = [];
    for (const candidate of candidates) {
      const existing = await strapi.db.query(RESOURCE_UID).findOne({
        where: mergeTenantWhere({ sourceUrl: candidate.sourceUrl }, tenantId),
        select: ['id', 'documentId', 'title'],
      });
      items.push({
        ...candidate,
        exists: Boolean(existing?.id),
        existingResourceId: existing?.id || null,
      });
    }
    return {
      data: {
        sourceUrl: fetched.finalUrl.toString(),
        items,
        total: items.length,
      },
      meta: {},
    };
  }

  const urls = Array.isArray(body.urls)
    ? body.urls
    : toText(body.list).split(/\r?\n/g).map((line) => line.trim()).filter(Boolean);
  if (!urls.length) throw new ResourceImportError(400, 'urls or list is required');
  if (urls.length > MAX_LIST_ITEMS) throw new ResourceImportError(400, `Maximum ${MAX_LIST_ITEMS} URLs per request`);

  const items = [];
  for (const rawUrl of urls) {
    try {
      const preview = await previewUrlImport({ url: rawUrl }, tenantId);
      items.push({
        url: rawUrl,
        ok: true,
        preview: preview.data,
      });
    } catch (error: any) {
      items.push({
        url: rawUrl,
        ok: false,
        error: toText(error?.message) || 'Preview failed',
      });
    }
  }

  return {
    data: {
      items,
      successCount: items.filter((item: any) => item.ok).length,
      failedCount: items.filter((item: any) => !item.ok).length,
    },
    meta: {},
  };
}

export async function executeResourceImport(input: any, tenantId: number | string, userId: number | null) {
  const tenant = await resolveTenant(tenantId);
  const body = input?.data && typeof input.data === 'object' && !Array.isArray(input.data) ? input.data : input || {};
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw new ResourceImportError(400, 'items is required');
  if (items.length > MAX_LIST_ITEMS) throw new ResourceImportError(400, `Maximum ${MAX_LIST_ITEMS} items per import`);

  const publishNow = body.publish === true;
  const defaultCategoryId = parseOptionalPositiveInt(body.categoryId);
  await assertCategoryBelongsToTenant(defaultCategoryId, tenantId);
  const results: any[] = [];

  for (const item of items) {
    const sourceUrl = toText(item?.sourceUrl || item?.url);
    if (!sourceUrl) {
      results.push({ ok: false, error: 'url is required' });
      continue;
    }

    try {
      const safeUrl = await assertSafeUrl(sourceUrl);
      const fetched = await fetchUrlWithRedirects(safeUrl);
      const existing = await strapi.db.query(RESOURCE_UID).findOne({
        where: mergeTenantWhere({ sourceUrl: fetched.finalUrl.toString() }, tenantId),
        select: ['id', 'documentId', 'title', 'slug'],
      });
      if (existing?.id) {
        results.push({
          ok: true,
          skipped: true,
          reason: 'Resource with this sourceUrl already exists',
          resourceId: existing.id,
          slug: existing.slug,
          url: fetched.finalUrl.toString(),
        });
        continue;
      }
      const mimeType = guessMimeType(fetched.finalUrl, fetched.contentType);
      const isHtml = mimeType === 'text/html';
      const title = toText(item?.title) || (isHtml ? extractTitleFromHtml(fetched.buffer.toString('utf8')) : extractFilenameFromUrl(fetched.finalUrl)) || 'Untitled resource';
      const categoryId = parseOptionalPositiveInt(item?.categoryId) || defaultCategoryId;
      await assertCategoryBelongsToTenant(categoryId, tenantId);
      const codeAndSlug = await ensureUniqueResourceCodeAndSlug(tenantId, title);

      const fileIds: number[] = [];
      let fileReused = false;
      let fileUploaded = false;
      if (!isHtml) {
        const checksum = crypto.createHash('sha256').update(fetched.buffer).digest('hex');
        const extension = path.posix.extname(extractFilenameFromUrl(fetched.finalUrl)).replace(/^\./, '') || 'bin';
        const year = String(new Date().getFullYear());
        const month = String(new Date().getMonth() + 1).padStart(2, '0');
        const objectKey = `tenants/${slugify(tenant.code || 'tenant')}/resource-import/${year}/${month}/${checksum}.${extension}`;
        const existingFileAsset = await storageService.findFileAssetByTenantChecksum(tenantId, checksum);
        const fileAsset = existingFileAsset?.id
          ? existingFileAsset
          : await storageService.uploadBufferAtObjectKey({
              tenant,
              objectKey,
              buffer: fetched.buffer,
              originalName: extractFilenameFromUrl(fetched.finalUrl),
              mimeType,
              moduleKey: 'resource',
              uploadedBy: userId,
              isPublic: false,
              metadata: {
                sourceUrl: fetched.finalUrl.toString(),
                importedBy: 'resource-import',
              },
            });
        if (fileAsset?.id) fileIds.push(Number(fileAsset.id));
        fileReused = Boolean(existingFileAsset?.id);
        fileUploaded = Boolean(fileAsset?.id && !existingFileAsset?.id);
      }

      const created = await strapi.db.query(RESOURCE_UID).create({
        data: {
          tenant: tenantId,
          title,
          code: codeAndSlug,
          slug: codeAndSlug,
          description: toText(item?.description) || null,
          category: categoryId || null,
          files: fileIds,
          documentNumber: toText(item?.documentNumber) || null,
          issuingAuthority: toText(item?.issuingAuthority) || null,
          issuedDate: toText(item?.issuedDate) || null,
          publicAt: publishNow ? new Date().toISOString() : null,
          sourceUrl: fetched.finalUrl.toString(),
          externalUrl: toText(item?.externalUrl) || (isHtml ? fetched.finalUrl.toString() : null),
          sortOrder: Number(item?.sortOrder || 0) || 0,
          publishedAt: publishNow ? new Date().toISOString() : null,
        },
        populate: {
          category: { select: ['id', 'name', 'code', 'slug'] },
          files: { select: ['id', 'fileName', 'originalName', 'mimeType', 'url', 'size'] },
        },
      });

      if (publishNow && fileIds.length > 0) {
        await strapi.db.query('api::file-asset.file-asset').updateMany({
          where: {
            id: { $in: fileIds },
            tenant: { id: { $eq: tenantId } },
            status: { $ne: 'DELETED' },
          },
          data: { isPublic: true },
        });
      }

      results.push({
        ok: true,
        resourceId: created?.id,
        slug: created?.slug,
        url: fetched.finalUrl.toString(),
        fileReused,
        fileUploaded,
      });
    } catch (error: any) {
      results.push({
        ok: false,
        url: sourceUrl,
        error: toText(error?.message) || 'Import failed',
      });
    }
  }

  return {
    data: {
      items: results,
      selected: results.length,
      created: results.filter((item) => item.ok && !item.skipped).length,
      skipped: results.filter((item) => item.skipped).length,
      reused: results.filter((item) => item.fileReused).length,
      uploadedNew: results.filter((item) => item.fileUploaded).length,
      successCount: results.filter((item) => item.ok && !item.skipped).length,
      failedCount: results.filter((item) => !item.ok).length,
      failed: results.filter((item) => !item.ok).length,
    },
    meta: {},
  };
}

