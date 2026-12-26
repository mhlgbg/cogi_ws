import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import path from 'node:path';
import storageService from '../../../services/storage-service';
import { mergeTenantWhere } from '../../../utils/tenant-scope';

const ARTICLE_UID = 'api::article.article';
const TENANT_UID = 'api::tenant.tenant';
const TENANT_CONFIG_UID = 'api::tenant-config.tenant-config';
const FILE_ASSET_UID = 'api::file-asset.file-asset';
const MAX_HTML_BYTES = 30 * 1024 * 1024;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_FILES = 30;

const sanitizeHtml = require('sanitize-html');
const { parseDocument } = require('htmlparser2');

type SourceProfile = {
  domains: string[];
  contentSelector: string;
  titleSelector: string;
  metadataSelector: string;
  legacyMediaRoot: string;
  legacyMediaRoots: LegacyMediaRoot[];
  s3Prefix: string;
};

type LegacyMediaRoot = {
  root: string;
  s3Prefix: string;
};

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function normalizeSourceUrl(value: unknown): string {
  try {
    const url = new URL(text(value));
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function slugifyVietnamese(value: unknown): string {
  return text(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (char) => char === 'Đ' ? 'D' : 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 160)
    .replace(/-+$/g, '');
}

function isPrivateAddress(address: string): boolean {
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

async function assertSafeUrl(rawUrl: string, profile: SourceProfile): Promise<URL> {
  const normalized = normalizeSourceUrl(rawUrl);
  if (!normalized) throw Object.assign(new Error('URL nguồn không hợp lệ'), { status: 400 });

  const url = new URL(normalized);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw Object.assign(new Error('Chỉ chấp nhận URL http hoặc https'), { status: 400 });
  }

  const hostname = url.hostname.toLowerCase();
  if (!profile.domains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) {
    throw Object.assign(new Error('Tên miền nguồn không nằm trong Source Profile'), { status: 400 });
  }

  const dnsRows = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!dnsRows.length || dnsRows.some((row) => isPrivateAddress(row.address))) {
    throw Object.assign(new Error('URL nguồn bị chặn vì trỏ tới mạng nội bộ'), { status: 400 });
  }

  return url;
}

function normalizePathRoot(value: unknown): string {
  return `/${text(value).replace(/^\/+|\/+$/g, '')}/`.replace(/\/+/g, '/');
}

function deriveLegacyBasePrefix(legacyRoot: string, configuredPrefix: string): string {
  const rootSegment = legacyRoot.replace(/^\/+|\/+$/g, '');
  const prefix = configuredPrefix.replace(/^\/+|\/+$/g, '');
  if (!prefix || !rootSegment) return '';
  const lowerPrefix = prefix.toLowerCase();
  const lowerRoot = rootSegment.toLowerCase();
  return lowerPrefix === lowerRoot
    ? ''
    : (lowerPrefix.endsWith(`/${lowerRoot}`)
      ? prefix.slice(0, -(rootSegment.length + 1))
      : prefix);
}

function normalizeLegacyMediaRoots(
  configuredRoots: unknown,
  legacyMediaRoot: string,
  configuredPrefix: string,
): LegacyMediaRoot[] {
  const primaryRoot = normalizePathRoot(legacyMediaRoot || '/Upload/');
  const primaryPrefix = configuredPrefix.replace(/^\/+|\/+$/g, '');
  const basePrefix = deriveLegacyBasePrefix(primaryRoot, primaryPrefix);
  const candidates: Array<string | Record<string, unknown>> = [
    primaryRoot,
    ...(Array.isArray(configuredRoots) ? configuredRoots : []),
  ];
  const rules = new Map<string, LegacyMediaRoot>();

  for (const candidate of candidates) {
    const rootValue = typeof candidate === 'string'
      ? candidate
      : text(candidate?.root || candidate?.path);
    const root = normalizePathRoot(rootValue);
    if (root === '/') continue;

    const explicitPrefix = typeof candidate === 'object' && candidate
      ? text(candidate.s3Prefix || candidate.prefix)
      : '';
    const isPrimary = root.toLowerCase() === primaryRoot.toLowerCase();
    const prefix = explicitPrefix
      || (isPrimary ? primaryPrefix : path.posix.join(basePrefix, root.replace(/^\/+|\/+$/g, '')));
    rules.set(root.toLowerCase(), {
      root,
      s3Prefix: prefix.replace(/^\/+|\/+$/g, ''),
    });
  }

  return Array.from(rules.values()).sort((left, right) => right.root.length - left.root.length);
}

async function loadProfile(tenantId: number | string, tenantCode: string): Promise<SourceProfile> {
  const config = await strapi.db.query(TENANT_CONFIG_UID).findOne({
    where: mergeTenantWhere({ key: 'article-import.source-profile' }, tenantId),
  });
  const json = config?.jsonContent;

  if (json && typeof json === 'object') {
    const legacyMediaRoot = text(json.legacyMediaRoot) || '/Upload/';
    const s3Prefix = text(json.s3Prefix).replace(/^\/+|\/+$/g, '');
    const configuredLegacyRoots = Array.isArray(json.legacyMediaRoots) ? json.legacyMediaRoots : [];
    const compatibleLegacyRoots = tenantCode.toLowerCase() === 'dhcd'
      ? [...configuredLegacyRoots, '/userfiles/']
      : configuredLegacyRoots;
    return {
      domains: Array.isArray(json.domains) ? json.domains.map((item: unknown) => text(item).toLowerCase()).filter(Boolean) : [],
      contentSelector: text(json.contentSelector),
      titleSelector: text(json.titleSelector),
      metadataSelector: text(json.metadataSelector),
      legacyMediaRoot,
      legacyMediaRoots: normalizeLegacyMediaRoots(compatibleLegacyRoots, legacyMediaRoot, s3Prefix),
      s3Prefix,
    };
  }

  if (tenantCode.toLowerCase() === 'dhcd') {
    return {
      domains: ['dhcd.edu.vn'],
      contentSelector: 'div.items-leading > div.leading',
      titleSelector: 'h2.contentheading',
      metadataSelector: 'div.article-tools',
      legacyMediaRoot: '/Upload/',
      legacyMediaRoots: normalizeLegacyMediaRoots(['/Upload/', '/userfiles/'], '/Upload/', 'dhcd/legacy/Upload'),
      s3Prefix: 'dhcd/legacy/Upload',
    };
  }

  return {
    domains: [],
    contentSelector: '',
    titleSelector: '',
    metadataSelector: '',
    legacyMediaRoot: '/Upload/',
    legacyMediaRoots: normalizeLegacyMediaRoots([], '/Upload/', `${tenantCode}/legacy/Upload`),
    s3Prefix: `${tenantCode}/legacy/Upload`,
  };
}

async function fetchResponseSafely(
  rawUrl: string,
  profile: SourceProfile,
  acceptHeader = 'text/html,application/xhtml+xml',
): Promise<{ response: Response; finalUrl: URL }> {
  let current = await assertSafeUrl(rawUrl, profile);

  for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
    let response: Response | null = null;
    let lastFetchError: any = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      try {
        response = await fetch(current.toString(), {
          redirect: 'manual',
          headers: {
            'User-Agent': 'COGI Article Import/1.0',
            Accept: acceptHeader,
          },
          signal: controller.signal,
        });
        lastFetchError = null;
        break;
      } catch (error: any) {
        lastFetchError = error;
        if (attempt < 2) {
          strapi.log.warn(
            `[article-import][FETCH_HTML] RETRY attempt=${attempt + 1} host=${current.hostname} reason=${text(error?.name || 'FetchError')} message=${text(error?.message || 'Unknown fetch error')}`,
          );
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    if (!response) {
      const reason = text(lastFetchError?.cause?.code || lastFetchError?.code || lastFetchError?.name || 'UNKNOWN');
      const detail = text(lastFetchError?.message || 'Unknown fetch error');
      throw Object.assign(
        new Error(`Không thể tải HTML nguồn sau 2 lần thử (${reason}: ${detail})`),
        { status: 502, code: 'FETCH_HTML_FAILED', cause: lastFetchError },
      );
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (redirectCount === 5) throw Object.assign(new Error('Quá nhiều redirect khi nhập Article'), { status: 400 });
      const location = response.headers.get('location');
      if (!location) throw Object.assign(new Error('Redirect không có Location'), { status: 400 });
      current = await assertSafeUrl(new URL(location, current).toString(), profile);
      continue;
    }

    if (!response.ok) {
      throw Object.assign(new Error(`Nguồn trả về HTTP ${response.status}`), { status: response.status });
    }
    return { response, finalUrl: current };
  }

  throw Object.assign(new Error('Không thể lấy nội dung nguồn'), { status: 400 });
}

async function fetchText(rawUrl: string, profile: SourceProfile): Promise<{ html: string; finalUrl: URL }> {
  const { response, finalUrl } = await fetchResponseSafely(rawUrl, profile);
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
    throw Object.assign(new Error('URL nguồn không trả về HTML'), { status: 400 });
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_HTML_BYTES) {
    throw Object.assign(new Error('Nội dung HTML vượt quá giới hạn cho phép'), { status: 413 });
  }
  return { html: buffer.toString('utf8'), finalUrl };
}

function stripTags(value: string): string {
  return text(value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' '));
}

