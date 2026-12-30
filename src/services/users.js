// Creating and managing staff accounts. Signing in is handled by accounts.js.
const crypto = require('crypto');
const { pool } = require('../config/db');
const { hashPassword } = require('./accounts');

// Leaves out characters that are easy to misread when a password is copied by hand (0/O, 1/l/I)
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';

// Eight random letters and four random digits, e.g. "hTqMwzRk-4827"
function generateTempPassword() {
  const pick = (chars, count) => Array.from({ length: count }, () => chars[crypto.randomInt(chars.length)]).join('');
  return `${pick(LETTERS, 8)}-${pick(DIGITS, 4)}`;
}

// Every query below is limited to one hospital and to the roles the signed-in admin may manage.
// Changing the number in the address bar therefore can't reach another hospital's accounts.
const IN_SCOPE = 'hospital_id = ? AND role IN (?)';

async function list({ hospitalId, roles }, { search = '', role = '', status = '' } = {}) {
  let sql = `SELECT id, full_name, email, medical_id, role, is_active, must_change_password, last_login_at,
                    COALESCE(locked_until > NOW(), FALSE) AS is_locked
               FROM users WHERE ${IN_SCOPE}`;
  const params = [hospitalId, roles];
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    sql += ' AND (full_name LIKE ? OR email LIKE ? OR medical_id LIKE ?)';
    params.push(like, like, like);
  }
  if (roles.includes(role)) { sql += ' AND role = ?'; params.push(role); }
  if (status) { sql += ' AND is_active = ?'; params.push(status === 'active'); }
  const [rows] = await pool.query(`${sql} ORDER BY is_active DESC, full_name`, params);
  return rows;
}

async function find({ hospitalId, roles }, id) {
  const [rows] = await pool.query(
    `SELECT id, full_name, email, medical_id, role, is_active, must_change_password, last_login_at, created_at,
            COALESCE(locked_until > NOW(), FALSE) AS is_locked
       FROM users WHERE id = ? AND ${IN_SCOPE}`,
    [id, hospitalId, roles]
  );
  return rows[0] || null;
}

// The temporary password is returned once so it can be shown to the admin. Only its hash is stored.
async function create({ hospitalId, role, fullName, email, medicalId = null, createdBy }, conn = pool) {
  const tempPassword = generateTempPassword();
  const [res] = await conn.execute(
    `INSERT INTO users (hospital_id, role, full_name, email, medical_id, password_hash, must_change_password, created_by)
     VALUES (?, ?, ?, ?, ?, ?, TRUE, ?)`,
    [hospitalId, role, fullName, email, medicalId, await hashPassword(tempPassword), createdBy]
  );
  return { id: res.insertId, tempPassword };
}

async function update({ hospitalId, roles }, id, { fullName, email, medicalId = null }) {
  await pool.query(`UPDATE users SET full_name = ?, email = ?, medical_id = ? WHERE id = ? AND ${IN_SCOPE}`,
    [fullName, email, medicalId, id, hospitalId, roles]);
}

// Also clears a lockout, since a locked-out person is usually the one asking for a new password
async function resetPassword({ hospitalId, roles }, id) {
  const tempPassword = generateTempPassword();
  await pool.query(
    `UPDATE users SET password_hash = ?, must_change_password = TRUE, failed_login_count = 0, locked_until = NULL
      WHERE id = ? AND ${IN_SCOPE}`,
    [await hashPassword(tempPassword), id, hospitalId, roles]
  );
  return tempPassword;
}

async function setActive({ hospitalId, roles }, id, active) {
  const [res] = await pool.query(`UPDATE users SET is_active = ? WHERE id = ? AND is_active <> ? AND ${IN_SCOPE}`,
    [active, id, active, hospitalId, roles]);
  return res.affectedRows === 1;
}

module.exports = { generateTempPassword, list, find, create, update, resetPassword, setActive };
