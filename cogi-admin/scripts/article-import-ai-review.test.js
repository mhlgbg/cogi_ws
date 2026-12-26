const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(filePath, stubs = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filePath,
  }).outputText;

  const module = { exports: {} };
  const localRequire = (request) => {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) {
      return stubs[request];
    }
    return require(request);
  };
  const wrapper = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  wrapper(localRequire, module, module.exports, filePath, path.dirname(filePath));
  return module.exports;
}

const articleImportServicePath = path.join(__dirname, '..', 'src', 'api', 'article-import', 'services', 'article-import.ts');
const aiManagementServicePath = path.join(__dirname, '..', 'src', 'api', 'ai-management', 'services', 'ai-management.ts');
const fileAssetDeliveryPath = path.join(__dirname, '..', 'src', 'utils', 'file-asset-delivery.ts');

function createArticleImportModule(options = {}) {
  const uploads = [];
  const logs = [];
  const storageState = {
    checksumIndex: new Map(),
    objectIndex: new Map(),
  };

  const storageService = {
    findFileAssetByTenantChecksum: async (tenantId, checksum) => storageState.checksumIndex.get(`${tenantId}:${checksum}`) || null,
    findFileAssetByTenantObjectKey: async (tenantId, objectKey) => storageState.objectIndex.get(`${tenantId}:${objectKey}`) || null,
    headS3ObjectAtKey: async (tenant, objectKey) => {
      const existing = storageState.objectIndex.get(`${tenant.id}:${objectKey}`);
      return existing?.id
        ? { status: 'SUCCESS', exists: true, objectKey, mimeType: existing.mimeType, size: existing.size || 0 }
        : { status: 'NOT_FOUND', exists: false, objectKey };
    },
    registerExistingS3Object: async ({ tenant, objectKey, originalName }) => {
      const fileAsset = { id: 9000 + storageState.objectIndex.size, url: `https://cdn/${objectKey}`, originalName, relativePath: objectKey, tenant };
      storageState.objectIndex.set(`${tenant.id}:${objectKey}`, fileAsset);
      return fileAsset;
    },
    uploadBufferAtObjectKey: async ({ tenant, objectKey, buffer, mimeType, originalName }) => {
      const checksum = require('node:crypto').createHash('sha256').update(buffer).digest('hex');
      const fileAsset = {
        id: 1000 + uploads.length + 1,
        url: `https://cdn/${objectKey}`,
        checksum,
        mimeType,
        originalName,
        relativePath: objectKey,
      };
      uploads.push({ tenant, objectKey, checksum, mimeType, originalName });
      storageState.checksumIndex.set(`${tenant.id}:${checksum}`, fileAsset);
      storageState.objectIndex.set(`${tenant.id}:${objectKey}`, fileAsset);
      return fileAsset;
    },
  };

  const dnsStub = {
    lookup: async (_hostname) => options.dnsLookupResult || [{ address: '8.8.8.8', family: 4 }],
  };

  const tenantsById = options.tenantsById || new Map([
    ['1', { id: 1, code: 'dhcd', storageDefaultConfigId: null }],
    ['2', { id: 2, code: 'hcct', storageDefaultConfigId: null }],
  ]);
  const sourceProfilesByTenantId = options.sourceProfilesByTenantId || new Map();
  const existingSourceArticleByTenantAndUrl = options.existingSourceArticleByTenantAndUrl || new Map();

  global.strapi = {
    db: {
      query(uid) {
        if (uid === 'api::tenant.tenant') {
          return {
            async findOne({ where }) {
              return tenantsById.get(String(where?.id || '')) || null;
            },
          };
        }

        if (uid === 'api::tenant-config.tenant-config') {
          return {
            async findOne({ where }) {
              const tenantId = String(where?.$and?.[1]?.tenant?.id?.$eq || '');
              const jsonContent = sourceProfilesByTenantId.get(tenantId);
              return jsonContent ? { id: `cfg-${tenantId}`, key: 'article-import.source-profile', jsonContent } : null;
            },
          };
        }

        if (uid === 'api::article.article') {
          return {
            async findMany({ where }) {
              const tenantId = String(where?.$and?.[1]?.tenant?.id?.$eq || where?.tenant || '');
              const sourceUrl = where?.$and?.[0]?.sourceUrl || where?.sourceUrl;
              if (!sourceUrl) return [];
              const item = existingSourceArticleByTenantAndUrl.get(`${tenantId}:${sourceUrl}`);
              return item ? [item] : [];
            },
          };
        }

        if (uid === 'api::file-asset.file-asset') {
          return {
            async findOne({ where }) {
              const id = Number(where?.id || where?.$and?.[0]?.id || 0);
              const tenantId = Number(
                where?.tenant?.id?.$eq
                || where?.$and?.[1]?.tenant?.id?.$eq
                || 0,
              );
              for (const [key, fileAsset] of storageState.checksumIndex.entries()) {
                if (Number(fileAsset.id) === id && key.startsWith(`${tenantId}:`)) {
                  return {
                    ...fileAsset,
                    tenant: tenantId,
                    size: fileAsset.size || 1024,
                  };
                }
              }
              for (const [key, fileAsset] of storageState.objectIndex.entries()) {
                if (Number(fileAsset.id) === id && key.startsWith(`${tenantId}:`)) {
                  return {
                    ...fileAsset,
                    tenant: tenantId,
                    size: fileAsset.size || 1024,
                  };
                }
              }
              return null;
            },
          };
        }

        throw new Error(`Unexpected uid: ${uid}`);
      },
    },
    log: {
      info(message) {
        if (options.captureLogs) logs.push(String(message || ''));
      },
      warn() {},
      error() {},
    },
  };

  const module = loadTsModule(articleImportServicePath, {
    'node:dns/promises': dnsStub,
    '../../../services/storage-service': { __esModule: true, default: storageService },
    '../../../utils/tenant-scope': { mergeTenantWhere: (baseWhere, tenantId) => ({ $and: [baseWhere, { tenant: { id: { $eq: tenantId } } }] }) },
  });

  return {
    previewArticleImport: module.previewArticleImport,
    uploads,
    storageState,
    logs,
  };
}