type SelectorToken = {
  tag: string | null;
  id: string | null;
  classes: string[];
};

function parseSelectorToken(value: string): SelectorToken | null {
  const token = text(value);
  if (!token) return null;

  const classes = Array.from(token.matchAll(/\.([a-zA-Z0-9_-]+)/g)).map((row) => row[1]).filter(Boolean);
  const idMatch = token.match(/#([a-zA-Z0-9_-]+)/);
  const tagMatch = token.match(/^[a-zA-Z][a-zA-Z0-9-]*/);

  return {
    tag: tagMatch ? tagMatch[0].toLowerCase() : null,
    id: idMatch ? idMatch[1] : null,
    classes,
  };
}

function nodeHasClass(node: any, className: string): boolean {
  const raw = text(node?.attribs?.class);
  if (!raw) return false;
  const classSet = raw.split(/\s+/g).map((item) => item.trim()).filter(Boolean);
  return classSet.includes(className);
}

function matchesSelectorToken(node: any, token: SelectorToken): boolean {
  if (!node || node.type !== 'tag') return false;
  if (token.tag && String(node.name || '').toLowerCase() !== token.tag) return false;
  if (token.id && text(node?.attribs?.id) !== token.id) return false;
  if (token.classes.length && token.classes.some((className) => !nodeHasClass(node, className))) return false;
  return true;
}

function getChildren(node: any): any[] {
  return Array.isArray(node?.children) ? node.children : [];
}

function findFirstDescendant(root: any, predicate: (node: any) => boolean): any | null {
  const stack = [...getChildren(root)].reverse();
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    if (predicate(node)) return node;
    const children = getChildren(node);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return null;
}

function findFirstNodeBySelector(root: any, selector: string): any | null {
  const normalized = text(selector);
  if (!normalized) return null;

  const tokens = normalized.split('>').map((item) => parseSelectorToken(item)).filter(Boolean) as SelectorToken[];
  if (!tokens.length) return null;

  const first = matchesSelectorToken(root, tokens[0])
    ? root
    : findFirstDescendant(root, (node: any) => matchesSelectorToken(node, tokens[0]));
  if (!first) return null;
  if (tokens.length === 1) return first;

  let current = first;
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    const children = getChildren(current);
    let next: any | null = null;
    for (const child of children) {
      if (matchesSelectorToken(child, token)) {
        next = child;
        break;
      }
    }
    if (!next) return null;
    current = next;
  }

  return current;
}

