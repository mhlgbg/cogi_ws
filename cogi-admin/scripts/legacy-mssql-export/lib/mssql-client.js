const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');
const dotenv = require('dotenv');
const mssql = require('mssql');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const execFileAsync = promisify(execFile);

function parseBooleanEnv(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(normalized);
}

function resolveEnvConfig() {
  const server = String(process.env.MSSQL_SERVER || '').trim();
  const database = String(process.env.MSSQL_DATABASE || '').trim();
  const user = String(process.env.MSSQL_USER || '').trim();
  const password = String(process.env.MSSQL_PASSWORD || '');
  if (!server) throw new Error('Thiếu MSSQL_SERVER trong môi trường.');
  if (!database) throw new Error('Thiếu MSSQL_DATABASE trong môi trường.');
  if (!user) throw new Error('Thiếu MSSQL_USER trong môi trường.');
  return {
    server,
    database,
    user,
    password,
    encrypt: parseBooleanEnv(process.env.MSSQL_ENCRYPT, false),
    trustServerCertificate: parseBooleanEnv(process.env.MSSQL_TRUST_SERVER_CERTIFICATE, true),
  };
}

function sanitizeJsonControlChars(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else {
      out += text[i];
    }
  }
  return out;
}

function decodeSqlcmdBuffer(value) {
  if (!Buffer.isBuffer(value)) return String(value || '');
  if (value.length >= 2 && value[0] === 0xff && value[1] === 0xfe) {
    return value.toString('utf16le');
  }
  if (value.length >= 2 && value[0] === 0xfe && value[1] === 0xff) {
    return value.swap16().toString('utf16le');
  }
  return value.toString('utf8');
}

function resolveTediousServerConfig(rawServer) {
  if (!rawServer.includes('\\')) {
    return { server: rawServer, instanceName: undefined };
  }
  const [server, instanceName] = rawServer.split('\\');
  return { server: server || rawServer, instanceName: instanceName || undefined };
}

async function createTediousClient(envConfig) {
  const { server, instanceName } = resolveTediousServerConfig(envConfig.server);
  const config = {
    user: envConfig.user,
    password: envConfig.password,
    server,
    database: envConfig.database,
    options: {
      encrypt: envConfig.encrypt,
      trustServerCertificate: envConfig.trustServerCertificate,
      enableArithAbort: true,
      ...(instanceName ? { instanceName } : {}),
    },
    pool: { max: 5, min: 0, idleTimeoutMillis: 30000 },
  };
  const pool = new mssql.ConnectionPool(config);
  await pool.connect();
  return {
    mode: 'mssql',
    async query(sqlText) {
      const result = await pool.request().query(sqlText);
      return result.recordset || [];
    },
    async close() {
      await pool.close();
    },
  };
}

async function runSqlcmdQuery(envConfig, sqlText) {
  const wrappedQuery = `SET NOCOUNT ON; ${sqlText} FOR JSON PATH, INCLUDE_NULL_VALUES;`;
  const outFile = path.join(
    os.tmpdir(),
    `legacy-mssql-export-${Date.now()}-${Math.random().toString(16).slice(2)}.txt`,
  );
  const args = [
    '-S',
    envConfig.server,
    '-d',
    envConfig.database,
    '-U',
    envConfig.user,
    '-P',
    envConfig.password,
    '-y',
    '0',
    '-Y',
    '0',
    '-w',
    '65535',
    '-u',
    '-o',
    outFile,
    '-Q',
    wrappedQuery,
  ];
  try {
    const { stderr } = await execFileAsync('sqlcmd', args, {
      windowsHide: true,
      maxBuffer: 50 * 1024 * 1024,
      encoding: 'buffer',
    });
    const stderrText = decodeSqlcmdBuffer(stderr);
    if (stderrText && stderrText.trim()) {
      throw new Error(stderrText.trim());
    }
    const fileBuffer = fs.readFileSync(outFile);
    const text = decodeSqlcmdBuffer(fileBuffer)
      .replace(/^\uFEFF/, '')
      .trim();
    if (!text) return [];
    const cleaned = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !/\(\d+\s+rows?\s+affected\)/i.test(line))
      .join('\n');
    const start = cleaned.indexOf('[');
    const end = cleaned.lastIndexOf(']');
    const jsonText = start >= 0 && end >= start ? cleaned.slice(start, end + 1) : '';
    if (!jsonText) return [];
    const compactJsonText = jsonText.replace(/\r/g, '').replace(/\n/g, '');
    try {
      return JSON.parse(sanitizeJsonControlChars(compactJsonText));
    } catch (error) {
      throw new Error(`Không parse được JSON từ sqlcmd: ${error.message}`);
    }
  } finally {
    if (fs.existsSync(outFile)) {
      fs.unlinkSync(outFile);
    }
  }
}

async function createSqlcmdClient(envConfig) {
  return {
    mode: 'sqlcmd',
    async query(sqlText) {
      return runSqlcmdQuery(envConfig, sqlText);
    },
    async close() {},
  };
}

async function createMssqlClient() {
  const envConfig = resolveEnvConfig();
  try {
    return await createTediousClient(envConfig);
  } catch (_) {
    return createSqlcmdClient(envConfig);
  }
}

async function testConnection(client) {
  await client.query('SELECT 1 AS ok');
}

module.exports = {
  createMssqlClient,
  testConnection,
};