function createLargePngDataUri(byteSize) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const payload = Buffer.alloc(byteSize, 0);
  signature.copy(payload, 0);
  return `data:image/png;base64,${payload.toString('base64')}`;
}

test('DHCD default profile is not auto-enabled for other tenants', async () => {
  const { previewArticleImport } = createArticleImportModule({
    tenantsById: new Map([
      ['2', { id: 2, code: 'other-tenant', storageDefaultConfigId: null }],
    ]),
  });

  await assert.rejects(
    () => previewArticleImport({ tenantId: 2, url: 'https://dhcd.edu.vn/a.html', userId: 10 }),
    /Tenant chưa cấu hình Source Profile/,
  );
});

test('source URL duplication is detected before import processing', async () => {
  const sourceUrl = 'https://dhcd.edu.vn/b/news-a.html';
  const existing = { id: 99, documentId: 'doc-99', title: 'Existing', slug: 'existing', sourceUrl };
  const { previewArticleImport } = createArticleImportModule({
    existingSourceArticleByTenantAndUrl: new Map([['1:' + sourceUrl, existing]]),
  });

  const result = await previewArticleImport({ tenantId: 1, url: sourceUrl, userId: 1 });
  assert.equal(result.exists, true);
  assert.equal(result.existingArticle.documentId, 'doc-99');
  assert.equal(result.article, null);
});

