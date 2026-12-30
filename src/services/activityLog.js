const { pool } = require('../config/db');

// Every write to the activity log goes through here. The log is append-only at the database level.
async function logActivity(req, entry) {
  const {
    actorType = 'anonymous', actorId = null, actorRole = null, hospitalId = null,
    action, targetType = null, targetId = null, patientId = null, details = null,
  } = entry;

  await pool.execute(
    `INSERT INTO activity_logs
       (actor_type, actor_id, actor_role, hospital_id, action, target_type, target_id, patient_id, ip_address, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [actorType, actorId, actorRole, hospitalId, action, targetType, targetId, patientId,
      req.ip || null, details ? JSON.stringify(details) : null]
  );
}

// Describes the signed-in account in a log entry
const actor = (a) => ({ actorType: a.type, actorId: a.id, actorRole: a.role, hospitalId: a.hospital_id });

module.exports = { logActivity, actor };
