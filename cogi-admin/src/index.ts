// import type { Core } from '@strapi/strapi';
import { ensureGameDatabaseIndexes } from './bootstrap/ensure-game-indexes';
import { startGameXpEventRunner, stopGameXpEventRunner } from './bootstrap/game-xp-event-runner';
import { initServiceSalesMasterData } from './bootstrap/init-service-sales-master-data';
import { seedGameTypes } from './bootstrap/seed-game-types';
import { seedSurvey } from './bootstrap/seed-survey';
import stravaService from './api/strava/services/strava';
import { startStravaWebhookRunner, stopStravaWebhookRunner } from './bootstrap/strava-webhook-runner';
import { startStravaSyncRunner, stopStravaSyncRunner } from './bootstrap/strava-sync-runner';
import { ensureLearningCurriculumDatabaseIndexes } from './bootstrap/ensure-learning-curriculum-indexes';
import { ensureExamDistributionDatabaseIndexes } from './bootstrap/ensure-exam-distribution-indexes';
import { ensureFeePaymentIntegrityIndexes } from './bootstrap/ensure-fee-payment-integrity-indexes';
import { validateStorageRuntimeConfig } from './services/storage-runtime-config';
import { startStorageSyncWorker, stopStorageSyncWorker } from './bootstrap/storage-sync-worker';
import { applyActiveStorageRuntimeConfig, buildStorageRuntimeConfigSummary } from './services/storage-resource-groups';

const WINDOWS_TEMP_UNLINK_EPERM =
  process.platform === 'win32'
  && !global.__IGNORE_WINDOWS_TEMP_UNLINK_EPERM__;

if (WINDOWS_TEMP_UNLINK_EPERM) {
  global.__IGNORE_WINDOWS_TEMP_UNLINK_EPERM__ = true;

  process.on('unhandledRejection', (reason) => {
    const error = reason as NodeJS.ErrnoException | undefined;
    const message = String(error?.message || '');
    const isWindowsTempUnlinkEperm =
      error?.code === 'EPERM'
      && error?.syscall === 'unlink'
      && message.includes('operation not permitted, unlink')
      && String(error?.path || '').toLowerCase().includes('appdata\\local\\temp');

    if (isWindowsTempUnlinkEperm) {
      console.warn('[upload] Ignore Windows temp unlink EPERM after upload cleanup:', error?.path);
      return;
    }

    const errorCode = String((error as any)?.code || '').toUpperCase();
    const isExpectedStorageRuntimeError =
      ['STORAGE_CIRCUIT_OPEN', 'STORAGE_SYNC_JOB_TIMEOUT', 'STORAGE_QUEUE_TIMEOUT', 'STORAGE_HALF_OPEN_BACKGROUND']
        .includes(errorCode)
      || (Number((error as any)?.status || 0) === 503 && message.toLowerCase().includes('storage upstream'));

    if (isExpectedStorageRuntimeError) {
      console.warn('[storage] Ignore expected transient unhandled rejection:', {
        code: errorCode || 'UNKNOWN',
        status: (error as any)?.status || null,
        message,
      });
      return;
    }

    throw reason;
  });
}

export default {
  /**
   * An asynchronous register function that runs before
   * your application is initialized.
   *
   * This gives you an opportunity to extend code.
   */
  register(/* { strapi }: { strapi: Core.Strapi } */) {},

  /**
   * An asynchronous bootstrap function that runs before
   * your application gets started.
   *
   * This gives you an opportunity to set up your data model,
   * run jobs, or perform some special logic.
   */
  async bootstrap({ strapi } /* : { strapi: Core.Strapi } */) {
    validateStorageRuntimeConfig();
    try {
      await applyActiveStorageRuntimeConfig('DB');
      const summary = await buildStorageRuntimeConfigSummary();
      strapi.log.info('[storage.runtime] effective configuration loaded', summary);
    } catch (error: any) {
      strapi.log.warn('[storage.runtime] using ENV/default config because DB runtime config load failed', {
        message: String(error?.message || error || 'Unknown error'),
      });
    }

    const frontendUrlRaw = process.env.FRONTEND_URL?.trim();
    const frontendUrl = frontendUrlRaw?.replace(/\/+$/, '');

    if (!frontendUrl) {
      strapi.log.warn('[bootstrap] FRONTEND_URL is empty, skip users-permissions reset password URL sync');
    } else {
      const resetPasswordUrl = `${frontendUrl}/reset-password`;

      const usersPermissionsStore = strapi.store({ type: 'plugin', name: 'users-permissions' });
      const advanced = ((await usersPermissionsStore.get({ key: 'advanced' })) || {}) as Record<string, unknown>;

      if (!advanced.email_reset_password) {
        await usersPermissionsStore.set({
          key: 'advanced',
          value: {
            ...advanced,
            email_reset_password: resetPasswordUrl,
          },
        });

        strapi.log.info(`[bootstrap] users-permissions advanced.email_reset_password set to ${resetPasswordUrl}`);
      }
    }

    const uploadStore = strapi.store({ type: 'plugin', name: 'upload' });
    const uploadSettings = ((await uploadStore.get({ key: 'settings' })) || {}) as Record<string, unknown>;

    const desiredUploadSettings = {
      ...uploadSettings,
      sizeOptimization: false,
      responsiveDimensions: false,
    };

    const shouldUpdateUploadSettings =
      uploadSettings.sizeOptimization !== false || uploadSettings.responsiveDimensions !== false;

    if (shouldUpdateUploadSettings) {
      await uploadStore.set({ key: 'settings', value: desiredUploadSettings });
      strapi.log.info('[bootstrap] upload.settings updated: sizeOptimization=false, responsiveDimensions=false');
    }

    await initServiceSalesMasterData(strapi);
    await seedGameTypes(strapi);
    await ensureGameDatabaseIndexes(strapi);
    await ensureLearningCurriculumDatabaseIndexes(strapi);
    await ensureExamDistributionDatabaseIndexes(strapi);
    await ensureFeePaymentIntegrityIndexes(strapi);
    await seedSurvey(strapi);

    if (stravaService.shouldCheckStravaWebhookOnBoot()) {
      try {
        const health = await stravaService.checkWebhookHealth();
        if (health.healthy) {
          strapi.log.info(`[strava.subscription] health healthy=true subscriptionCount=${String(health.subscriptionCount)} callbackMatches=${String(health.callbackMatches)}`);
        } else {
          strapi.log.warn(`[strava.subscription] health healthy=false warnings=${health.warnings.join(',') || '-'} subscriptionCount=${String(health.subscriptionCount)} callbackMatches=${String(health.callbackMatches)}`);
        }
      } catch (error: any) {
        strapi.log.warn(`[strava.subscription] health check failed code=${String(error?.code || 'UNKNOWN')} status=${String(error?.status || 500)}`);
      }
    }

    await startStravaSyncRunner(strapi);
    await startStravaWebhookRunner(strapi);
    await startGameXpEventRunner(strapi);
    await startStorageSyncWorker(strapi);
  },

  async destroy({ strapi } /* : { strapi: Core.Strapi } */) {
    await stopStorageSyncWorker(strapi);
    await stopGameXpEventRunner(strapi);
    await stopStravaWebhookRunner(strapi);
    await stopStravaSyncRunner(strapi);
  },
};