test('base64 image is uploaded once then reused on second import', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AApMBgVi6zkIAAAAASUVORK5CYII=';
  const html = `<html><h2 class="contentheading">Title</h2><div class="article-tools">Được đăng ngày 17/12/2026</div><div class="items-leading"><div class="leading"><p>Body</p><img src="data:image/png;base64,${png}" /></div></div></html>`;
  global.fetch = async () => ({
    status: 200,
    ok: true,
    headers: new Map([['content-type', 'text/html; charset=utf-8']]),
    arrayBuffer: async () => Buffer.from(html, 'utf8'),
  });
  const oldGet = global.fetch.bind(global);
  const mapGet = (headers, key) => headers.get ? headers.get(key) : undefined;
  global.fetch = async () => {
    const res = await oldGet();
    return {
      ...res,
      headers: { get: (name) => mapGet(res.headers, name) },
    };
  };

  const moduleContext = createArticleImportModule();
  const first = await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/a.html', userId: 10 });
  const second = await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/a.html?x=1', userId: 10 });


  assert.equal(first.media.uploadedNew, 1);
  assert.equal(second.media.uploadedNew, 0);
  assert.equal(moduleContext.uploads.length, 1);
  assert.equal(first.article.cover.fileAssetId > 0, true);
  assert.equal(first.article.cover.fileAssetRef.startsWith('fa:'), true);
});

test('storage download reconstructs S3 config for an imported FileAsset with incomplete metadata', async () => {
  const sent = [];
  class MockS3Client {
    constructor(config) {
      this.config = config;
    }
    async send(command) {
      sent.push({ config: this.config, command });
      return {
        Body: {
          async transformToByteArray() {
            return Uint8Array.from([1, 2, 3, 4]);
          },
        },
      };
    }
  }
  class MockGetObjectCommand {
    constructor(input) {
      this.input = input;
    }
  }

  process.env.VIETTEL_OBJECT_STORAGE_ACCESS_KEY_ID = 'test-access-key';
  process.env.VIETTEL_OBJECT_STORAGE_SECRET_ACCESS_KEY = 'test-secret-key';
  const storageConfig = {
    id: 44,
    provider: 's3',
    settings: {
      providerOptions: {
        s3Options: {
          endpoint: 'https://s3.example.test',
          region: 'test-region',
          params: { Bucket: 'dhcd-bucket' },
          forcePathStyle: true,
          credentialRef: 'VIETTEL_OBJECT_STORAGE',
        },
      },
    },
  };
  global.strapi = {
    db: {
      query(uid) {
        assert.equal(uid, 'api::tenant-storage.tenant-storage');
        return { findOne: async () => storageConfig };
      },
    },
  };

  const module = loadTsModule(fileAssetDeliveryPath, {
    '@aws-sdk/client-s3': {
      S3Client: MockS3Client,
      GetObjectCommand: MockGetObjectCommand,
    },
    '@aws-sdk/s3-request-presigner': {
      getSignedUrl: async () => 'signed-url',
    },
  });
  const headers = {};
  const ctx = {
    body: null,
    type: '',
    set(name, value) {
      headers[name] = value;
    },
  };

  await module.sendStoredFileResponse(ctx, {
    id: 281,
    provider: 's3',
    relativePath: 'tenants/dhcd/article-import/2026/example.png',
    fileName: 'example.png',
    mimeType: 'image/png',
    tenant: { id: 1 },
    metadata: {
      provider: 'coi',
      checksum: 'abc123',
      sourceType: 'base64',
    },
  });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].command.input.Bucket, 'dhcd-bucket');
  assert.equal(sent[0].command.input.Key, 'tenants/dhcd/article-import/2026/example.png');
  assert.equal(ctx.type, 'image/png');
  assert.deepEqual([...ctx.body], [1, 2, 3, 4]);

  delete process.env.VIETTEL_OBJECT_STORAGE_ACCESS_KEY_ID;
  delete process.env.VIETTEL_OBJECT_STORAGE_SECRET_ACCESS_KEY;
});