function isDescendantOrSelf(node: any, ancestor: any): boolean {
  let current = node;
  while (current) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

function extractTextFromNode(node: any): string {
  if (!node) return '';
  const chunks: string[] = [];
  const stack = [node];
  while (stack.length) {
    const current = stack.pop();
    if (!current) continue;
    if (current.type === 'text' && typeof current.data === 'string') {
      chunks.push(current.data);
      continue;
    }
    const children = getChildren(current);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return text(chunks.join(''));
}

function extractMetadataFromToolsHtml(toolsHtml: string): { date: string | null; category: string } {
  const categoryMatch = toolsHtml.match(/(?:Chuyên mục|Category)[^<]*?<a[^>]*>([^<]+)<\/a>/i);
  const dateMatch = toolsHtml.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  let date: string | null = null;
  if (dateMatch) {
    const [, day, month, year] = dateMatch;
    const iso = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T00:00:00.000Z`);
    if (!Number.isNaN(iso.getTime())) date = iso.toISOString();
  }
  return {
    date,
    category: stripTags(categoryMatch?.[1] || ''),
  };
}

function getNodeRange(node: any): { start: number; end: number } | null {
  const start = Number(node?.startIndex);
  const end = Number(node?.endIndex);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) return null;
  return { start, end };
}

function getNodeOuterHtml(source: string, node: any): string {
  const range = getNodeRange(node);
  if (!range) return '';
  return source.slice(range.start, range.end + 1);
}

function getNodeInnerRange(source: string, node: any): { start: number; end: number } | null {
  const range = getNodeRange(node);
  if (!range) return null;
  const openTagEnd = source.indexOf('>', range.start);
  if (openTagEnd < 0 || openTagEnd > range.end) return null;
  const tagName = text(node?.name).toLowerCase();
  if (!tagName) return null;
  const closeTag = `</${tagName}>`;
  const closeStart = source.lastIndexOf(closeTag, range.end);
  if (closeStart <= openTagEnd) {
    return { start: openTagEnd + 1, end: openTagEnd };
  }
  return { start: openTagEnd + 1, end: closeStart - 1 };
}

function removeRangesFromSource(source: string, ranges: Array<{ start: number; end: number }>): string {
  const normalized = ranges
    .filter((row) => Number.isInteger(row.start) && Number.isInteger(row.end) && row.start >= 0 && row.end >= row.start)
    .sort((left, right) => right.start - left.start);

  let output = source;
  for (const row of normalized) {
    output = output.slice(0, row.start) + output.slice(row.end + 1);
  }
  return output;
}

function extractArticleSection(html: string, profile: SourceProfile): {
  contentHtml: string;
  title: string;
  date: string | null;
  category: string;
} {
  const document = parseDocument(html, {
    decodeEntities: false,
    lowerCaseTags: false,
    recognizeSelfClosing: true,
    withStartIndices: true,
    withEndIndices: true,
  });
  const root = document as any;
  const containerNode = findFirstNodeBySelector(root, profile.contentSelector);
  if (!containerNode) {
    return { contentHtml: '', title: '', date: null, category: '' };
  }

  let titleNode = findFirstNodeBySelector(containerNode, profile.titleSelector);
  if (!titleNode) {
    titleNode = findFirstNodeBySelector(root, profile.titleSelector);
  }

  let toolsNode = findFirstNodeBySelector(containerNode, profile.metadataSelector);
  if (!toolsNode) {
    toolsNode = findFirstNodeBySelector(root, profile.metadataSelector);
  }

  const title = titleNode ? extractTextFromNode(titleNode) : '';
  const toolsHtml = toolsNode ? getNodeOuterHtml(html, toolsNode) : '';
  const { date, category } = extractMetadataFromToolsHtml(toolsHtml);

  const containerRange = getNodeInnerRange(html, containerNode);
  if (!containerRange) return { contentHtml: '', title, date, category };

  let contentHtml = html.slice(containerRange.start, containerRange.end + 1);
  const removableRanges: Array<{ start: number; end: number }> = [];
  if (titleNode && isDescendantOrSelf(titleNode, containerNode)) {
    const range = getNodeRange(titleNode);
    if (range) removableRanges.push(range);
  }
  if (toolsNode && toolsNode !== titleNode && isDescendantOrSelf(toolsNode, containerNode)) {
    const range = getNodeRange(toolsNode);
    if (range) removableRanges.push(range);
  }

  if (removableRanges.length) {
    const relativeRanges = removableRanges
      .map((row) => ({ start: row.start - containerRange.start, end: row.end - containerRange.start }))
      .filter((row) => row.start >= 0 && row.end >= row.start && row.end < contentHtml.length);
    contentHtml = removeRangesFromSource(contentHtml, relativeRanges);
  }

  return {
    contentHtml: contentHtml.trim(),
    title,
    date,
    category,
  };
}

function toShortDescription(html: string): string {
  const plain = stripTags(html).replace(/\s+/g, ' ').trim();
  if (!plain) return '';
  return plain.length <= 280 ? plain : `${plain.slice(0, 277).trimEnd()}...`;
}

function detectMime(buffer: Buffer): string | null {
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg';
  if (buffer.subarray(0, 6).toString('ascii').match(/^GIF8[7,9]a$/)) return 'image/gif';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF') return 'image/webp';
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return null;
}

function mimeExtension(mimeType: string): string {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/gif') return 'gif';
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'application/pdf') return 'pdf';
  return 'bin';
}

function normalizeAbsoluteUrl(value: unknown): string {
  const raw = text(value).replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    return new URL(raw).origin;
  } catch {
    return '';
  }
}

function resolveAssetBaseUrl(requestOrigin?: unknown): string {
  const requestBase = normalizeAbsoluteUrl(requestOrigin);
  if (requestBase) return requestBase;

  const backendBase = normalizeAbsoluteUrl(process.env.BACKEND_URL);
  if (backendBase) return backendBase;

  const serverUrl = normalizeAbsoluteUrl(strapi?.config?.get?.('server.url'));
  if (serverUrl) return serverUrl;

  return '';
}

function isHttpUrl(value: string): boolean {
  const normalized = value.toLowerCase();
  return normalized.startsWith('http://') || normalized.startsWith('https://');
}

function isBase64ImageDataUri(value: string): boolean {
  return /^data:image\/[^;]+;base64,/i.test(value.trim());
}

function resolveFileAssetStableUrl(fileAsset: any, requestOrigin?: unknown): string {
  const fileAssetId = Number(fileAsset?.id || 0);
  if (Number.isInteger(fileAssetId) && fileAssetId > 0) {
    const relativePath = `/api/storage/files/${fileAssetId}/download`;
    const base = resolveAssetBaseUrl(requestOrigin);
    return base ? `${base}${relativePath}` : relativePath;
  }
  return text(fileAsset?.url);
}

type AttributeValueRange = {
  start: number;
  end: number;
  quote: '"' | '\'' | '';
  value: string;
};

function findTagAttributeValueRange(tagHtml: string, attributeName: string): AttributeValueRange | null {
  const pattern = new RegExp(`\\b${attributeName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = pattern.exec(tagHtml);
  if (!match) return null;

  const matched = match[0] || '';
  const value = match[1] ?? match[2] ?? match[3] ?? '';
  const quote: '"' | '\'' | '' = match[1] !== undefined ? '"' : (match[2] !== undefined ? '\'' : '');
  const valueOffsetInMatch = matched.indexOf(value);
  if (valueOffsetInMatch < 0) return null;
  const start = (match.index || 0) + valueOffsetInMatch;
  return {
    start,
    end: start + value.length - 1,
    quote,
    value,
  };
}

type ImageSourceStats = {
  total: number;
  http: number;
  legacy: number;
  base64: number;
  other: number;
};

function collectImageSourceStats(html: string, sourceUrl: URL, profile: SourceProfile): ImageSourceStats {
  const document = parseDocument(html, {
    decodeEntities: false,
    lowerCaseTags: false,
    recognizeSelfClosing: true,
  });
  const stats: ImageSourceStats = {
    total: 0,
    http: 0,
    legacy: 0,
    base64: 0,
    other: 0,
  };

  const stack = [...getChildren(document as any)];
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;

    if (node.type === 'tag' && String(node.name || '').toLowerCase() === 'img') {
      stats.total += 1;
      const src = text(node?.attribs?.src);
      if (isBase64ImageDataUri(src)) {
        stats.base64 += 1;
      } else if (resolveLegacyObjectKey(sourceUrl, src, profile)) {
        stats.legacy += 1;
      } else if (isHttpUrl(src)) {
        stats.http += 1;
      } else {
        stats.other += 1;
      }
    }

    const children = getChildren(node);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }

  return stats;
}

type AutoCoverCandidate = {
  fileAssetId: number;
  url: string;
  name: string;
  mimeType: string;
  size: number;
};

async function findAutoCoverCandidate(
  html: string,
  tenant: any,
): Promise<AutoCoverCandidate | null> {
  const document = parseDocument(html, {
    decodeEntities: false,
    lowerCaseTags: false,
    recognizeSelfClosing: true,
  });
  const orderedImages: any[] = [];
  const stack = [...getChildren(document as any)].reverse();
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    if (node.type === 'tag' && String(node.name || '').toLowerCase() === 'img') {
      orderedImages.push(node);
    }
    const children = getChildren(node);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }

  const skipNamePattern = /(logo|icon|favicon|avatar|badge|tracking|pixel|spacer|1x1|button)/i;
  for (const image of orderedImages) {
    const attrs = image?.attribs && typeof image.attribs === 'object' ? image.attribs : {};
    const src = text(attrs.src);
    const alt = text(attrs.alt);
    const title = text(attrs.title);
    const className = text(attrs.class);
    const width = Number(attrs.width || 0);
    const height = Number(attrs.height || 0);
    if (!src || width === 1 || height === 1 || (width > 0 && width <= 2 && height > 0 && height <= 2)) continue;
    if (skipNamePattern.test(`${src} ${alt} ${title} ${className}`)) continue;

    const match = src.match(/\/api\/storage\/files\/(\d+)\/download(?:\?|$)/i);
    if (!match) continue;
    const fileAssetId = Number(match[1]);
    if (!Number.isInteger(fileAssetId) || fileAssetId <= 0) continue;

    let fileAsset: any = null;
    try {
      fileAsset = await strapi.db.query(FILE_ASSET_UID).findOne({
        where: mergeTenantWhere({ id: fileAssetId }, tenant.id),
        select: ['id', 'tenant', 'fileName', 'originalName', 'mimeType', 'size', 'url'],
      });
    } catch {
      fileAsset = null;
    }
    if (!fileAsset?.id) {
      return {
        fileAssetId,
        url: src,
        name: '',
        mimeType: 'image/*',
        size: 0,
      };
    }

    const mimeType = text(fileAsset.mimeType).toLowerCase();
    const size = Number(fileAsset.size || 0);
    const url = text(fileAsset.url);
    if (!mimeType.startsWith('image/') || !url) continue;

    return {
      fileAssetId,
      url,
      name: text(fileAsset.originalName || fileAsset.fileName),
      mimeType,
      size,
    };
  }
  return null;
}

type ImageDiagnostic = {
  imageIndex: number;
  sourceType: 'base64';
  mimeType: string;
  encodedSize: number;
  decodedSize: number;
  checksum: string;
  processingResult: 'uploaded' | 'reused' | 'failed';
  failureStage: '' | 'DECODE_BASE64' | 'COMPUTE_HASH' | 'LOOKUP_MEDIA' | 'UPLOAD_MEDIA' | 'REWRITE_HTML';
  errorCode: string;
};

function sanitizeArticleHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'sup', 'sub',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'li', 'div', 'span', 'blockquote', 'hr',
      'a', 'img', 'figure', 'figcaption',
      'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
    ],
    allowedAttributes: {
      '*': ['class', 'style'],
      a: ['href', 'target', 'rel', 'title'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesAppliedToAttributes: ['href'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
  }).trim();
}

async function findExistingSourceArticle(tenantId: number | string, sourceUrl: string) {
  const rows = await strapi.db.query(ARTICLE_UID).findMany({
    where: mergeTenantWhere({ sourceUrl }, tenantId),
    select: ['id', 'documentId', 'title', 'slug', 'sourceUrl'],
  });
  return (rows || [])[0] || null;
}

function logStage(stage: string, phase: 'START' | 'END', extras?: Record<string, unknown>) {
  const pairs = extras
    ? Object.entries(extras)
      .filter((entry) => entry[1] !== undefined && entry[1] !== null && String(entry[1]) !== '')
      .map((entry) => `${entry[0]}=${entry[1]}`)
      .join(' ')
    : '';
  strapi.log.info(`[article-import][${stage}] ${phase}${pairs ? ` ${pairs}` : ''}`);
}

async function processBase64Images(
  html: string,
  tenant: any,
  userId: number | null,
  requestOrigin?: unknown,
): Promise<{ html: string; count: number; uploads: number; reused: number; errors: number; diagnostics: ImageDiagnostic[] }> {
  const document = parseDocument(html, {
    decodeEntities: false,
    lowerCaseTags: false,
    recognizeSelfClosing: true,
    withStartIndices: true,
    withEndIndices: true,
  });

  let count = 0;
  let uploads = 0;
  let reused = 0;
  let errors = 0;
  const diagnostics: ImageDiagnostic[] = [];
  const year = String(new Date().getFullYear());
  const replacements: Array<{ start: number; end: number; value: string }> = [];
  const checksumUrlCache = new Map<string, string>();

  const stack = [...getChildren(document as any)];
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;

    if (node.type === 'tag' && String(node.name || '').toLowerCase() === 'img') {
      const src = text(node?.attribs?.src);
      if (!isBase64ImageDataUri(src)) {
        const children = getChildren(node);
        for (let index = children.length - 1; index >= 0; index -= 1) {
          stack.push(children[index]);
        }
        continue;
      }

      count += 1;
      const imageIndex = count;
      const tagRange = getNodeRange(node);
      const diagnostic: ImageDiagnostic = {
        imageIndex,
        sourceType: 'base64',
        mimeType: '',
        encodedSize: src.length,
        decodedSize: 0,
        checksum: '',
        processingResult: 'failed',
        failureStage: '',
        errorCode: '',
      };

      try {
        if (!tagRange) {
          throw Object.assign(new Error('Không lấy được vị trí thẻ ảnh Base64 trong HTML'), { code: 'HTML_RANGE_MISSING' });
        }

        const tagHtml = html.slice(tagRange.start, tagRange.end + 1);
        const srcRange = findTagAttributeValueRange(tagHtml, 'src');
        if (!srcRange) {
          throw Object.assign(new Error('Không tìm thấy thuộc tính src hợp lệ trên ảnh Base64'), { code: 'IMG_SRC_MISSING' });
        }
        if (!isBase64ImageDataUri(srcRange.value)) {
          throw Object.assign(new Error('src không phải data URI ảnh Base64 hợp lệ'), { code: 'DATA_URI_INVALID' });
        }

        logStage('DECODE_BASE64', 'START', { imageIndex, encodedChars: srcRange.value.length });
        const mimeMatch = srcRange.value.match(/^data:(image\/[^;]+);base64,/i);
        const declaredMime = text(mimeMatch?.[1]).toLowerCase();
        const encodedPayload = srcRange.value.replace(/^data:image\/[^;]+;base64,/i, '').replace(/\s+/g, '');
        const payload = Buffer.from(encodedPayload, 'base64');
        if (!payload.length || payload.length > MAX_FILE_BYTES) {
          throw Object.assign(new Error('Ảnh Base64 không hợp lệ hoặc quá lớn'), { status: 413, code: 'BASE64_SIZE_INVALID' });
        }
        const actualMime = detectMime(payload);
        if (!actualMime || !actualMime.startsWith('image/')) {
          throw Object.assign(new Error('Dữ liệu Base64 không phải ảnh hợp lệ'), { status: 400, code: 'BASE64_IMAGE_INVALID' });
        }
        if (declaredMime && declaredMime !== actualMime) {
          throw Object.assign(new Error('MIME của ảnh Base64 không khớp nội dung'), { status: 400, code: 'BASE64_MIME_MISMATCH' });
        }
        diagnostic.mimeType = actualMime;
        diagnostic.decodedSize = payload.length;
        logStage('DECODE_BASE64', 'END', { imageIndex, bytes: payload.length, mimeType: actualMime });

        logStage('COMPUTE_HASH', 'START', { imageIndex });
        const checksum = crypto.createHash('sha256').update(payload).digest('hex');
        diagnostic.checksum = checksum;
        logStage('COMPUTE_HASH', 'END', { imageIndex, checksum: checksum.slice(0, 12) });

        const cachedUrl = checksumUrlCache.get(checksum);
        if (cachedUrl) {
          const absoluteStart = tagRange.start + srcRange.start;
          const absoluteEnd = tagRange.start + srcRange.end;
          replacements.push({ start: absoluteStart, end: absoluteEnd, value: cachedUrl });
          reused += 1;
          diagnostic.processingResult = 'reused';
          diagnostics.push(diagnostic);
          const children = getChildren(node);
          for (let index = children.length - 1; index >= 0; index -= 1) {
            stack.push(children[index]);
          }
          continue;
        }

        logStage('LOOKUP_MEDIA', 'START', { imageIndex, kind: 'base64' });
        const existing = await storageService.findFileAssetByTenantChecksum(tenant.id, checksum);
        logStage('LOOKUP_MEDIA', 'END', { imageIndex, found: existing?.id ? 'yes' : 'no' });

        let fileAsset = existing;
        if (!fileAsset?.id) {
          const extension = mimeExtension(actualMime);
          const objectKey = `tenants/${slugifyVietnamese(tenant.code)}/article-import/${year}/${checksum}.${extension}`;
          logStage('UPLOAD_MEDIA', 'START', { imageIndex, objectKey });
          fileAsset = await storageService.uploadBufferAtObjectKey({
            tenant,
            objectKey,
            buffer: payload,
            originalName: `${checksum}.${extension}`,
            mimeType: actualMime,
            moduleKey: 'article-import',
            uploadedBy: userId,
            isPublic: true,
            metadata: { provider: 'cogi', checksum, sourceType: 'base64' },
          });
          if (fileAsset?.id) uploads += 1;
          logStage('UPLOAD_MEDIA', 'END', { imageIndex, created: fileAsset?.id ? 'yes' : 'no' });
          diagnostic.processingResult = 'uploaded';
        } else {
          reused += 1;
          diagnostic.processingResult = 'reused';
        }

        const replacementUrl = resolveFileAssetStableUrl(fileAsset, requestOrigin);
        if (!replacementUrl) {
          throw Object.assign(new Error('FileAsset đã xử lý nhưng thiếu URL ổn định'), { code: 'FILE_ASSET_URL_MISSING' });
        }

        checksumUrlCache.set(checksum, replacementUrl);
        const absoluteStart = tagRange.start + srcRange.start;
        const absoluteEnd = tagRange.start + srcRange.end;
        replacements.push({ start: absoluteStart, end: absoluteEnd, value: replacementUrl });
        diagnostics.push(diagnostic);
      } catch (error: any) {
        errors += 1;
        diagnostic.processingResult = 'failed';
        const stage = text(error?.stage).toUpperCase();
        const mappedStage = ['DECODE_BASE64', 'COMPUTE_HASH', 'LOOKUP_MEDIA', 'UPLOAD_MEDIA', 'REWRITE_HTML'].includes(stage)
          ? stage as ImageDiagnostic['failureStage']
          : (diagnostic.failureStage || 'DECODE_BASE64');
        diagnostic.failureStage = mappedStage;
        diagnostic.errorCode = text(error?.code || error?.status || 'BASE64_PROCESS_FAILED');
        diagnostics.push(diagnostic);
        strapi.log.error(
          `[article-import][image] index=${imageIndex} type=base64 result=failed stage=${diagnostic.failureStage || 'UNKNOWN'} code=${diagnostic.errorCode || 'UNKNOWN'} message=${text(error?.message || 'Unknown error')}`,
        );
        continue;
      }
    }

    const children = getChildren(node);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }

  const sorted = replacements.sort((left, right) => right.start - left.start);
  let nextHtml = html;
  for (const replacement of sorted) {
    nextHtml = nextHtml.slice(0, replacement.start) + replacement.value + nextHtml.slice(replacement.end + 1);
  }

  return { html: nextHtml, count, uploads, reused, errors, diagnostics };
}

