'use strict';

/**
 * Module definitions registry.
 *
 * To add a new module:
 *   1. Create scripts/module-definitions/<name>.js
 *   2. require() it here and add to the array
 */

const hrm = require('./hrm');
const crm = require('./crm');
const department = require('./department');
const position = require('./position');
const employee = require('./employee');
const salesCounter = require('./sales-counter');
const serviceOrders = require('./service-orders');
const request = require('./request');
const user = require('./user');
const survey = require('./survey');
const classManagement = require('./class');
const learnerManagement = require('./learner');
const feeSheetManagement = require('./fee-sheet');
const admissionManagement = require('./admission');
const contentManagement = require('./content');
const storage = require('./storage');
const learningManagement = require('./learning');
const slider = require('./slider');
const system = require('./system');
const registrationCampaign = require('./registration-campaign');
const assessmentCampaign = require('./assessment-campaign');
const exam = require('./exam');
const sports = require('./sports');
const community = require('./community');
const game = require('./game');
const vote = require('./vote');
// const inventory = require('./inventory');

module.exports = [
  hrm,
  crm,
  department,
  position,
  employee,
  salesCounter,
  serviceOrders,
  request,
  user,
  survey,
  classManagement,
  learnerManagement,
  feeSheetManagement,
  admissionManagement,
  contentManagement,
  storage,
  learningManagement,
  slider,
  system,
  registrationCampaign,
  assessmentCampaign,
  exam,
  sports,
  community,
  game,
  vote,
  // inventory,
];
