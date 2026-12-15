'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const XLSX = require('xlsx')

function loadTsModule(filePath) {
  const source = fs.readFileSync(filePath, 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText
  const instance = new Module(filePath, module)
  instance.filename = filePath
  instance.paths = Module._nodeModulePaths(path.dirname(filePath))
  instance._compile(output, filePath)
  return instance.exports
}

const parser = loadTsModule(path.join(__dirname, '../src/api/bank-statement/services/techcombank-parser.ts'))

test('parses credit/debit and detects non-fixed Techcombank header row', async () => {
  const sheet = {}
  const rows = Array.from({ length: 20 }, (_, index) => [`Metadata line ${index + 1}`])
  rows.push([
    'Ngày KH thực hiện/Requesting date',
    'Ngày giao dịch/Transaction date',
    'Số bút toán/Reference number',
    'Diễn giải/Description',
    'Có/Credit',
    'Nợ/Debit',
    'Mã HS',
  ])
  rows.push(['15/12/2026 08:30', '15/12/2026', 'REF-A', 'prefix G37242 Nguyen Bao suffix', '1.200.000', '', ''])
  rows.push(['15/12/2026 09:00', '15/12/2026', 'REF-B', '266632 Do Van Tung', '990,000', '', '266632'])
  rows.push(['15/12/2026 10:00', '15/12/2026', 'DEBIT-1', 'Bank fee', '', '50.000', ''])
  rows.push(['15/12/2026 11:00', '15/12/2026', 'REF-C', 'normal credit', 420000, '', ''])
  rows.push(['15/12/2026 12:00', '15/12/2026', 'DEBIT-2', 'Tax', '', 65000000, ''])
  rows[2] = ['Số tài khoản', '11274888']
  rows[3] = ['Tên tài khoản', 'COGI']
  rows[4] = ['Từ ngày', '07/12/2026']
  rows[5] = ['Đến ngày', '12/12/2026']
  const worksheet = XLSX.utils.aoa_to_sheet(rows)
  Object.assign(sheet, worksheet)
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, 'Txn enquiry')
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })

  const result = await parser.parseTechcombankStatement({ buffer, originalFilename: 'techcombank.xlsx' })
  assert.equal(result.headerRow, 21)
  assert.equal(result.accountNumber, '11274888')
  const vnDate = (value) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value))
  assert.equal(vnDate(result.statementFrom), '2026-12-07')
  assert.equal(vnDate(result.statementTo), '2026-12-12')
  assert.equal(result.summary.totalRows, 5)
  assert.equal(result.summary.creditCount, 3)
  assert.equal(result.summary.creditTotal, 2610000)
  assert.equal(result.summary.debitCount, 2)
  assert.equal(result.summary.debitTotal, 65050000)
})

test('extracts learner candidates without treating long account numbers as learner codes', () => {
  assert.deepEqual(parser.extractLearnerCandidates('PAY G28506 Nguyen Huu Thai Bao', []), ['G28506'])
  assert.deepEqual(parser.extractLearnerCandidates('266614 Nguyen Minh Dat', []), ['266614'])
  assert.deepEqual(parser.extractLearnerCandidates('to account 1127488812345678', []), [])
})

test('money parser handles Vietnamese thousands separators', () => {
  assert.equal(parser.parseStatementMoney('32.310.000'), 32310000)
  assert.equal(parser.parseStatementMoney('2,610,000'), 2610000)
  assert.equal(parser.parseStatementMoney('(65.000.000)'), -65000000)
})