function resolveLegacyObjectKey(sourceUrl: URL, src: string, profile: SourceProfile): string | null {
  let pathname = '';
  try {
    pathname = decodeURI(new URL(src, sourceUrl).pathname);
  } catch {
    return null;
  }
  const normalized = pathname.replace(/^\/+/, '');
  const roots = Array.isArray(profile.legacyMediaRoots) && profile.legacyMediaRoots.length > 0
    ? profile.legacyMediaRoots
    : normalizeLegacyMediaRoots([], profile.legacyMediaRoot, profile.s3Prefix);

  for (const rule of roots) {
    const root = decodeURI(rule.root).replace(/^\/+|\/+$/g, '');
    if (!normalized.toLowerCase().startsWith(`${root.toLowerCase()}/`)) continue;

    const relative = normalized.slice(root.length + 1).replace(/^\/+/, '');
    if (!relative || relative.split('/').some((segment) => segment === '..' || segment === '.' || segment === '')) {
      return null;
    }
    const prefix = rule.s3Prefix.replace(/^\/+|\/+$/g, '');
    return prefix ? `${prefix}/${relative}` : relative;
  }

  return null;
}

async function fetchBinarySafely(rawUrl: string, profile: SourceProfile): Promise<{ buffer: Buffer; mimeType: string }> {
  const { response } = await fetchResponseSafely(rawUrl, profile, 'image/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.*,application/vnd.ms-excel,application/vnd.ms-powerpoint,application/octet-stream,*/*;q=0.8');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > MAX_FILE_BYTES) {
    throw Object.assign(new Error('File nguồn không hợp lệ hoặc vượt quá giới hạn'), { status: 413 });
  }
  const mimeType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    || detectMime(buffer)
    || 'application/octet-stream';
  return { buffer, mimeType };
}

