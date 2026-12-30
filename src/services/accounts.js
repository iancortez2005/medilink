// Staff and patients live in different tables. This module hides that difference from the login code.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');

const BCRYPT_COST = 12;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

// Compared against when no account matches, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('no-such-account', BCRYPT_COST);

const TABLES = {
  user: { table: 'users', key: 'id' },
  patient: { table: 'patient_accounts', key: 'patient_id' },
};

// Accepts "ML-2026-000001", "ml2026000001" or "2026 000001" and returns the official format.
function normalizeMedilinkId(value) {
  const compact = String(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = compact.match(/^(?:ML)?(\d{4})(\d{6})$/);
  return match ? `ML-${match[1]}-${match[2]}` : null;
}

const STAFF_SELECT = `
  SELECT 'user' AS type, u.id, u.full_name AS name, u.role, u.hospital_id, h.name AS hospital_name,
         u.password_hash, u.must_change_password,
         (u.is_active AND (h.id IS NULL OR h.is_active)) AS is_active
    FROM users u LEFT JOIN hospitals h ON h.id = u.hospital_id`;

const PATIENT_SELECT = `
  SELECT 'patient' AS type, p.id, p.medilink_id, CONCAT(p.first_name, ' ', p.last_name) AS name, 'patient' AS role,
         NULL AS hospital_id, NULL AS hospital_name,
         a.password_hash, a.must_change_password, a.is_active
    FROM patient_accounts a JOIN patients p ON p.id = a.patient_id`;

async function findByLogin(type, identifier) {
  if (type === 'patient') {
    const medilinkId = normalizeMedilinkId(identifier);
    if (!medilinkId) return null;
    const [rows] = await pool.execute(`${PATIENT_SELECT} WHERE p.medilink_id = ?`, [medilinkId]);
    return rows[0] || null;
  }
  const [rows] = await pool.execute(`${STAFF_SELECT} WHERE u.email = ?`, [identifier]);
  return rows[0] || null;
}

async function findById(type, id) {
  const sql = type === 'patient' ? `${PATIENT_SELECT} WHERE p.id = ?` : `${STAFF_SELECT} WHERE u.id = ?`;
  const [rows] = await pool.execute(sql, [id]);
  return rows[0] || null;
}

// Counts the attempt BEFORE the password is checked, so many parallel guesses can't slip past the limit.
// Returns false when the account is currently locked.
async function reserveAttempt({ type, id }) {
  const { table, key } = TABLES[type];
  await pool.execute(
    `UPDATE ${table} SET failed_login_count = 0, locked_until = NULL WHERE ${key} = ? AND locked_until <= NOW()`,
    [id]
  );
  const [result] = await pool.execute(
    `UPDATE ${table}
        SET failed_login_count = failed_login_count + 1,
            locked_until = IF(failed_login_count >= ${MAX_ATTEMPTS}, NOW() + INTERVAL ${LOCK_MINUTES} MINUTE, NULL)
      WHERE ${key} = ? AND locked_until IS NULL`,
    [id]
  );
  return result.affectedRows === 1;
}

// Returns { ok, account, reason }. The reason is only for the activity log, never shown to the visitor.
async function authenticate(type, identifier, password) {
  const account = await findByLogin(type, identifier);
  const allowed = account ? await reserveAttempt(account) : false;
  const matches = await bcrypt.compare(password, allowed ? account.password_hash : DUMMY_HASH);

  if (!account) return { ok: false, account: null, reason: 'unknown_account' };
  if (!allowed) return { ok: false, account, reason: 'locked' };
  if (!matches) return { ok: false, account, reason: 'wrong_password' };
  if (!account.is_active) return { ok: false, account, reason: 'disabled' };

  const { table, key } = TABLES[type];
  await pool.execute(
    `UPDATE ${table} SET failed_login_count = 0, locked_until = NULL, last_login_at = NOW() WHERE ${key} = ?`,
    [account.id]
  );
  return { ok: true, account };
}

// Used when a signed-in person re-enters their password. Same lockout rules as signing in.
async function verifyCurrent(account, password) {
  if (!(await reserveAttempt(account))) return false;
  const { table, key } = TABLES[account.type];
  const [rows] = await pool.execute(`SELECT password_hash FROM ${table} WHERE ${key} = ?`, [account.id]);
  const matches = await bcrypt.compare(password, rows[0].password_hash);
  if (matches) {
    await pool.execute(`UPDATE ${table} SET failed_login_count = 0, locked_until = NULL WHERE ${key} = ?`, [account.id]);
  }
  return matches;
}

// Returns an error message, or null if the new password is acceptable.
function passwordProblem(password) {
  if (password.length < 8) return 'Use at least 8 characters.';
  // bcrypt silently ignores everything after 72 bytes
  if (Buffer.byteLength(password) > 72) return 'Use 72 characters or fewer.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Include at least one letter and one number.';
  return null;
}

const hashPassword = (password) => bcrypt.hash(password, BCRYPT_COST);

// Kept in the session and compared on every request. It changes with the password, so changing or
// resetting a password signs out every other browser that was still using the old one.
function passwordStamp(account) {
  return crypto.createHash('sha256').update(account.password_hash).digest('hex');
}

async function setPassword({ type, id }, password) {
  const { table, key } = TABLES[type];
  const hash = await hashPassword(password);
  await pool.execute(`UPDATE ${table} SET password_hash = ?, must_change_password = FALSE WHERE ${key} = ?`, [hash, id]);
}

module.exports = { authenticate, verifyCurrent, findById, passwordProblem, setPassword, hashPassword, passwordStamp };