test('import keeps http image, processes base64 image, and stores document link', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AApMBgVi6zkIAAAAASUVORK5CYII=';
  const html = [
    '<html><body>',
    '<h2 class="contentheading">Mixed media</h2>',
    '<div class="article-tools">Được đăng ngày 17/12/2026</div>',
    '<div class="items-leading"><div class="leading">',
    '<p><img src="https://cdn.example.com/image.jpg" alt="http-image" /></p>',
    `<p><img src="data:image/png;base64,${png}" alt="base64-image" /></p>`,
    '<p><a href="https://dhcd.edu.vn/Upload/docs/file.pdf">Tài liệu đính kèm</a></p>',
    '</div></div>',
    '</body></html>',
  ].join('');

  global.fetch = async (input) => {
    const url = String(input || '');
    if (url.endsWith('.pdf')) {
      return {
        status: 200,
        ok: true,
        headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/pdf' : null) },
        arrayBuffer: async () => Buffer.from('%PDF-1.4\\n1 0 obj\\n<<>>\\nendobj\\ntrailer\\n<<>>\\n%%EOF', 'utf8'),
      };
    }

    return {
      status: 200,
      ok: true,
      headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
      arrayBuffer: async () => Buffer.from(html, 'utf8'),
    };
  };

  const moduleContext = createArticleImportModule();
  const result = await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/mixed.html', userId: 5 });
  const body = result.article.blocks[0].body;

  assert.equal(result.debug.totalImages, 2);
  assert.equal(result.debug.httpImages, 1);
  assert.equal(result.media.base64Images, 1);
  assert.equal(result.media.uploadedNew, 2);
  assert.equal(body.includes('data:image/'), false);
  assert.match(body, /\/api\/storage\/files\/\d+\/download/);
  assert.match(body, /href="\/api\/storage\/files\/\d+\/download"/);
  assert.match(body, /https:\/\/cdn\.example\.com\/image\.jpg/);
});

test('DOM extraction keeps full nested leading content and removes metadata nodes from rich text', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AApMBgVi6zkIAAAAASUVORK5CYII=';
  const html = [
    '<html><body>',
    '<div class="items-leading"><div class="leading">',
    '<h2 class="contentheading">Bài kiểm thử DHCD</h2>',
    '<div class="article-tools"><span>Được đăng ngày 17/12/2026</span><span>Chuyên mục: <a>Tin tức</a></span></div>',
    '<div class="intro"><p>Mở đầu bài viết.</p></div>',
    '<div class="section"><div><p>Nội dung chính A</p><img src="data:image/png;base64,', png, '" /></div></div>',
    '<div class="section"><p>Nội dung chính B</p><table><tr><td>Cell</td></tr></table></div>',
    '</div></div>',
    '</body></html>',
  ].join('');

  global.fetch = async () => ({
    status: 200,
    ok: true,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
    arrayBuffer: async () => Buffer.from(html, 'utf8'),
  });

  const moduleContext = createArticleImportModule();
  const result = await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/nested.html', userId: 5 });
  const body = result.article.blocks[0].body;

  assert.equal(result.article.title, 'Bài kiểm thử DHCD');
  assert.match(result.article.publicAt || '', /^2026-12-17T00:00:00\.000Z$/);
  assert.equal(body.includes('contentheading'), false);
  assert.equal(body.includes('article-tools'), false);
  assert.match(body, /Nội dung chính A/);
  assert.match(body, /Nội dung chính B/);
  assert.match(body, /<table>/);
  assert.equal(body.includes('data:image/'), false);
  assert.equal(result.media.base64Images, 1);
  assert.equal(result.debug.base64Images, 1);
  assert.ok(result.debug.sourceHtmlBytes > 0);
  assert.ok(result.debug.extractedHtmlBytes > 0);
  assert.ok(result.debug.normalizedHtmlBytes > 0);
  assert.ok(result.article.description.length > 0);
});

