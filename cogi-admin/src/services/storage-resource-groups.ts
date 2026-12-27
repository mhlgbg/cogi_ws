import { getStorageRuntimeConfig, setStorageRuntimeConfigOverrides, type StorageRuntimeConfig } from './storage-runtime-config';

type StorageResourceGroupRow = {
  id: number;
  code: string;
  name: string;
  provider_upload_bandwidth_bps: number;
  provider_download_bandwidth_bps: number;
  configured_upload_limit_bps: number;
  configured_download_limit_bps: number;
  upload_concurrency: number;
  download_concurrency: number;
  aggregate_concurrency: number;
  request_rate_per_second: number;
  adaptive_enabled: boolean;
  minimum_adaptive_upload_bps: number;
  minimum_adaptive_download_bps: number;
  adaptive_decrease_factor: number;
  adaptive_increase_step_bps: number;
  initial_circuit_cooldown_seconds: number;
  maximum_circuit_cooldown_seconds: number;
  sync_worker_enabled: boolean | null;
  revision: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

const TABLE = 'storage_resource_groups';
const AUDIT_TABLE = 'storage_resource_group_audits';
const DEFAULT_GROUP_CODE = 'default';

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toPositiveInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function toBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  const normalized = toText(value).toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  return fallback;
}

function toOptionalBool(value: unknown, fallback: boolean | null): boolean | null {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = toText(value).toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  return fallback;
}

