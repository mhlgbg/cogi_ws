const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTsModule(modulePath) {
  const source = fs.readFileSync(modulePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2019,
      esModuleInterop: true,
    },
    fileName: modulePath,
  });

  const sandbox = {
    module: { exports: {} },
    exports: {},
    require,
    __dirname: path.dirname(modulePath),
    __filename: modulePath,
    process,
    console,
    Buffer,
    setTimeout,
    clearTimeout,
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(transpiled.outputText, sandbox, { filename: modulePath });
  return sandbox.module.exports;
}

const servicePath = path.resolve(__dirname, '..', 'src', 'services', 'vote-foundation.ts');
const voteFoundation = loadTsModule(servicePath);

test('vote unit: campaign open validation accepts valid open window', () => {
  const now = new Date('2026-12-19T00:00:00.000Z');
  voteFoundation.assertCampaignOpenForSubmit({
    campaign_status: 'OPEN',
    start_at: '2026-12-18T00:00:00.000Z',
    end_at: '2026-12-20T00:00:00.000Z',
  }, now);
});

test('vote unit: campaign open validation rejects closed campaign', () => {
  const now = new Date('2026-12-19T00:00:00.000Z');
  assert.throws(
    () => voteFoundation.assertCampaignOpenForSubmit({
      campaign_status: 'CLOSED',
      start_at: null,
      end_at: null,
    }, now),
    (error) => error?.code === 'VOTE_CAMPAIGN_CLOSED',
  );
});

test('vote unit: campaign open validation rejects not-started and expired windows', () => {
  const now = new Date('2026-12-19T00:00:00.000Z');
  assert.throws(
    () => voteFoundation.assertCampaignOpenForSubmit({
      campaign_status: 'OPEN',
      start_at: '2026-12-20T00:00:00.000Z',
      end_at: null,
    }, now),
    (error) => error?.code === 'VOTE_CAMPAIGN_NOT_STARTED',
  );
  assert.throws(
    () => voteFoundation.assertCampaignOpenForSubmit({
      campaign_status: 'OPEN',
      start_at: null,
      end_at: '2026-12-18T00:00:00.000Z',
    }, now),
    (error) => error?.code === 'VOTE_CAMPAIGN_EXPIRED',
  );
});

test('vote unit: campaign remains open exactly at deadline', () => {
  voteFoundation.assertCampaignOpenForSubmit({
    campaign_status: 'OPEN',
    start_at: null,
    end_at: '2026-12-19T00:00:00.000Z',
  }, new Date('2026-12-19T00:00:00.000Z'));
});

test('vote unit: ranked scoring rejects missing and negative rank scores fail-closed', () => {
  assert.throws(
    () => voteFoundation.computeSelectionScore('RANKED', 1, {}),
    (error) => error?.code === 'VOTE_RANK_SCORE_CONFIG_INVALID',
  );
  assert.throws(
    () => voteFoundation.computeSelectionScore('RANKED', 1, { 1: -1 }),
    (error) => error?.code === 'VOTE_RANK_SCORE_CONFIG_INVALID',
  );
});

test('vote unit: ranked score config rejects boolean/null/string coercion', () => {
  const normalized = voteFoundation.normalizeScoreConfig({
    rank_score_config: { 1: true, 2: null, 3: '5', 4: 4 },
  });
  assert.deepEqual(Object.keys(normalized), ['4']);
  assert.equal(normalized[4], 4);
});

test('vote unit: ranked score config tolerates legacy double-serialized object', () => {
  const normalized = voteFoundation.normalizeScoreConfig({
    rank_score_config: '"{\\"1\\":5,\\"2\\":3,\\"3\\":1}"',
  });
  assert.deepEqual({ ...normalized }, { 1: 5, 2: 3, 3: 1 });
});
