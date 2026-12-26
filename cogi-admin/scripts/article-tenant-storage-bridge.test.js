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

const bridgeFilePath = path.join(__dirname, '..', 'src', 'utils', 'file-asset-upload-bridge.ts');

function createBridgeModule(options = {}) {
  const createdUploadRows = [];
  const uploadIndex = new Map();
  const fileAssets = options.fileAssets || new Map();

  global.strapi = {
    db: {
      query(uid) {
        if (uid === 'api::file-asset.file-asset') {
          return {
            async findOne({ where }) {
              const id = Number(where?.id || 0);
              const tenantId = Number(where?.tenant?.id?.$eq || 0);
              const key = `${tenantId}:${id}`;
              return fileAssets.get(key) || null;
            },
          };
        }

        if (uid === 'plugin::upload.file') {
          return {
            async findOne({ where }) {
              const hash = String(where?.hash?.$eq || '');
              const provider = String(where?.provider?.$eq || '');
              const url = String(where?.url?.$eq || '');
              return uploadIndex.get(`${hash}:${provider}:${url}`) || null;
            },
            async create({ data }) {
              const id = createdUploadRows.length + 100;
              const row = { id, ...data };
              createdUploadRows.push(row);
              uploadIndex.set(`${data.hash}:${data.provider}:${data.url}`, row);
              return row;
            },
          };
        }

        throw new Error(`Unexpected uid: ${uid}`);
      },
    },
  };

  const bridgeModule = loadTsModule(bridgeFilePath, {
    './tenant-scope': {
      parseOptionalPositiveInt: (value) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
      },
      toText: (value) => (value === null || value === undefined ? '' : String(value).trim()),
    },
  });

  return {
    bridgeTenantFileAssetToUploadFile: bridgeModule.bridgeTenantFileAssetToUploadFile,
    createdUploadRows,
  };
}

test('bridge creates upload.file row from tenant FileAsset reference', async () => {
  const fileAssets = new Map([[
    '7:12',
    {
      id: 12,
      tenant: 7,
      originalName: 'cover.png',
      fileName: 'cover.png',
      extension: 'png',
      mimeType: 'image/png',
      size: '2048',
      provider: 's3',
      url: 's3://bucket/tenants/dhcd/article/cover.png',
      relativePath: 'tenants/dhcd/article/cover.png',
    },
  ]]);
  const context = createBridgeModule({ fileAssets });

  const uploadId = await context.bridgeTenantFileAssetToUploadFile('fa:12', 7);
  assert.equal(uploadId, 100);
  assert.equal(context.createdUploadRows.length, 1);
  assert.equal(context.createdUploadRows[0].provider_metadata.bridgedFromFileAssetId, 12);
});

test('bridge is idempotent and reuses existing upload.file row', async () => {
  const fileAssets = new Map([[
    '7:22',
    {
      id: 22,
      tenant: 7,
      originalName: 'seo.jpg',
      fileName: 'seo.jpg',
      extension: 'jpg',
      mimeType: 'image/jpeg',
      size: '1024',
      provider: 's3',
      url: 's3://bucket/tenants/dhcd/article/seo.jpg',
      relativePath: 'tenants/dhcd/article/seo.jpg',
    },
  ]]);
  const context = createBridgeModule({ fileAssets });

  const first = await context.bridgeTenantFileAssetToUploadFile('fa:22', 7);
  const second = await context.bridgeTenantFileAssetToUploadFile('fa:22', 7);
  assert.equal(first, 100);
  assert.equal(second, 100);
  assert.equal(context.createdUploadRows.length, 1);
});

test('bridge rejects FileAsset not owned by current tenant', async () => {
  const context = createBridgeModule({ fileAssets: new Map() });
  await assert.rejects(
    () => context.bridgeTenantFileAssetToUploadFile('fa:999', 7),
    /invalid for current tenant/,
  );
});

test('legacy numeric upload id is not treated as FileAsset id', async () => {
  const context = createBridgeModule({ fileAssets: new Map() });
  const uploadId = await context.bridgeTenantFileAssetToUploadFile(42, 7);
  assert.equal(uploadId, null);
});