function toFloat(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeResourceGroupInput(input: Record<string, unknown>, fallback?: Partial<StorageResourceGroupRow>) {
  const providerUpload = toPositiveInt(input.provider_upload_bandwidth_bps ?? input.providerUploadBandwidthBps, Number(fallback?.provider_upload_bandwidth_bps || 1_600_000));
  const providerDownload = toPositiveInt(input.provider_download_bandwidth_bps ?? input.providerDownloadBandwidthBps, Number(fallback?.provider_download_bandwidth_bps || 1_600_000));
  const uploadLimit = toPositiveInt(input.configured_upload_limit_bps ?? input.configuredUploadLimitBps, Number(fallback?.configured_upload_limit_bps || 100_000));
  const downloadLimit = toPositiveInt(input.configured_download_limit_bps ?? input.configuredDownloadLimitBps, Number(fallback?.configured_download_limit_bps || 150_000));
  const uploadConcurrency = toPositiveInt(input.upload_concurrency ?? input.uploadConcurrency, Number(fallback?.upload_concurrency || 1));
  const downloadConcurrency = toPositiveInt(input.download_concurrency ?? input.downloadConcurrency, Number(fallback?.download_concurrency || 3));
  const aggregateConcurrency = toPositiveInt(input.aggregate_concurrency ?? input.aggregateConcurrency, Number(fallback?.aggregate_concurrency || 4));
  const requestRate = toPositiveInt(input.request_rate_per_second ?? input.requestRatePerSecond, Number(fallback?.request_rate_per_second || 5));
  const adaptiveEnabled = toBool(input.adaptive_enabled ?? input.adaptiveEnabled, fallback?.adaptive_enabled ?? true);
  const minUpload = toPositiveInt(input.minimum_adaptive_upload_bps ?? input.minimumAdaptiveUploadBps, Number(fallback?.minimum_adaptive_upload_bps || 25_000));
  const minDownload = toPositiveInt(input.minimum_adaptive_download_bps ?? input.minimumAdaptiveDownloadBps, Number(fallback?.minimum_adaptive_download_bps || 25_000));
  const decreaseFactor = toFloat(input.adaptive_decrease_factor ?? input.adaptiveDecreaseFactor, Number(fallback?.adaptive_decrease_factor || 0.5));
  const increaseStep = toPositiveInt(input.adaptive_increase_step_bps ?? input.adaptiveIncreaseStepBps, Number(fallback?.adaptive_increase_step_bps || 25_000));
  const initialCooldown = toPositiveInt(input.initial_circuit_cooldown_seconds ?? input.initialCircuitCooldownSeconds, Number(fallback?.initial_circuit_cooldown_seconds || 60));
  const maxCooldown = toPositiveInt(input.maximum_circuit_cooldown_seconds ?? input.maximumCircuitCooldownSeconds, Number(fallback?.maximum_circuit_cooldown_seconds || 900));
  const syncWorkerEnabled = toOptionalBool(input.sync_worker_enabled ?? input.syncWorkerEnabled, fallback?.sync_worker_enabled ?? null);

  if (uploadLimit > providerUpload) throw new Error('Configured upload limit must be <= provider upload bandwidth');
  if (downloadLimit > providerDownload) throw new Error('Configured download limit must be <= provider download bandwidth');
  if (aggregateConcurrency < uploadConcurrency || aggregateConcurrency < downloadConcurrency) throw new Error('Aggregate concurrency must be >= upload/download concurrency');
  if (minUpload > uploadLimit) throw new Error('Minimum adaptive upload rate must be <= configured upload limit');
  if (minDownload > downloadLimit) throw new Error('Minimum adaptive download rate must be <= configured download limit');
  if (decreaseFactor <= 0 || decreaseFactor >= 1) throw new Error('Adaptive decrease factor must be between 0 and 1');
  if (maxCooldown < initialCooldown) throw new Error('Maximum cooldown must be >= initial cooldown');

  return {
    code: toText(input.code || fallback?.code || DEFAULT_GROUP_CODE) || DEFAULT_GROUP_CODE,
    name: toText(input.name || fallback?.name || 'Default Viettel S3 Resource Group') || 'Default Viettel S3 Resource Group',
    provider_upload_bandwidth_bps: providerUpload,
    provider_download_bandwidth_bps: providerDownload,
    configured_upload_limit_bps: uploadLimit,
    configured_download_limit_bps: downloadLimit,
    upload_concurrency: uploadConcurrency,
    download_concurrency: downloadConcurrency,
    aggregate_concurrency: aggregateConcurrency,
    request_rate_per_second: requestRate,
    adaptive_enabled: adaptiveEnabled,
    minimum_adaptive_upload_bps: minUpload,
    minimum_adaptive_download_bps: minDownload,
    adaptive_decrease_factor: decreaseFactor,
    adaptive_increase_step_bps: increaseStep,
    initial_circuit_cooldown_seconds: initialCooldown,
    maximum_circuit_cooldown_seconds: maxCooldown,
    sync_worker_enabled: syncWorkerEnabled,
    is_active: toBool(input.is_active ?? input.isActive, fallback?.is_active ?? true),
  };
}

function toRuntimeOverrides(row: StorageResourceGroupRow): Partial<StorageRuntimeConfig> {
  const overrides: Partial<StorageRuntimeConfig> = {
    s3UploadBytesPerSecond: Number(row.configured_upload_limit_bps || 100_000),
    s3DownloadBytesPerSecond: Number(row.configured_download_limit_bps || 150_000),
    s3AggregateBytesPerSecond: Number(row.configured_upload_limit_bps || 100_000) + Number(row.configured_download_limit_bps || 150_000),
    s3BackgroundConcurrency: Number(row.upload_concurrency || 1),
    s3ForegroundConcurrency: Number(row.download_concurrency || 3),
    s3MaxConcurrency: Number(row.aggregate_concurrency || 4),
    s3RequestsPerSecond: Number(row.request_rate_per_second || 5),
    circuitBreakerCooldownSeconds: Number(row.initial_circuit_cooldown_seconds || 60),
    circuitBreakerMaxCooldownSeconds: Number(row.maximum_circuit_cooldown_seconds || 900),
    s3AdaptiveEnabled: Boolean(row.adaptive_enabled),
    s3AdaptiveMinUploadBytesPerSecond: Number(row.minimum_adaptive_upload_bps || 25_000),
    s3AdaptiveMinDownloadBytesPerSecond: Number(row.minimum_adaptive_download_bps || 25_000),
    s3AdaptiveDecreaseFactor: Number(row.adaptive_decrease_factor || 0.5),
    s3AdaptiveIncreaseStepBytesPerSecond: Number(row.adaptive_increase_step_bps || 25_000),
  };
  if (typeof row.sync_worker_enabled === 'boolean') {
    overrides.syncWorkerEnabled = row.sync_worker_enabled;
  }
  return overrides;
}

function mapResourceGroupRow(row: any) {
  if (!row?.id) return null;
  return {
    id: Number(row.id),
    code: toText(row.code),
    name: toText(row.name),
    providerUploadBandwidthBps: Number(row.provider_upload_bandwidth_bps || 0),
    providerDownloadBandwidthBps: Number(row.provider_download_bandwidth_bps || 0),
    configuredUploadLimitBps: Number(row.configured_upload_limit_bps || 0),
    configuredDownloadLimitBps: Number(row.configured_download_limit_bps || 0),
    uploadConcurrency: Number(row.upload_concurrency || 0),
    downloadConcurrency: Number(row.download_concurrency || 0),
    aggregateConcurrency: Number(row.aggregate_concurrency || 0),
    requestRatePerSecond: Number(row.request_rate_per_second || 0),
    adaptiveEnabled: Boolean(row.adaptive_enabled),
    minimumAdaptiveUploadBps: Number(row.minimum_adaptive_upload_bps || 0),
    minimumAdaptiveDownloadBps: Number(row.minimum_adaptive_download_bps || 0),
    adaptiveDecreaseFactor: Number(row.adaptive_decrease_factor || 0),
    adaptiveIncreaseStepBps: Number(row.adaptive_increase_step_bps || 0),
    initialCircuitCooldownSeconds: Number(row.initial_circuit_cooldown_seconds || 0),
    maximumCircuitCooldownSeconds: Number(row.maximum_circuit_cooldown_seconds || 0),
    syncWorkerEnabled: typeof row.sync_worker_enabled === 'boolean' ? row.sync_worker_enabled : null,
    revision: Number(row.revision || 0),
    isActive: Boolean(row.is_active),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

async function ensureStorageResourceGroupTables() {
  const knex = strapi.db.connection;
  const hasMain = await knex.schema.hasTable(TABLE);
  if (!hasMain) {
    throw new Error('Storage resource group table is missing. Run DB migration 20261227_001_add_storage_resource_groups.');
  }
  const hasAudit = await knex.schema.hasTable(AUDIT_TABLE);
  if (!hasAudit) {
    throw new Error('Storage resource group audit table is missing. Run DB migration 20261227_001_add_storage_resource_groups.');
  }
}

export async function listStorageResourceGroups() {
  await ensureStorageResourceGroupTables();
  const rows = await strapi.db.connection(TABLE).orderBy([{ column: 'is_active', order: 'desc' }, { column: 'id', order: 'asc' }]);
  return rows.map(mapResourceGroupRow).filter(Boolean);
}

export async function getActiveStorageResourceGroupRow() {
  await ensureStorageResourceGroupTables();
  let row = await strapi.db.connection(TABLE).where({ is_active: true }).orderBy([{ column: 'id', order: 'asc' }]).first();
  if (!row) {
    const now = new Date().toISOString();
    const defaults = normalizeResourceGroupInput({ code: DEFAULT_GROUP_CODE, name: 'Default Viettel S3 Resource Group', is_active: true });
    const inserted = await strapi.db.connection(TABLE).insert({
      ...defaults,
      revision: 1,
      created_at: now,
      updated_at: now,
    }).returning('*');
    row = Array.isArray(inserted) ? inserted[0] : inserted;
  }
  return row as StorageResourceGroupRow;
}

export async function applyActiveStorageRuntimeConfig(source: 'DB' | 'RUNTIME' = 'DB') {
  const active = await getActiveStorageResourceGroupRow();
  setStorageRuntimeConfigOverrides({
    overrides: toRuntimeOverrides(active),
    source,
    revision: Number(active.revision || 0),
    resourceGroupCode: toText(active.code),
    updatedAt: active.updated_at || new Date().toISOString(),
  });
  return mapResourceGroupRow(active);
}

export async function updateStorageResourceGroup(input: {
  id: number;
  actorUserId?: number | null;
  payload: Record<string, unknown>;
}) {
  await ensureStorageResourceGroupTables();
  const id = Number(input.id || 0);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Invalid storage resource group id');
  const knex = strapi.db.connection;

  return knex.transaction(async (trx: any) => {
    const existing = await trx(TABLE).where({ id }).first();
    if (!existing?.id) throw new Error('Storage resource group not found');
    const normalized = normalizeResourceGroupInput(input.payload, existing);
    const revisionBefore = Number(existing.revision || 0);
    const revisionAfter = revisionBefore + 1;
    const updatedAt = new Date().toISOString();
    await trx(TABLE).where({ id }).update({
      ...normalized,
      revision: revisionAfter,
      updated_at: updatedAt,
    });
    const updated = await trx(TABLE).where({ id }).first();

    await trx(AUDIT_TABLE).insert({
      resource_group_id: id,
      actor_user_id: Number.isInteger(Number(input.actorUserId)) ? Number(input.actorUserId) : null,
      revision_before: revisionBefore,
      revision_after: revisionAfter,
      before_payload: existing,
      after_payload: updated,
      created_at: updatedAt,
    });

    return updated;
  });
}

export async function setActiveStorageSyncWorkerEnabled(input: {
  enabled: boolean;
  actorUserId?: number | null;
}) {
  await ensureStorageResourceGroupTables();
  const active = await getActiveStorageResourceGroupRow();
  if (!active?.id) throw new Error('Storage resource group not found');
  const nextEnabled = Boolean(input.enabled);
  const currentEnabled = typeof active.sync_worker_enabled === 'boolean' ? active.sync_worker_enabled : null;
  if (currentEnabled === nextEnabled) {
    return mapResourceGroupRow(active);
  }

  const id = Number(active.id);
  return strapi.db.connection.transaction(async (trx: any) => {
    const existing = await trx(TABLE).where({ id }).first();
    if (!existing?.id) throw new Error('Storage resource group not found');
    const revisionBefore = Number(existing.revision || 0);
    const revisionAfter = revisionBefore + 1;
    const updatedAt = new Date().toISOString();
    await trx(TABLE).where({ id }).update({
      sync_worker_enabled: nextEnabled,
      revision: revisionAfter,
      updated_at: updatedAt,
    });
    const updated = await trx(TABLE).where({ id }).first();
    await trx(AUDIT_TABLE).insert({
      resource_group_id: id,
      actor_user_id: Number.isInteger(Number(input.actorUserId)) ? Number(input.actorUserId) : null,
      revision_before: revisionBefore,
      revision_after: revisionAfter,
      before_payload: existing,
      after_payload: updated,
      created_at: updatedAt,
    });
    return mapResourceGroupRow(updated);
  });
}

export async function getStorageResourceGroupAuditLogs(resourceGroupId: number, limit = 20) {
  await ensureStorageResourceGroupTables();
  const rows = await strapi.db.connection(AUDIT_TABLE)
    .where({ resource_group_id: Number(resourceGroupId) })
    .orderBy([{ column: 'created_at', order: 'desc' }, { column: 'id', order: 'desc' }])
    .limit(Math.max(1, Math.min(100, Number(limit || 20))));

  const actorUserIds = Array.from(new Set(
    (rows || [])
      .map((row: any) => Number(row?.actor_user_id || 0))
      .filter((id: number) => Number.isInteger(id) && id > 0),
  ));
  const actorMap = new Map<number, { id: number; fullName: string | null; username: string | null; email: string | null }>();
  if (actorUserIds.length > 0) {
    const users = await strapi.db.query('plugin::users-permissions.user').findMany({
      where: { id: { $in: actorUserIds } },
      select: ['id', 'fullName', 'username', 'email'],
      limit: actorUserIds.length,
    });
    for (const user of users || []) {
      const id = Number(user?.id || 0);
      if (!id) continue;
      actorMap.set(id, {
        id,
        fullName: toText(user?.fullName) || null,
        username: toText(user?.username) || null,
        email: toText(user?.email) || null,
      });
    }
  }

  return rows.map((row: any) => ({
    id: Number(row.id),
    resourceGroupId: Number(row.resource_group_id),
    actorUserId: row.actor_user_id ? Number(row.actor_user_id) : null,
    actor: row.actor_user_id ? (actorMap.get(Number(row.actor_user_id)) || null) : null,
    revisionBefore: row.revision_before === null || row.revision_before === undefined ? null : Number(row.revision_before),
    revisionAfter: row.revision_after === null || row.revision_after === undefined ? null : Number(row.revision_after),
    before: row.before_payload || null,
    after: row.after_payload || null,
    createdAt: row.created_at || null,
  }));
}

export async function buildStorageRuntimeConfigSummary() {
  const effective = getStorageRuntimeConfig();
  const active = await getActiveStorageResourceGroupRow();
  return {
    source: 'DB_RESOURCE_GROUP',
    activeResourceGroup: mapResourceGroupRow(active),
    effectiveConfig: {
      s3UploadBytesPerSecond: effective.s3UploadBytesPerSecond,
      s3DownloadBytesPerSecond: effective.s3DownloadBytesPerSecond,
      s3AggregateBytesPerSecond: effective.s3AggregateBytesPerSecond,
      s3BackgroundConcurrency: effective.s3BackgroundConcurrency,
      s3MaxConcurrency: effective.s3MaxConcurrency,
      s3RequestsPerSecond: effective.s3RequestsPerSecond,
      s3AdaptiveEnabled: effective.s3AdaptiveEnabled,
      s3AdaptiveMinUploadBytesPerSecond: effective.s3AdaptiveMinUploadBytesPerSecond,
      s3AdaptiveMinDownloadBytesPerSecond: effective.s3AdaptiveMinDownloadBytesPerSecond,
      s3AdaptiveDecreaseFactor: effective.s3AdaptiveDecreaseFactor,
      s3AdaptiveIncreaseStepBytesPerSecond: effective.s3AdaptiveIncreaseStepBytesPerSecond,
      circuitBreakerCooldownSeconds: effective.circuitBreakerCooldownSeconds,
      circuitBreakerMaxCooldownSeconds: effective.circuitBreakerMaxCooldownSeconds,
      syncWorkerEnabled: effective.syncWorkerEnabled,
      syncWorkerForceDisabled: effective.syncWorkerForceDisabled,
    },
  };
}