function isAllowedDocumentMime(mimeType: string, fileName: string): boolean {
  const allowedMime = new Set([
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip',
    'application/x-zip-compressed',
  ]);
  const extension = path.posix.extname(fileName).toLowerCase();
  return allowedMime.has(mimeType) || ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.zip'].includes(extension);
}

async function processLegacyAndDocumentLinks(
  html: string,
  tenant: any,
  userId: number | null,
  profile: SourceProfile,
  sourceUrl: URL,
  requestOrigin?: unknown,
): Promise<{ html: string; uploads: number; reused: number; errors: number }> {
  let uploads = 0;
  let reused = 0;
  let errors = 0;
  let nextHtml = html;
  let mediaCount = 0;

  const srcPattern = /\b(src)=["']([^"']+)["']/gi;
  const sources = Array.from(nextHtml.matchAll(srcPattern));
  for (const match of sources) {
    if (mediaCount >= MAX_FILES) throw Object.assign(new Error('Số file nhập từ URL vượt quá giới hạn'), { status: 413 });
    const full = match[0];
    const src = match[2];
    const absolute = new URL(src, sourceUrl).toString();
    const objectKey = resolveLegacyObjectKey(sourceUrl, src, profile);
    if (!objectKey) continue;

    logStage('LOOKUP_MEDIA', 'START', { kind: 'legacy-src', objectKey });
    const head = await storageService.headS3ObjectAtKey(tenant, objectKey);
    if (head.status === 'ERROR') {
      throw Object.assign(new Error('Không thể kiểm tra Object Key trên S3'), { status: 502 });
    }

    let fileAsset: any = await storageService.findFileAssetByTenantObjectKey(tenant.id, objectKey);
    if (head.exists) {
      if (!fileAsset?.id) {
        const name = path.posix.basename(objectKey);
        logStage('UPLOAD_MEDIA', 'START', { kind: 'register-existing', objectKey });
        fileAsset = await storageService.registerExistingS3Object({
          tenant,
          objectKey,
          originalName: name,
          mimeType: head.mimeType,
          size: head.size,
          moduleKey: 'article-import',
          uploadedBy: userId,
          isPublic: true,
        });
        logStage('UPLOAD_MEDIA', 'END', { kind: 'register-existing', objectKey, created: fileAsset?.id ? 'yes' : 'no' });
      }
      reused += 1;
    } else if (head.status === 'NOT_FOUND' || head.status === 'NOT_S3') {
      const binary = await fetchBinarySafely(absolute, profile);
      const actualMime = detectMime(binary.buffer) || binary.mimeType;
      if (!actualMime.startsWith('image/') && !isAllowedDocumentMime(actualMime, objectKey)) {
        throw Object.assign(new Error('Định dạng Media không nằm trong chính sách cho phép'), { status: 400 });
      }
      try {
        logStage('UPLOAD_MEDIA', 'START', { kind: 'legacy-src', objectKey });
        fileAsset = await storageService.uploadBufferAtObjectKey({
          tenant,
          objectKey,
          buffer: binary.buffer,
          originalName: path.posix.basename(objectKey),
          mimeType: actualMime,
          moduleKey: 'article-import',
          uploadedBy: userId,
          isPublic: true,
          forceObjectKey: true,
        });
        logStage('UPLOAD_MEDIA', 'END', { kind: 'legacy-src', objectKey, created: fileAsset?.id ? 'yes' : 'no' });
      } catch (error) {
        errors += 1;
        throw error;
      }
      uploads += 1;
    } else {
      throw Object.assign(new Error(`Không thể xác định trạng thái legacy media: ${head.status}`), { status: 502, code: 'LEGACY_HEAD_INVALID' });
    }

    if (fileAsset?.url) {
      nextHtml = nextHtml.split(full).join(`src="${resolveFileAssetStableUrl(fileAsset, requestOrigin)}"`);
      mediaCount += 1;
    } else {
      throw Object.assign(new Error('Legacy media đã xử lý nhưng không tạo được FileAsset'), { status: 502, code: 'LEGACY_FILE_ASSET_MISSING' });
    }
  }

  const hrefPattern = /\bhref=["']([^"']+)["']/gi;
  const hrefs = Array.from(nextHtml.matchAll(hrefPattern));
  for (const match of hrefs) {
    if (mediaCount >= MAX_FILES) throw Object.assign(new Error('Số file nhập từ URL vượt quá giới hạn'), { status: 413 });
    const href = match[1];
    const absolute = new URL(href, sourceUrl).toString();
    const fileName = decodeURIComponent(new URL(absolute).pathname.split('/').pop() || '');
    if (!isAllowedDocumentMime('', fileName)) continue;

    const objectKey = resolveLegacyObjectKey(sourceUrl, href, profile);
    let fileAsset: any = null;
    if (objectKey) {
      logStage('LOOKUP_MEDIA', 'START', { kind: 'legacy-href', objectKey });
      const head = await storageService.headS3ObjectAtKey(tenant, objectKey);
      if (head.status === 'ERROR') {
        throw Object.assign(new Error('Không thể kiểm tra Object Key tài liệu trên S3'), { status: 502 });
      }
      fileAsset = await storageService.findFileAssetByTenantObjectKey(tenant.id, objectKey);
      if (head.exists && !fileAsset?.id) {
        logStage('UPLOAD_MEDIA', 'START', { kind: 'register-existing', objectKey });
        fileAsset = await storageService.registerExistingS3Object({
          tenant,
          objectKey,
          originalName: fileName,
          mimeType: head.mimeType,
          size: head.size,
          moduleKey: 'article-import',
          uploadedBy: userId,
          isPublic: true,
        });
        logStage('UPLOAD_MEDIA', 'END', { kind: 'register-existing', objectKey, created: fileAsset?.id ? 'yes' : 'no' });
        reused += 1;
      } else if (head.exists) {
        reused += 1;
      }
      if (!head.exists && (head.status === 'NOT_FOUND' || head.status === 'NOT_S3')) {
        const binary = await fetchBinarySafely(absolute, profile);
        if (!isAllowedDocumentMime(binary.mimeType, fileName)) {
          throw Object.assign(new Error('Định dạng tài liệu không nằm trong chính sách cho phép'), { status: 400 });
        }
        try {
          logStage('UPLOAD_MEDIA', 'START', { kind: 'legacy-href', objectKey });
          fileAsset = await storageService.uploadBufferAtObjectKey({
            tenant,
            objectKey,
            buffer: binary.buffer,
            originalName: fileName,
            mimeType: binary.mimeType,
            moduleKey: 'article-import',
            uploadedBy: userId,
            isPublic: true,
            forceObjectKey: true,
          });
          logStage('UPLOAD_MEDIA', 'END', { kind: 'legacy-href', objectKey, created: fileAsset?.id ? 'yes' : 'no' });
        } catch (error) {
          errors += 1;
          throw error;
        }
        uploads += 1;
      }
    }

    if (!fileAsset?.id) {
      const binary = await fetchBinarySafely(absolute, profile);
      if (!isAllowedDocumentMime(binary.mimeType, fileName)) {
        throw Object.assign(new Error('Định dạng tài liệu không nằm trong chính sách cho phép'), { status: 400 });
      }
      const checksum = crypto.createHash('sha256').update(binary.buffer).digest('hex');
      logStage('LOOKUP_MEDIA', 'START', { kind: 'doc-checksum' });
      const existing = await storageService.findFileAssetByTenantChecksum(tenant.id, checksum);
      logStage('LOOKUP_MEDIA', 'END', { kind: 'doc-checksum', found: existing?.id ? 'yes' : 'no' });
      if (existing?.id) {
        fileAsset = existing;
        reused += 1;
      } else {
        const extension = path.posix.extname(fileName).toLowerCase().replace(/^\./, '') || 'bin';
        const stableKey = `tenants/${slugifyVietnamese(tenant.code)}/article-import/documents/${checksum}.${extension}`;
        try {
          logStage('UPLOAD_MEDIA', 'START', { kind: 'doc-upload', objectKey: stableKey });
          fileAsset = await storageService.uploadBufferAtObjectKey({
            tenant,
            objectKey: stableKey,
            buffer: binary.buffer,
            originalName: fileName,
            mimeType: binary.mimeType,
            moduleKey: 'article-import',
            uploadedBy: userId,
            isPublic: true,
          });
          logStage('UPLOAD_MEDIA', 'END', { kind: 'doc-upload', objectKey: stableKey, created: fileAsset?.id ? 'yes' : 'no' });
        } catch (error) {
          errors += 1;
          throw error;
        }
        uploads += 1;
      }
    }

    if (fileAsset?.url) {
      nextHtml = nextHtml.split(`href="${href}"`).join(`href="${resolveFileAssetStableUrl(fileAsset, requestOrigin)}"`);
      mediaCount += 1;
    } else {
      throw Object.assign(new Error('Tài liệu đã nhận diện nhưng không tạo được FileAsset'), { status: 502, code: 'DOCUMENT_FILE_ASSET_MISSING' });
    }
  }

  return { html: nextHtml, uploads, reused, errors };
}

