// Visits and what was recorded in them. Nothing here is ever deleted: before an entry changes, the old
// version is copied to record_revisions, and wrong entries are voided with a reason.
const { pool, inTransaction } = require('../config/db');

// Table names can't be query parameters, so they only ever come from this list.
// owner: the column saying whose entry it is. Only that doctor may change it.
const TABLES = {
  encounter: { table: 'encounters', owner: 'doctor_id', columns: ['visit_date', 'chief_complaint', 'notes'] },
  diagnosis: { table: 'diagnoses', owner: 'created_by', columns: ['description', 'icd10_code'] },
  treatment: { table: 'treatments', owner: 'created_by', columns: ['description'] },
  prescription: { table: 'prescriptions', owner: 'created_by', columns: ['drug_name', 'dosage', 'frequency', 'duration', 'instructions'] },
  attachment: { table: 'attachments', owner: null, columns: ['original_name', 'stored_name', 'mime_type', 'size_bytes', 'description'] },
};

// THE SHARING RULE. A hospital always sees the visits it recorded. Visits from other hospitals are seen
// only by doctors, and only while the patient's permission for this hospital is active.
const VISIBLE = `(e.hospital_id = ? OR (? AND EXISTS (
  SELECT 1 FROM consents c WHERE c.patient_id = e.patient_id AND c.hospital_id = ? AND c.revoked_at IS NULL)))`;
const visibleTo = (account) => [account.hospital_id, account.role === 'doctor', account.hospital_id];

async function listVisits(account, patientId) {
  const [rows] = await pool.execute(
    `SELECT e.id, e.visit_date, e.chief_complaint, e.is_voided, e.hospital_id, h.name AS hospital_name, d.full_name AS doctor_name,
            (SELECT GROUP_CONCAT(x.description ORDER BY x.id SEPARATOR '; ') FROM diagnoses x
              WHERE x.encounter_id = e.id AND NOT x.is_voided) AS diagnoses,
            (SELECT COUNT(*) FROM attachments a WHERE a.encounter_id = e.id AND NOT a.is_voided) AS document_count
       FROM encounters e JOIN hospitals h ON h.id = e.hospital_id JOIN users d ON d.id = e.doctor_id
      WHERE e.patient_id = ? AND ${VISIBLE}
      ORDER BY e.visit_date DESC, e.id DESC`,
    [patientId, ...visibleTo(account)]
  );
  return rows;
}

// Returns null when the visit doesn't exist, belongs to another patient, or isn't shared with this account.
async function findVisit(account, patientId, visitId) {
  const [rows] = await pool.execute(
    `SELECT e.*, h.name AS hospital_name, d.full_name AS doctor_name, v.full_name AS voided_by_name
       FROM encounters e JOIN hospitals h ON h.id = e.hospital_id JOIN users d ON d.id = e.doctor_id
       LEFT JOIN users v ON v.id = e.voided_by
      WHERE e.id = ? AND e.patient_id = ? AND ${VISIBLE}`,
    [visitId, patientId, ...visibleTo(account)]
  );
  const visit = rows[0];
  if (!visit) return null;

  visit.versions = [];
  const byKey = { [`encounter:${visit.id}`]: visit };
  visit.entries = {};
  for (const kind of ['diagnosis', 'treatment', 'prescription', 'attachment']) {
    const author = kind === 'attachment' ? 'uploaded_by' : 'created_by';
    const [entries] = await pool.execute(
      `SELECT t.*, u.full_name AS author_name, v.full_name AS voided_by_name
         FROM ${TABLES[kind].table} t JOIN users u ON u.id = t.${author} LEFT JOIN users v ON v.id = t.voided_by
        WHERE t.encounter_id = ? ORDER BY t.id`,
      [visit.id]
    );
    visit.entries[kind] = entries;
    for (const entry of entries) {
      entry.versions = [];
      byKey[`${kind}:${entry.id}`] = entry;
    }
  }

  // Earlier versions, newest first, attached to the entry they belong to
  const keys = Object.keys(byKey).map((key) => key.split(':'));
  const [versions] = await pool.query(
    `SELECT r.entity_type, r.entity_id, r.snapshot, r.changed_at, u.full_name AS changed_by_name
       FROM record_revisions r JOIN users u ON u.id = r.changed_by
      WHERE r.change_type = 'edit' AND (r.entity_type, r.entity_id) IN (?) ORDER BY r.id DESC`,
    [keys]
  );
  for (const version of versions) byKey[`${version.entity_type}:${version.entity_id}`].versions.push(version);
  return visit;
}

async function insert(conn, kind, extra, form) {
  const { table, columns } = TABLES[kind];
  const names = [...Object.keys(extra), ...columns];
  const values = [...Object.values(extra), ...columns.map((column) => form[column] || null)];
  const [res] = await conn.execute(
    `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, values);
  return res.insertId;
}

const createVisit = (account, patientId, form) =>
  insert(pool, 'encounter', { patient_id: patientId, hospital_id: account.hospital_id, doctor_id: account.id }, form);

// Every change locks the visit first, so nothing can be added to a visit at the moment it is being voided.
async function lockOpenVisit(conn, account, visitId) {
  const [rows] = await conn.execute(
    'SELECT * FROM encounters WHERE id = ? AND hospital_id = ? AND NOT is_voided FOR UPDATE', [visitId, account.hospital_id]);
  return rows[0] || null;
}

// Returns the new entry's id, or null if the visit was voided in the meantime.
async function addEntry(account, visitId, kind, form) {
  return inTransaction(async (conn) => {
    if (!(await lockOpenVisit(conn, account, visitId))) return null;
    const author = kind === 'attachment' ? 'uploaded_by' : 'created_by';
    return insert(conn, kind, { encounter_id: visitId, [author]: account.id }, form);
  });
}

// Saves the current version, then runs the change. Returns null if this account may not change the entry.
async function revise(account, visitId, kind, id, changeType, change) {
  const { table, owner, columns } = TABLES[kind];
  return inTransaction(async (conn) => {
    let current = await lockOpenVisit(conn, account, visitId);
    if (current && kind !== 'encounter') {
      const [rows] = await conn.execute(
        `SELECT * FROM ${table} WHERE id = ? AND encounter_id = ? AND NOT is_voided FOR UPDATE`, [id, visitId]);
      current = rows[0];
    }
    if (!current || (owner && current[owner] !== account.id)) return null;

    const snapshot = Object.fromEntries(columns.map((column) => [column, current[column]]));
    const update = change(snapshot);
    if (!update) return { changed: [] };
    await conn.execute(
      'INSERT INTO record_revisions (entity_type, entity_id, change_type, snapshot, changed_by) VALUES (?, ?, ?, ?, ?)',
      [kind, id, changeType, JSON.stringify(snapshot), account.id]
    );
    await conn.execute(`UPDATE ${table} SET ${update.sql} WHERE id = ?`, [...update.values, id]);
    return { changed: update.changed };
  });
}

const edit = (account, visitId, kind, id, form) =>
  revise(account, visitId, kind, id, 'edit', (before) => {
    const changed = Object.keys(form).filter((column) => (form[column] || null) !== before[column]);
    if (!changed.length) return null;
    return { changed, sql: changed.map((column) => `${column} = ?`).join(', '), values: changed.map((column) => form[column] || null) };
  });

const voidEntry = (account, visitId, kind, id, reason) =>
  revise(account, visitId, kind, id, 'void', () => ({
    sql: 'is_voided = TRUE, void_reason = ?, voided_by = ?, voided_at = NOW()', values: [reason, account.id],
  }));

module.exports = { listVisits, findVisit, createVisit, addEntry, edit, voidEntry };
