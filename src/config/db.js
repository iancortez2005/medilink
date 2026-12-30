// Shared MySQL connection settings and pool used by the whole app.
const mysql = require('mysql2/promise');
require('dotenv').config({ quiet: true });

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1'];

function connectionOptions(user, password, extra = {}) {
  const host = process.env.DB_HOST;
  return {
    host,
    port: Number(process.env.DB_PORT) || 3306,
    user,
    password,
    dateStrings: true, // return DATE/DATETIME as plain strings, avoids timezone surprises
    // MySQL 8 logins need the server's public key on the first connection. Fetching it is only
    // safe when the database runs on this same computer, so it stays off for remote hosts.
    allowPublicKeyRetrieval: LOCAL_HOSTS.includes(host),
    ...extra,
  };
}

const pool = mysql.createPool({
  ...connectionOptions(process.env.DB_USER, process.env.DB_PASSWORD),
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
});

// Runs several queries as one: they are all saved, or none are.
async function inTransaction(work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { pool, connectionOptions, inTransaction };