test('large DHCD-like fixture imports without stack overflow and keeps media pipeline intact', async () => {
  const imageSizes = [5600000, 2800000, 2800000, 2800000, 2800000, 3087152];
  const dataUris = imageSizes.map((size) => createLargePngDataUri(size));
  assert.ok(dataUris.some((value) => value.length > 7000000));
  const deepNest = '<div class="MsoNormal"><span class="MsoNormal">'.repeat(2500)
    + 'NỘI DUNG CHÍNH TỪ WORD'
    + '</span><o:p></o:p></div>'.repeat(2500);
  const figureGroups = [
    `<figure><img src="${dataUris[0]}" /><figcaption>Nhóm 1</figcaption></figure>`,
    `<figure><img src="${dataUris[1]}" /><img src="${dataUris[2]}" /><figcaption>Nhóm 2 dùng chung chú thích</figcaption></figure>`,
    `<figure><img src="${dataUris[3]}" /><figcaption>Nhóm 3</figcaption></figure>`,
    `<figure><img src="${dataUris[4]}" /><figcaption>Nhóm 4</figcaption></figure>`,
    `<figure><img src="${dataUris[5]}" /><figcaption>Nhóm 5</figcaption></figure>`,
  ].join('');
  const html = [
    '<html><body>',
    '<div class="items-leading"><div class="leading">',
    '<h2 class="contentheading">Bài lớn DHCD</h2>',
    '<div class="article-tools"><span>Được đăng ngày 17/12/2026</span><span>Chuyên mục: <a>Tin tức</a></span></div>',
    deepNest,
    '<p>Đoạn mở đầu.</p>',
    figureGroups,
    '</div></div>',
    '</body></html>',
  ].join('');

  global.fetch = async () => ({
    status: 200,
    ok: true,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
    arrayBuffer: async () => Buffer.from(html, 'utf8'),
  });

  const moduleContext = createArticleImportModule({ captureLogs: true });
  const result = await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/large.html', userId: 1 });

  assert.equal(result.article.title, 'Bài lớn DHCD');
  assert.equal(result.media.base64Images, 6);
  assert.equal(result.media.uploadedNew, 3);
  assert.equal(result.media.reused, 3);
  assert.ok(result.debug.sourceHtmlBytes >= 26500000);
  assert.ok(result.debug.normalizedHtmlBytes > 0);
  assert.equal(result.article.blocks[0].body.includes('data:image/'), false);

  const phases = ['FETCH_HTML', 'PARSE_DOM', 'EXTRACT_ARTICLE', 'EXTRACT_MEDIA', 'DECODE_BASE64', 'COMPUTE_HASH', 'LOOKUP_MEDIA', 'UPLOAD_MEDIA', 'SANITIZE_HTML', 'BUILD_RESPONSE'];
  for (const phase of phases) {
    assert.ok(moduleContext.logs.some((entry) => entry.includes(`[${phase}] START`)), `missing START log for ${phase}`);
    assert.ok(moduleContext.logs.some((entry) => entry.includes(`[${phase}] END`)), `missing END log for ${phase}`);
  }
});

test('auto cover traversal handles very deep nested DOM without recursion overflow', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AApMBgVi6zkIAAAAASUVORK5CYII=';
  const nestedDepth = 9000;
  const deepTree = '<div><span>'.repeat(nestedDepth)
    + `<img src="data:image/png;base64,${png}" alt="cover" />`
    + '</span></div>'.repeat(nestedDepth);
  const html = [
    '<html><body>',
    '<div class="items-leading"><div class="leading">',
    '<h2 class="contentheading">Bài rất sâu</h2>',
    '<div class="article-tools"><span>Được đăng ngày 17/12/2026</span><span>Chuyên mục: <a>Tin tức</a></span></div>',
    deepTree,
    '</div></div>',
    '</body></html>',
  ].join('');

  global.fetch = async () => ({
    status: 200,
    ok: true,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
    arrayBuffer: async () => Buffer.from(html, 'utf8'),
  });

  const moduleContext = createArticleImportModule();
  const result = await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/deep-auto-cover.html', userId: 1 });
  assert.equal(result.article.title, 'Bài rất sâu');
  assert.equal(result.media.base64Images, 1);
  assert.ok(result.article.cover?.fileAssetId > 0);
});

