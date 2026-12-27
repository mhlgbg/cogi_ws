const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

function loadController(stubs = {}) {
  const filePath = path.join(__dirname, '..', 'src', 'api', 'storage', 'controllers', 'storage.ts');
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
  return module.exports.default;
}

function createCtx({ file, moduleKey = 'community', entityType = 'community-post', entityId = '' } = {}) {
  return {
    request: {
      files: { file },
      body: {
        moduleKey,
        featureKey: 'community-post.manage',
        entityType,
        entityId,
        isPublic: 'true',
      },
    },
    state: {
      tenantId: 9,
      user: { id: 101, blocked: false },
    },
    status: 200,
    body: null,
    badRequest(message) {
      this.status = 400;
      this.body = { error: { message } };
      return this.body;
    },
    notFound(message) {
      this.status = 404;
      this.body = { error: { message } };
      return this.body;
    },
    internalServerError(message) {
      this.status = 500;
      this.body = { error: { message } };
      return this.body;
    },
  };
}

function installStrapiTenantMock() {
  global.strapi = {
    log: {
      warn: () => undefined,
      error: () => undefined,
    },
    db: {
      query: (uid) => {
        if (uid === 'api::tenant.tenant') {
          return {
            findOne: async () => ({ id: 9, code: 'vkl', storageDefaultConfigId: 1 }),
          };
        }
        return {
          findOne: async () => null,
          findMany: async () => [],
        };
      },
    },
  };
}

test('upload endpoint accepts community post/comment/reply image payloads', async () => {
  installStrapiTenantMock();
  const uploadedCalls = [];
  const controller = loadController({
    '../../../services/storage-service': {
      uploadLocalFile: async (payload) => {
        uploadedCalls.push(payload);
        return { id: 999, storageSyncStatus: 'PENDING', provider: 's3' };
      },
      isStorageFileSizeLimitExceededError: () => false,
      isStoragePendingAdmissionError: () => false,
    },
    '../../../utils/file-asset-delivery': { sendStoredFileResponse: async () => undefined },
    '../../../utils/tenant-scope': {
      findEntityByRef: async () => null,
      resolveCurrentTenantId: () => 9,
    },
    '../../assessment-runtime/services/assessment-runtime': {
      verifyAssessmentRuntimeFileAssetToken: () => {
        throw new Error('not used');
      },
    },
    '../../../services/storage-error-taxonomy': {
      buildStorageErrorLog: () => ({}),
      classifyStorageError: () => 'UNKNOWN_ERROR',
    },
  });

  for (const entityType of ['community-post', 'community-comment', 'community-reply']) {
    const file = {
      filepath: path.join(os.tmpdir(), `cogi-upload-${entityType}-${Date.now()}.tmp`),
      originalFilename: 'photo.jpg',
      mimetype: 'image/jpeg',
      size: 512000,
    };
    await fsp.writeFile(file.filepath, Buffer.alloc(8, 1));
    const ctx = createCtx({ file, entityType });
    await controller.uploadTenantStorageFile(ctx);
    assert.equal(ctx.status, 200);
    assert.equal(ctx.body?.ok, true);
    await fsp.unlink(file.filepath).catch(() => undefined);
  }

  assert.equal(uploadedCalls.length, 3);
});

test('upload endpoint returns 413 and structured code for storage file-size limit', async () => {
  installStrapiTenantMock();
  const controller = loadController({
    '../../../services/storage-service': {
      uploadLocalFile: async () => {
        throw Object.assign(new Error('limit exceeded'), {
          code: 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED',
          status: 413,
          maxFileSizeBytes: 10_000_000,
          fileSizeBytes: 10_000_001,
        });
      },
      isStorageFileSizeLimitExceededError: (error) => String(error?.code || '').toUpperCase() === 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED',
      isStoragePendingAdmissionError: () => false,
    },
    '../../../utils/file-asset-delivery': { sendStoredFileResponse: async () => undefined },
    '../../../utils/tenant-scope': {
      findEntityByRef: async () => null,
      resolveCurrentTenantId: () => 9,
    },
    '../../assessment-runtime/services/assessment-runtime': {
      verifyAssessmentRuntimeFileAssetToken: () => {
        throw new Error('not used');
      },
    },
    '../../../services/storage-error-taxonomy': {
      buildStorageErrorLog: () => ({}),
      classifyStorageError: () => 'UNKNOWN_ERROR',
    },
  });

  const tempFile = path.join(os.tmpdir(), `cogi-upload-limit-${Date.now()}.tmp`);
  await fsp.writeFile(tempFile, Buffer.alloc(8, 1));
  const ctx = createCtx({
    file: {
      filepath: tempFile,
      originalFilename: 'oversized.jpg',
      mimetype: 'image/jpeg',
      size: 10_000_001,
    },
  });

  await controller.uploadTenantStorageFile(ctx);
  assert.equal(ctx.status, 413);
  assert.equal(ctx.body?.error?.code, 'STORAGE_FILE_SIZE_LIMIT_EXCEEDED');
  assert.equal(ctx.body?.error?.details?.maxFileSizeBytes, 10_000_000);
  assert.equal(fs.existsSync(tempFile), false);
});

test('upload endpoint returns 507 with pending admission error details', async () => {
  installStrapiTenantMock();
  const controller = loadController({
    '../../../services/storage-service': {
      uploadLocalFile: async () => {
        throw Object.assign(new Error('pending free space too low'), {
          code: 'STORAGE_PENDING_MIN_FREE_BYTES',
          status: 507,
          details: {
            freeBytes: 19_000_000_000,
            minFreeBytes: 32_000_000_000,
          },
        });
      },
      isStorageFileSizeLimitExceededError: () => false,
      isStoragePendingAdmissionError: (error) => String(error?.code || '').toUpperCase().startsWith('STORAGE_PENDING_'),
    },
    '../../../utils/file-asset-delivery': { sendStoredFileResponse: async () => undefined },
    '../../../utils/tenant-scope': {
      findEntityByRef: async () => null,
      resolveCurrentTenantId: () => 9,
    },
    '../../assessment-runtime/services/assessment-runtime': {
      verifyAssessmentRuntimeFileAssetToken: () => {
        throw new Error('not used');
      },
    },
    '../../../services/storage-error-taxonomy': {
      buildStorageErrorLog: () => ({}),
      classifyStorageError: () => 'UNKNOWN_ERROR',
    },
  });

  const tempFile = path.join(os.tmpdir(), `cogi-upload-pending-${Date.now()}.tmp`);
  await fsp.writeFile(tempFile, Buffer.alloc(8, 1));
  const ctx = createCtx({
    file: {
      filepath: tempFile,
      originalFilename: 'small.jpg',
      mimetype: 'image/jpeg',
      size: 512_000,
    },
  });

  await controller.uploadTenantStorageFile(ctx);
  assert.equal(ctx.status, 507);
  assert.equal(ctx.body?.error?.code, 'STORAGE_PENDING_MIN_FREE_BYTES');
  assert.equal(Number(ctx.body?.error?.details?.minFreeBytes || 0) > 0, true);
  assert.equal(fs.existsSync(tempFile), false);
});