export async function previewArticleImport(input: { tenantId: number | string; url: unknown; userId: number | null; requestOrigin?: unknown }) {
  const tenant = await strapi.db.query(TENANT_UID).findOne({
    where: { id: input.tenantId },
    select: ['id', 'code', 'storageDefaultConfigId'],
  });
  if (!tenant?.id) throw Object.assign(new Error('Tenant không hợp lệ'), { status: 400 });

  const sourceUrl = normalizeSourceUrl(input.url);
  if (!sourceUrl) throw Object.assign(new Error('URL nguồn không hợp lệ'), { status: 400 });

  const existing = await findExistingSourceArticle(tenant.id, sourceUrl);
  if (existing) {
    return {
      exists: true,
      existingArticle: {
        id: existing.id,
        documentId: existing.documentId,
        title: existing.title,
        slug: existing.slug,
        sourceUrl: existing.sourceUrl,
      },
      article: null,
      media: { base64Images: 0, uploadedNew: 0, reused: 0 },
    };
  }

  const profile = await loadProfile(tenant.id, tenant.code);
  if (!profile.domains.length) {
    throw Object.assign(new Error('Tenant chưa cấu hình Source Profile cho Article Import'), { status: 400 });
  }

  logStage('FETCH_HTML', 'START', { tenantId: tenant.id });
  const fetched = await fetchText(sourceUrl, profile);
  logStage('FETCH_HTML', 'END');
  const html = fetched.html;
  const sourceHtmlBytes = Buffer.byteLength(html, 'utf8');
  logStage('PARSE_DOM', 'START');
  logStage('EXTRACT_ARTICLE', 'START', { selector: profile.contentSelector });
  const extracted = extractArticleSection(html, profile);
  logStage('EXTRACT_ARTICLE', 'END');
  logStage('PARSE_DOM', 'END');
  if (!extracted.contentHtml) {
    throw Object.assign(new Error('Không trích xuất được vùng nội dung Article đáng tin cậy'), { status: 422 });
  }
  const extractedHtmlBytes = Buffer.byteLength(extracted.contentHtml, 'utf8');
  const title = extracted.title;
  if (!title) throw Object.assign(new Error('Không trích xuất được tiêu đề Article'), { status: 422 });

  const imageStatsBefore = collectImageSourceStats(extracted.contentHtml, fetched.finalUrl, profile);
  logStage('EXTRACT_MEDIA', 'START');
  const mediaProcessed = await processBase64Images(extracted.contentHtml, tenant, input.userId, input.requestOrigin);
  const linkedMediaProcessed = await processLegacyAndDocumentLinks(
    mediaProcessed.html,
    tenant,
    input.userId,
    profile,
    fetched.finalUrl,
    input.requestOrigin,
  );
  logStage('EXTRACT_MEDIA', 'END');
  logStage('SANITIZE_HTML', 'START');
  const sanitized = sanitizeArticleHtml(linkedMediaProcessed.html);
  logStage('SANITIZE_HTML', 'END');
  if (!sanitized) throw Object.assign(new Error('Nội dung Article sau xử lý rỗng'), { status: 422 });
  const autoCover = await findAutoCoverCandidate(sanitized, tenant);
  const normalizedHtmlBytes = Buffer.byteLength(sanitized, 'utf8');
  const mediaUploadedNew = mediaProcessed.uploads + linkedMediaProcessed.uploads;
  const mediaReused = mediaProcessed.reused + linkedMediaProcessed.reused;
  const mediaErrors = mediaProcessed.errors + linkedMediaProcessed.errors;
  const descriptionFallback = toShortDescription(sanitized);

  for (const diagnostic of mediaProcessed.diagnostics) {
    strapi.log.info(
      `[article-import][image] index=${diagnostic.imageIndex} type=${diagnostic.sourceType} mime=${diagnostic.mimeType || 'unknown'} encoded=${diagnostic.encodedSize} decoded=${diagnostic.decodedSize} checksum=${diagnostic.checksum ? diagnostic.checksum.slice(0, 12) : 'n/a'} result=${diagnostic.processingResult}${diagnostic.processingResult === 'failed' ? ` stage=${diagnostic.failureStage || 'UNKNOWN'} code=${diagnostic.errorCode || 'UNKNOWN'}` : ''}`,
    );
  }

  strapi.log.info(
    `[article-import] preview stats tenant=${tenant.id} sourceBytes=${sourceHtmlBytes} extractedBytes=${extractedHtmlBytes} images=${imageStatsBefore.total} httpImages=${imageStatsBefore.http} legacyImages=${imageStatsBefore.legacy} base64Images=${imageStatsBefore.base64} otherImages=${imageStatsBefore.other} reused=${mediaReused} uploadedNew=${mediaUploadedNew} mediaErrors=${mediaErrors} normalizedBytes=${normalizedHtmlBytes}`,
  );

  logStage('BUILD_RESPONSE', 'START');
  const response = {
    exists: false,
    existingArticle: null,
    article: {
      title,
      slug: slugifyVietnamese(title),
      description: descriptionFallback,
      seoTitle: title,
      seoDescription: '',
      seoKeywords: '',
      authorId: '',
      categoryId: '',
      publicAt: extracted.date,
      publishState: 'draft',
      sourceUrl,
      cover: autoCover ? {
        fileAssetId: autoCover.fileAssetId,
        fileAssetRef: `fa:${autoCover.fileAssetId}`,
        url: resolveFileAssetStableUrl({ id: autoCover.fileAssetId, url: autoCover.url }, input.requestOrigin),
        name: autoCover.name,
        mimeType: autoCover.mimeType,
        size: autoCover.size,
      } : null,
      blocks: [
        {
          __component: 'shared.rich-text',
          body: sanitized,
        },
      ],
    },
    media: {
      base64Images: mediaProcessed.count,
      uploadedNew: mediaUploadedNew,
      reused: mediaReused,
    },
    debug: {
      sourceHtmlBytes,
      extractedHtmlBytes,
      totalImages: imageStatsBefore.total,
      httpImages: imageStatsBefore.http,
      legacyImages: imageStatsBefore.legacy,
      base64Images: mediaProcessed.count,
      mediaReused,
      mediaUploadedNew,
      mediaErrors,
      normalizedHtmlBytes,
      imageDiagnostics: mediaProcessed.diagnostics,
    },
  };
  logStage('BUILD_RESPONSE', 'END');
  return response;
}