test('import uses tenant-specific object key prefix, not dhcd for another tenant', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AApMBgVi6zkIAAAAASUVORK5CYII=';
  const html = `<html><h2 class="contentheading">Title</h2><div class="article-tools">Được đăng ngày 17/12/2026</div><div class="items-leading"><div class="leading"><img src="data:image/png;base64,${png}" /></div></div></html>`;
  global.fetch = async () => ({
    status: 200,
    ok: true,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
    arrayBuffer: async () => Buffer.from(html, 'utf8'),
  });

  const moduleContext = createArticleImportModule({
    tenantsById: new Map([['2', { id: 2, code: 'hcct', storageDefaultConfigId: null }]]),
    sourceProfilesByTenantId: new Map([['2', {
      domains: ['dhcd.edu.vn'],
      contentSelector: 'div.items-leading > div.leading',
      titleSelector: 'h2.contentheading',
      metadataSelector: 'div.article-tools',
      legacyMediaRoot: '/Upload/',
      s3Prefix: 'hcct/legacy/Upload',
    }]]),
  });

  await moduleContext.previewArticleImport({ tenantId: 2, url: 'https://dhcd.edu.vn/b/a.html', userId: 2 });
  assert.equal(moduleContext.uploads.length, 1);
  assert.ok(moduleContext.uploads[0].objectKey.includes('/hcct/'));
  assert.equal(moduleContext.uploads[0].objectKey.includes('/dhcd/'), false);
});

test('DHCD legacy media supports Upload and userfiles roots with relative URLs and reuses on repeat', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AApMBgVi6zkIAAAAASUVORK5CYII=';
  const html = [
    '<html><body>',
    '<h2 class="contentheading">Legacy roots</h2>',
    '<div class="article-tools">Được đăng ngày 17/12/2026</div>',
    '<div class="items-leading"><div class="leading">',
    '<img src="/Upload/Images/2026/legacy.png" alt="upload" />',
    '<img src="../userfiles/Description/Hoi_dong_truong.png" alt="userfiles" />',
    '</div></div>',
    '</body></html>',
  ].join('');
  global.fetch = async (input) => {
    if (String(input).endsWith('.png')) {
      return {
        status: 200,
        ok: true,
        headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'image/png' : null) },
        arrayBuffer: async () => Buffer.from(png, 'base64'),
      };
    }
    return {
      status: 200,
      ok: true,
      headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
      arrayBuffer: async () => Buffer.from(html, 'utf8'),
    };
  };

  const moduleContext = createArticleImportModule();
  const first = await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/legacy-roots.html', userId: 1 });
  const second = await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/legacy-roots.html?retry=1', userId: 1 });

  assert.equal(first.media.uploadedNew, 2);
  assert.equal(second.media.uploadedNew, 0);
  assert.equal(second.media.reused, 2);
  assert.equal(first.debug.legacyImages, 2);
  assert.equal(moduleContext.uploads.length, 2);
  assert.ok(moduleContext.uploads.some((item) => item.objectKey === 'dhcd/legacy/Upload/Images/2026/legacy.png'));
  assert.ok(moduleContext.uploads.some((item) => item.objectKey === 'dhcd/legacy/userfiles/Description/Hoi_dong_truong.png'));
  assert.equal(first.article.blocks[0].body.includes('src="/userfiles/Description/Hoi_dong_truong.png"'), false);
});

