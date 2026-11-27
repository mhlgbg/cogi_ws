const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('open exam route requires exam-campaign.manage in tenant scope', () => {
  const route = fs.readFileSync(path.join(root, 'src/api/assessment-session/routes/assessment-session.ts'), 'utf8');
  const openPathIndex = route.indexOf("path: '/assessment-sessions/:id/open-exam'");
  assert.notEqual(openPathIndex, -1, 'open-exam route must exist');
  const routeStart = route.lastIndexOf('{', openPathIndex);
  const routeEnd = route.indexOf('\n    },', openPathIndex);
  const openRoute = route.slice(routeStart, routeEnd);
  assert.match(openRoute, /name:\s*'global::has-tenant-permission'/);
  assert.match(openRoute, /key:\s*'exam-campaign\.manage'/);
  assert.doesNotMatch(openRoute, /assessment-session\.manage/);
});

test('open exam controller preserves authentication and authorization statuses', () => {
  const controller = fs.readFileSync(path.join(root, 'src/api/assessment-session/controllers/assessment-session.ts'), 'utf8');
  assert.match(controller, /status\s*===\s*401[\s\S]*ctx\.unauthorized/);
  assert.match(controller, /status\s*===\s*403[\s\S]*ctx\.forbidden/);
  assert.doesNotMatch(controller, /async openExam\(ctx\)[\s\S]*?ctx\.badRequest\(error/);
});

test('open exam service distinguishes missing auth and tenant membership', () => {
  const service = fs.readFileSync(path.join(root, 'src/api/assessment-session/services/exam-distribution.ts'), 'utf8');
  assert.match(service, /new Error\('Unauthorized'\).*status:\s*401/);
  assert.match(service, /You do not have access to this tenant.*status:\s*403/);
});

test('tenant permission policy publishes resolved principal to ctx.state.user', () => {
  const policy = fs.readFileSync(path.join(root, 'src/policies/has-tenant-permission.ts'), 'utf8');
  assert.match(policy, /ctx\.state\.user\s*=\s*authUser/);
});

test('open exam frontend POST uses shared Axios authentication interceptor', () => {
  const api = fs.readFileSync(path.join(root, '../cogi-framework/src/api/axios.js'), 'utf8');
  const wrapper = fs.readFileSync(path.join(root, '../cogi-framework/src/modules/exam-management/services/examSessionApi.js'), 'utf8');
  assert.match(wrapper, /api\.post\(`\/assessment-sessions\/\$\{sessionId\}\/open-exam`\)/);
  assert.match(api, /nextConfig\.headers\.Authorization\s*=|Authorization`/);
  assert.match(api, /localStorage\.getItem\('authJwt'\)/);
  assert.match(api, /nextConfig\.headers\['x-tenant-code'\]/);
});
