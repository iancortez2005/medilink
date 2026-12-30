const { pool } = require('../config/db');
const users = require('./users');

async function list() {
  const [rows] = await pool.execute(`
    SELECT h.id, h.code, h.name, h.address, h.is_active,
           COUNT(IF(u.role = 'hospital_admin' AND u.is_active, 1, NULL)) AS admins,
           COUNT(IF(u.role IN ('doctor', 'records_staff') AND u.is_active, 1, NULL)) AS staff
      FROM hospitals h LEFT JOIN users u ON u.hospital_id = h.id
     GROUP BY h.id ORDER BY h.name`);
  return rows;
}

async function find(id) {
  const [rows] = await pool.execute('SELECT id, code, name, address, is_active, created_at FROM hospitals WHERE id = ?', [id]);
  return rows[0] || null;
}

// Saves the hospital and its first administrator together. If either one fails, neither is kept,
// so there is never a hospital that nobody can manage.
async function createWithAdmin({ code, name, address }, admin, createdBy) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [res] = await conn.execute('INSERT INTO hospitals (code, name, address) VALUES (?, ?, ?)', [code, name, address]);
    const created = await users.create({ ...admin, hospitalId: res.insertId, role: 'hospital_admin', createdBy }, conn);
    await conn.commit();
    return { hospitalId: res.insertId, adminId: created.id, tempPassword: created.tempPassword };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function update(id, { name, address }) {
  await pool.execute('UPDATE hospitals SET name = ?, address = ? WHERE id = ?', [name, address, id]);
}

async function setActive(id, active) {
  const [res] = await pool.execute('UPDATE hospitals SET is_active = ? WHERE id = ? AND is_active <> ?', [active, id, active]);
  return res.affectedRows === 1;
}

module.exports = { list, find, createWithAdmin, update, setActive };