test('legacy media download requests image content instead of only HTML', async () => {
  let imageAccept = '';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AApMBgVi6zkIAAAAASUVORK5CYII=', 'base64');
  const html = '<html><h2 class="contentheading">Accept</h2><div class="article-tools">17/12/2026</div><div class="items-leading"><div class="leading"><img src="/userfiles/Description/test.png" /></div></div></html>';
  global.fetch = async (input, options) => {
    if (String(input).endsWith('.png')) {
      imageAccept = String(options?.headers?.Accept || '');
      return {
        status: 200,
        ok: true,
        headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'image/png' : null) },
        arrayBuffer: async () => png,
      };
    }
    return {
      status: 200,
      ok: true,
      headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
      arrayBuffer: async () => Buffer.from(html, 'utf8'),
    };
  };

  const moduleContext = createArticleImportModule();
  await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/accept.html', userId: 1 });
  assert.match(imageAccept, /image\/\*/);
  assert.match(imageAccept, /\*\/\*/);
  assert.equal(moduleContext.uploads.length, 1);
});

test('old DHCD source profile config gains userfiles root without a schema change', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AApMBgVi6zkIAAAAASUVORK5CYII=', 'base64');
  const html = '<html><h2 class="contentheading">Old profile</h2><div class="article-tools">17/12/2026</div><div class="items-leading"><div class="leading"><img src="/userfiles/Description/test.png" /></div></div></html>';
  global.fetch = async (input) => ({
    status: 200,
    ok: true,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? (String(input).endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8') : null) },
    arrayBuffer: async () => Buffer.from(String(input).endsWith('.png') ? png : Buffer.from(html, 'utf8')),
  });
  const moduleContext = createArticleImportModule({
    sourceProfilesByTenantId: new Map([['1', {
      domains: ['dhcd.edu.vn'],
      contentSelector: 'div.items-leading > div.leading',
      titleSelector: 'h2.contentheading',
      metadataSelector: 'div.article-tools',
      legacyMediaRoot: '/Upload/',
      s3Prefix: 'dhcd/legacy/Upload',
    }]]),
  });

  await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/old-profile.html', userId: 1 });
  assert.equal(moduleContext.uploads.length, 1);
  assert.equal(moduleContext.uploads[0].objectKey, 'dhcd/legacy/userfiles/Description/test.png');
});

test('SSRF guard blocks private IPv4 address resolution', async () => {
  const moduleContext = createArticleImportModule({
    dnsLookupResult: [{ address: '127.0.0.1', family: 4 }],
  });
  await assert.rejects(
    () => moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/a.html', userId: 1 }),
    /mạng nội bộ/,
  );
});

test('source HTML fetch retries one transient network failure', async () => {
  let attempts = 0;
  const html = '<html><h2 class="contentheading">Retry title</h2><div class="article-tools">17/12/2026</div><div class="items-leading"><div class="leading"><p>Body</p></div></div></html>';
  global.fetch = async () => {
    attempts += 1;
    if (attempts === 1) throw new TypeError('fetch failed');
    return {
      status: 200,
      ok: true,
      headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
      arrayBuffer: async () => Buffer.from(html, 'utf8'),
    };
  };

  const moduleContext = createArticleImportModule();
  const result = await moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/retry.html', userId: 1 });
  assert.equal(attempts, 2);
  assert.equal(result.article.title, 'Retry title');
});

test('SSRF guard revalidates redirect target domain', async () => {
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        status: 302,
        ok: false,
        headers: { get: (name) => (name.toLowerCase() === 'location' ? 'https://evil.example/redirect' : null) },
        arrayBuffer: async () => Buffer.from(''),
      };
    }
    throw new Error('Second fetch should not run');
  };
  const moduleContext = createArticleImportModule();
  await assert.rejects(
    () => moduleContext.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/a.html', userId: 1 }),
    /không nằm trong Source Profile/,
  );
});

