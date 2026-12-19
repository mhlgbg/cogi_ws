/**
 * Module Registry
 *
 * Register all app modules here. Each module must export:
 *   - moduleFeatures  (module features config)
 *   - moduleRoutes    (array of route definitions)
 *
 * To add a new module:
 *   1. Run: node scripts/add-module.js <name>
 *   2. Import it below and add to `allModules`
 */

import * as hrm from "./hrm";
import * as crm from "./crm";
import * as department from "./department";
import * as position from "./position";
import * as employee from "./employee";
import * as salesCounter from "./sales-counter";
import * as serviceOrders from './service-orders'
import * as inviteUser from './invite-user'
import * as userManagement from './user-management'
import * as userDuplicateCleanup from './user-duplicate-cleanup'
import * as requests from './requests'
import * as survey from './survey'
import * as surveyCampaign from './survey-campaign'
import * as surveyQuestionManagement from './survey-question-management'
import * as surveyAnalysis from './survey-analysis'
import * as learningManagement from './learning-management'
import * as classManagement from './class-management'
import * as learnerManagement from './learner-management'
import * as feeSheetManagement from './fee-sheet-management'
import * as admissionManagement from './admission-management'
import * as contentManagement from './content-management'
import * as storage from './storage'
import * as slider from './slider'
import * as mailMonitor from './mail-monitor'
import * as luckyWheel from './lucky-wheel-management'
import * as fitness from './fitness'
import * as sports from './sports'
import * as community from './community'
import * as game from './game'
import * as eventRegistration from './event-registration'
import * as registrationCampaign from './registration-campaign'
import * as assessmentCampaigns from './assessment-campaigns'
import * as examManagement from './exam-management'
import * as examConfigurations from './exam-configurations'
import * as assessments from './assessments'
import * as vote from './vote'
// import * as inventory from "./inventory";

export const allModules = [
  hrm,
  crm,
  department,
  position,
  employee,
  salesCounter,
  serviceOrders,
  inviteUser,
  userManagement,
  userDuplicateCleanup,
  requests,
  survey,
  surveyCampaign,
  surveyQuestionManagement,
  surveyAnalysis,
  learningManagement,
  classManagement,
  learnerManagement,
  feeSheetManagement,
  admissionManagement,
  contentManagement,
  storage,
  slider,
  fitness,
  sports,
  community,
  game,
  eventRegistration,
  registrationCampaign,
  assessmentCampaigns,
  examManagement,
  examConfigurations,
  assessments,
  luckyWheel,
  mailMonitor,
  vote,
  // inventory,
];

/**
 * Flat array of all route definitions from every module.
 * Each entry: { path, featureKey?, featureKeys?, component }
 */
export const allModuleRoutes = allModules.flatMap((m) => m.moduleRoutes || []);

export function resolvePathByFeatureKey(featureKey) {
  const normalizedFeatureKey = String(featureKey || '').trim()
  if (!normalizedFeatureKey) return null

  if (normalizedFeatureKey === 'dashboard.view') {
    return '/dashboard'
  }

  const matchedRoute = allModuleRoutes.find((route) => {
    const primaryKey = String(route?.featureKey || '').trim()
    if (primaryKey === normalizedFeatureKey) return true

    if (!Array.isArray(route?.featureKeys)) return false
    return route.featureKeys.some((key) => String(key || '').trim() === normalizedFeatureKey)
  })
  return matchedRoute?.path || null
}

/**
 * Array of moduleFeatures objects, one per registered module.
 * Modules without a moduleFeatures export are silently skipped.
 */
export const allModuleFeatures = allModules
  .map((m) => m.moduleFeatures)
  .filter(Boolean);
