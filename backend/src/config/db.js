const path = require('path');
const fs = require('fs');
const { Pool, types } = require('pg');

// PostgreSQL DATE (OID 1082) sütunlarını saat dilimi kayması olmadan 'YYYY-MM-DD' olarak döndür.
types.setTypeParser(1082, (val) => val);

const DATE_OID = 1082;

function normalizeDateFields(result) {
  if (!result || !Array.isArray(result.rows) || !Array.isArray(result.fields)) {
    return result;
  }
  const dateCols = result.fields
    .filter((f) => f.dataTypeID === DATE_OID)
    .map((f) => f.name);

  if (dateCols.length > 0) {
    for (const row of result.rows) {
      for (const col of dateCols) {
        if (row[col] instanceof Date) {
          row[col] = row[col].toISOString().slice(0, 10);
        }
      }
    }
  }
  return result;
}

/**
 * Gömülü PostgreSQL (PGlite) için pg.Pool uyumlu adaptör.
 * Yerel geliştirmede harici PostgreSQL sunucusu kurulu olmasa bile gerçek PostgreSQL motoru çalıştırır.
 */
function createPGlitePool(connectionString) {
  const { PGlite } = require('@electric-sql/pglite');

  let dataDir;
  if (connectionString === 'memory://' || connectionString === 'pglite://memory') {
    dataDir = undefined; // bellek içi (testler için)
  } else {
    const rawPath = connectionString.replace(/^pglite:\/\//, '') || './data/pglite';
    dataDir = path.isAbsolute(rawPath)
      ? rawPath
      : path.resolve(__dirname, '..', '..', rawPath);
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const db = new PGlite(dataDir);
  let mutex = Promise.resolve();

  async function runQuery(text, params) {
    if ((!params || params.length === 0) && text.includes(';') && text.trim().indexOf(';') < text.trim().length - 1) {
      const results = await db.exec(text);
      const last = results[results.length - 1] || { rows: [], fields: [] };
      return normalizeDateFields(last);
    }
    const res = await db.query(text, params);
    return normalizeDateFields(res);
  }

  return {
    isPGlite: true,
    async query(text, params) {
      await mutex;
      return runQuery(text, params);
    },
    async connect() {
      let releaseLock;
      const prevLock = mutex;
      mutex = new Promise((resolve) => {
        releaseLock = resolve;
      });
      await prevLock;

      let released = false;
      return {
        query: (text, params) => runQuery(text, params),
        release: () => {
          if (!released) {
            released = true;
            releaseLock();
          }
        },
      };
    },
    async end() {
      await db.close();
    },
  };
}

const connectionString = process.env.DATABASE_URL || 'pglite://./data/pglite';
const usePGlite =
  connectionString.startsWith('pglite://') ||
  connectionString === 'memory://';

let pool;

if (usePGlite) {
  pool = createPGlitePool(connectionString);
} else {
  pool = new Pool({ connectionString });
  pool.on('error', (err) => {
    console.error('Beklenmeyen PostgreSQL havuz hatası:', err);
  });
}

module.exports = { pool };