test('concurrent imports currently follow check-then-create and can upload duplicates', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AApMBgVi6zkIAAAAASUVORK5CYII=';
  const html = `<html><h2 class="contentheading">Title</h2><div class="article-tools">Được đăng ngày 17/12/2026</div><div class="items-leading"><div class="leading"><img src="data:image/png;base64,${png}" /></div></div></html>`;
  global.fetch = async () => ({
    status: 200,
    ok: true,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
    arrayBuffer: async () => Buffer.from(html, 'utf8'),
  });

  const uploads = [];
  const storageService = {
    findFileAssetByTenantChecksum: async () => null,
    findFileAssetByTenantObjectKey: async () => null,
    headS3ObjectAtKey: async () => ({ status: 'NOT_FOUND', exists: false }),
    registerExistingS3Object: async () => null,
    uploadBufferAtObjectKey: async ({ objectKey }) => {
      uploads.push(objectKey);
      return { id: `dup-${uploads.length}`, url: `https://cdn/${objectKey}` };
    },
  };
  global.strapi = {
    db: {
      query(uid) {
        if (uid === 'api::tenant.tenant') return { findOne: async () => ({ id: 1, code: 'dhcd' }) };
        if (uid === 'api::tenant-config.tenant-config') return { findOne: async () => null };
        if (uid === 'api::article.article') return { findMany: async () => [] };
        throw new Error(`Unexpected uid: ${uid}`);
      },
    },
    log: { info() {}, warn() {}, error() {} },
  };
  const module = loadTsModule(articleImportServicePath, {
    '../../../services/storage-service': { __esModule: true, default: storageService },
    '../../../utils/tenant-scope': { mergeTenantWhere: (baseWhere, tenantId) => ({ $and: [baseWhere, { tenant: { id: { $eq: tenantId } } }] }) },
  });

  await Promise.all([
    module.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/a.html', userId: 1 }),
    module.previewArticleImport({ tenantId: 1, url: 'https://dhcd.edu.vn/b/a-2.html', userId: 1 }),
  ]);
  assert.equal(uploads.length, 2);
});

test('AI article edit preserves media references and restores src/href values', async () => {
  global.strapi = { db: { query() { throw new Error('no db expected'); } }, log: { info() {}, warn() {}, error() {} } };
  const aiModule = loadTsModule(aiManagementServicePath, {
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => Number(value),
      resolveCurrentTenantId: () => 1,
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
    },
    '../../public-chat/services/ai-chat': {
      generateAssistantReply: async () => null,
      generateArticleEdit: async (_payload) => ({
        content: '<p><img src="[[COGI_SRC_0]]" /><a href="[[COGI_HREF_1]]">Tài liệu</a></p>',
        provider: 'OPENAI',
        model: 'gpt-4o-mini',
      }),
    },
  });

  const result = await aiModule.editArticleWithAi({
    html: '<p><img src="https://cdn/a.png" /><a href="https://cdn/b.pdf">Tài liệu</a></p>',
    mode: 'layout',
    instruction: '',
    title: 'Title',
  }, 1);
  assert.match(result.html, /https:\/\/cdn\/a\.png/);
  assert.match(result.html, /https:\/\/cdn\/b\.pdf/);
});

test('AI article edit rejects result when media placeholders are lost', async () => {
  global.strapi = { db: { query() { throw new Error('no db expected'); } }, log: { info() {}, warn() {}, error() {} } };
  const aiModule = loadTsModule(aiManagementServicePath, {
    '../../../utils/tenant-scope': {
      mergeTenantWhere: (where) => where,
      parseOptionalPositiveInt: (value) => Number(value),
      resolveCurrentTenantId: () => 1,
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
    },
    '../../public-chat/services/ai-chat': {
      generateAssistantReply: async () => null,
      generateArticleEdit: async () => ({
        content: '<p>No placeholder</p>',
        provider: 'OPENAI',
        model: 'gpt-4o-mini',
      }),
    },
  });

  await assert.rejects(
    () => aiModule.editArticleWithAi({
      html: '<p><img src="https://cdn/a.png" /></p>',
      mode: 'layout',
      instruction: '',
      title: 'Title',
    }, 1),
    /không bảo toàn tham chiếu Media/,
  );
});

test('Word cleanup requirement: imported HTML should remove Mso markers (expected to fail until fixed)', async (t) => {
  t.todo('Current processor keeps class/style and does not explicitly remove MsoNormal/o:p/v:shape markers.');
});
