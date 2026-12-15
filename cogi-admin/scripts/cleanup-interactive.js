'use strict';

const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');

function normalizeTenantCode(value) {
  return String(value || '').trim().toLowerCase();
}

async function promptCleanup(question) {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    return String(await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function requestTenantCode(prompt = promptCleanup) {
  const tenantCode = normalizeTenantCode(await prompt('Nhập mã tenant cần dọn dẹp: '));
  if (!tenantCode) throw new Error('Mã tenant không được để trống.');
  if (tenantCode.includes(',') || tenantCode === '*' || tenantCode === 'all') {
    throw new Error('Interactive cleanup processes exactly one tenant.');
  }
  return tenantCode;
}

async function requestDestructiveConfirmation({ tenantCode, databaseName, prompt = promptCleanup }) {
  const backupAnswer = await prompt('Bạn đã sao lưu database? Nhập YES để tiếp tục: ');
  if (String(backupAnswer).trim().toUpperCase() !== 'YES') {
    throw new Error('Cleanup đã dừng vì chưa xác nhận đã sao lưu database.');
  }

  const tenantAnswer = normalizeTenantCode(await prompt(`Nhập lại mã tenant để xác nhận (${tenantCode}): `));
  if (tenantAnswer !== normalizeTenantCode(tenantCode)) {
    throw new Error('Mã tenant xác nhận không khớp.');
  }

  const deleteAnswer = await prompt('Nhập DELETE để thực sự tiến hành xóa: ');
  if (String(deleteAnswer).trim() !== 'DELETE') {
    throw new Error('Cleanup đã dừng vì chưa nhập DELETE.');
  }

  return {
    tenantCode: normalizeTenantCode(tenantCode),
    databaseName: String(databaseName || ''),
    backupConfirmed: true,
    deleteConfirmed: true,
  };
}

function hasInteractiveTerminal() {
  return Boolean(stdin?.isTTY && stdout?.isTTY);
}

module.exports = {
  hasInteractiveTerminal,
  normalizeTenantCode,
  requestTenantCode,
  requestDestructiveConfirmation,
};
