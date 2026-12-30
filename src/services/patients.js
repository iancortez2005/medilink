// Patient profiles, their link to each hospital, their sign-in, and their permission to share records.
const { pool } = require('../config/db');
const { hashPassword } = require('./accounts');
const { generateTempPassword } = require('./users');
const { encrypt, decrypt, lookupHash } = require('../utils/crypto');
const { formatMedilinkId, normalizeMedilinkId, normalizePhilhealth } = require('../utils/patientIds');

const PAGE_SIZE = 50;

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

// 'active' while this hospital holds the patient's permission, 'revoked' if it was withdrawn, otherwise 'none'
const CONSENT_STATUS = `
  CASE WHEN EXISTS (SELECT 1 FROM consents c WHERE c.patient_id = p.id AND c.hospital_id = ph.hospital_id AND c.revoked_at IS NULL) THEN 'active'
       WHEN EXISTS (SELECT 1 FROM consents c WHERE c.patient_id = p.id AND c.hospital_id = ph.hospital_id) THEN 'revoked'
       ELSE 'none' END`;

// Lists only patients registered at this hospital. Fetches one extra row to know whether there are more.
async function list(hospitalId, { search = '', consent = '' } = {}) {
  let sql = `SELECT p.id, p.medilink_id, p.first_name, p.middle_name, p.last_name, p.sex, p.birthdate, ${CONSENT_STATUS} AS consent
               FROM patient_hospitals ph JOIN patients p ON p.id = ph.patient_id
              WHERE ph.hospital_id = ?`;
  const params = [hospitalId];
  const medilinkId = normalizeMedilinkId(search);
  if (medilinkId) {
    sql += ' AND p.medilink_id = ?';
    params.push(medilinkId);
  } else {
    // Every word must match some part of the name, so "cruz juan" and "Juan Dela Cruz" both work
    for (const word of search.split(/[\s,]+/).filter(Boolean)) {
      sql += " AND CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name, p.medilink_id) LIKE ?";
      params.push(`%${word.replace(/[\\%_]/g, '\\$&')}%`);
    }
  }
  if (consent) sql += ` HAVING consent ${consent === 'active' ? '=' : '<>'} 'active'`;
  const [rows] = await pool.query(`${sql} ORDER BY p.last_name, p.first_name, p.id LIMIT ${PAGE_SIZE + 1}`, params);
  return { patients: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}

// Returns null unless the patient is registered at this hospital, so changing the number in the
// address bar can't open the profile of another hospital's patient.
async function find(hospitalId, id) {
  const [rows] = await pool.execute(
    `SELECT p.*, ph.registered_at, ${CONSENT_STATUS} AS consent,
            a.patient_id IS NOT NULL AS has_account, a.must_change_password, a.last_login_at, a.is_active,
            COALESCE(a.locked_until > NOW(), FALSE) AS is_locked
       FROM patient_hospitals ph
       JOIN patients p ON p.id = ph.patient_id
       LEFT JOIN patient_accounts a ON a.patient_id = p.id
      WHERE ph.hospital_id = ? AND p.id = ?`,
    [hospitalId, id]
  );
  const patient = rows[0];
  if (!patient) return null;
  patient.philhealth = patient.philhealth_no_enc ? decrypt(patient.philhealth_no_enc) : null;
  delete patient.philhealth_no_enc;
  delete patient.philhealth_lookup;
  return patient;
}

// Looks across ALL hospitals for a profile the person may already have. The date of birth is always
// required, so nobody can browse other hospitals' patients by typing MediLink IDs one after another.
async function findMatches(hospitalId, { idNumber = '', firstName = '', lastName = '', birthdate }) {
  const where = [];
  const params = [hospitalId, birthdate];
  const medilinkId = normalizeMedilinkId(idNumber);
  const philhealth = normalizePhilhealth(idNumber);
  if (medilinkId) { where.push('p.medilink_id = ?'); params.push(medilinkId); }
  if (philhealth) { where.push('p.philhealth_lookup = ?'); params.push(lookupHash(philhealth)); }
  if (firstName && lastName) { where.push('(p.last_name = ? AND p.first_name = ?)'); params.push(lastName, firstName); }
  if (!where.length) return [];
  const [rows] = await pool.execute(
    `SELECT p.id, p.medilink_id, p.first_name, p.middle_name, p.last_name, p.sex, p.birthdate,
            RIGHT(p.contact_number, 4) AS contact_ending, ph.patient_id IS NOT NULL AS registered_here
       FROM patients p LEFT JOIN patient_hospitals ph ON ph.patient_id = p.id AND ph.hospital_id = ?
      WHERE p.birthdate = ? AND (${where.join(' OR ')})
      ORDER BY p.id LIMIT 20`,
    params
  );
  return rows;
}

function profileValues(form) {
  const philhealth = normalizePhilhealth(form.philhealth);
  return [form.firstName, form.middleName || null, form.lastName, form.sex, form.birthdate,
    form.contactNumber || null, form.email || null, form.address || null,
    philhealth ? encrypt(philhealth) : null, philhealth ? lookupHash(philhealth) : null];
}

const addConsent = (conn, patientId, hospitalId, userId) =>
  conn.execute('INSERT INTO consents (patient_id, hospital_id, granted_by) VALUES (?, ?, ?)', [patientId, hospitalId, userId]);

const addLink = (conn, patientId, hospitalId, userId) =>
  conn.execute('INSERT INTO patient_hospitals (patient_id, hospital_id, registered_by) VALUES (?, ?, ?)', [patientId, hospitalId, userId]);

// Profile, hospital link, permission and sign-in are saved together or not at all.
async function register(form, { hospitalId, userId, consent, withAccount }) {
  const tempPassword = withAccount ? generateTempPassword() : null;
  const hash = tempPassword && await hashPassword(tempPassword);
  return inTransaction(async (conn) => {
    const [res] = await conn.execute(
      `INSERT INTO patients (first_name, middle_name, last_name, sex, birthdate, contact_number, email, address,
                             philhealth_no_enc, philhealth_lookup, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [...profileValues(form), userId]
    );
    const id = res.insertId;
    const medilinkId = formatMedilinkId(id);
    await conn.execute('UPDATE patients SET medilink_id = ? WHERE id = ?', [medilinkId, id]);
    await addLink(conn, id, hospitalId, userId);
    if (consent) await addConsent(conn, id, hospitalId, userId);
    if (hash) {
      await conn.execute('INSERT INTO patient_accounts (patient_id, password_hash, created_by) VALUES (?, ?, ?)', [id, hash, userId]);
    }
    return { id, medilinkId, tempPassword };
  });
}

// Registers an existing profile at one more hospital. Returns false if it was already registered there.
async function link(patientId, { hospitalId, userId, consent }) {
  try {
    await inTransaction(async (conn) => {
      await addLink(conn, patientId, hospitalId, userId);
      if (consent) await addConsent(conn, patientId, hospitalId, userId);
    });
    return true;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return false;
    throw err;
  }
}

async function update(id, form) {
  await pool.execute(
    `UPDATE patients SET first_name = ?, middle_name = ?, last_name = ?, sex = ?, birthdate = ?, contact_number = ?,
                         email = ?, address = ?, philhealth_no_enc = ?, philhealth_lookup = ? WHERE id = ?`,
    [...profileValues(form), id]
  );
}

async function consentHistory(hospitalId, patientId) {
  const [rows] = await pool.execute(
    `SELECT c.granted_at, g.full_name AS granted_by, c.revoked_at, c.revoked_by_type, r.full_name AS revoked_by
       FROM consents c
       JOIN users g ON g.id = c.granted_by
       LEFT JOIN users r ON c.revoked_by_type = 'user' AND r.id = c.revoked_by_id
      WHERE c.patient_id = ? AND c.hospital_id = ? ORDER BY c.id DESC`,
    [patientId, hospitalId]
  );
  return rows;
}

// Locking the hospital link first makes two clicks at the same moment wait for each other,
// so a patient never ends up with two active permissions for one hospital.
async function grantConsent(hospitalId, patientId, userId) {
  return inTransaction(async (conn) => {
    await conn.execute('SELECT 1 FROM patient_hospitals WHERE patient_id = ? AND hospital_id = ? FOR UPDATE', [patientId, hospitalId]);
    const [active] = await conn.execute(
      'SELECT id FROM consents WHERE patient_id = ? AND hospital_id = ? AND revoked_at IS NULL FOR UPDATE', [patientId, hospitalId]);
    if (active.length) return false;
    await addConsent(conn, patientId, hospitalId, userId);
    return true;
  });
}

async function revokeConsent(hospitalId, patientId, userId) {
  const [res] = await pool.execute(
    `UPDATE consents SET revoked_at = NOW(), revoked_by_type = 'user', revoked_by_id = ?
      WHERE patient_id = ? AND hospital_id = ? AND revoked_at IS NULL`,
    [userId, patientId, hospitalId]
  );
  return res.affectedRows > 0;
}

// Creates the patient's sign-in, or gives an existing one a new temporary password and clears any lockout.
// The password is returned once so it can be shown to the staff member. Only its hash is stored.
async function issuePassword(patientId, userId) {
  const tempPassword = generateTempPassword();
  await pool.execute(
    `INSERT INTO patient_accounts (patient_id, password_hash, created_by) VALUES (?, ?, ?) AS fresh
     ON DUPLICATE KEY UPDATE password_hash = fresh.password_hash, must_change_password = TRUE,
                             failed_login_count = 0, locked_until = NULL`,
    [patientId, await hashPassword(tempPassword), userId]
  );
  return tempPassword;
}

module.exports = { PAGE_SIZE, list, find, findMatches, register, link, update, consentHistory, grantConsent, revokeConsent, issuePassword };
