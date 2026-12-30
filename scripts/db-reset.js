// Rebuilds the MediLink database from scratch: schema, app account with limited rights, then demo data.
// WARNING: this deletes the existing "medilink" database and the uploaded documents. Run with:  npm run db:reset
const fs = require('fs');
const path = require('path');
const readline = require('readline/promises');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
require('dotenv').config({ quiet: true });

const { encrypt, lookupHash } = require('../src/utils/crypto');
const { formatMedilinkId, normalizePhilhealth } = require('../src/utils/patientIds');
const seed = require('../database/seed-data');
const { connectionOptions } = require('../src/config/db');
const { FOLDER: DOCUMENTS } = require('../src/services/documents');

const BCRYPT_COST = 12;
const env = process.env;

function requireEnv(names) {
  const missing = names.filter((n) => !env[n]);
  if (missing.length) {
    console.error(`Missing in .env: ${missing.join(', ')}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
  // Database names can't be passed as query parameters, so only allow safe characters
  if (!/^[A-Za-z0-9_]+$/.test(env.DB_NAME) || !/^[A-Za-z0-9_]+$/.test(env.DB_USER)) {
    console.error('DB_NAME and DB_USER may only contain letters, numbers and underscores.');
    process.exit(1);
  }
}

async function confirm() {
  if (process.argv.includes('--yes')) return;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`This will DELETE the "${env.DB_NAME}" database, all its data and the uploaded documents. Type RESET to continue: `);
  rl.close();
  if (answer.trim() !== 'RESET') {
    console.log('Cancelled. Nothing was changed.');
    process.exit(0);
  }
}

async function createDatabase() {
  const root = await mysql.createConnection(
    connectionOptions(env.DB_ROOT_USER, env.DB_ROOT_PASSWORD, { multipleStatements: true })
  );
  const db = env.DB_NAME;
  const appUser = env.DB_USER;

  await root.query(`DROP DATABASE IF EXISTS \`${db}\``);
  await root.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await root.query(`USE \`${db}\``);
  await root.query(fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8'));

  // The app connects with its own account that has only the rights it needs (least privilege).
  // There are no hard deletes in MediLink, so DELETE is granted only on the sessions table,
  // and the activity log and saved record versions get SELECT + INSERT only, so the database keeps them append-only.
  const [tables] = await root.query('SHOW TABLES');
  const tableNames = tables.map((row) => Object.values(row)[0]);
  for (const host of ['localhost', '127.0.0.1']) {
    await root.query('CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?', [appUser, host, env.DB_PASSWORD]);
    await root.query('ALTER USER ?@? IDENTIFIED BY ?', [appUser, host, env.DB_PASSWORD]);
    await root.query(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM ?@?`, [appUser, host]);
    for (const table of tableNames) {
      let rights = 'SELECT, INSERT, UPDATE';
      if (['activity_logs', 'record_revisions'].includes(table)) rights = 'SELECT, INSERT';
      if (table === 'sessions') rights = 'SELECT, INSERT, UPDATE, DELETE';
      await root.query(`GRANT ${rights} ON \`${db}\`.\`${table}\` TO ?@?`, [appUser, host]);
    }
  }
  await root.end();
  console.log(`Created database "${db}" (${tableNames.length} tables) and app account "${appUser}".`);
}

async function seedData() {
  // Seeding runs as the limited app account, which also proves its permissions are enough.
  const conn = await mysql.createConnection(
    connectionOptions(env.DB_USER, env.DB_PASSWORD, { database: env.DB_NAME })
  );
  await conn.beginTransaction();
  try {
    const demoHash = await bcrypt.hash(seed.DEMO_PASSWORD, BCRYPT_COST);
    const tempHash = await bcrypt.hash(seed.TEMP_PASSWORD, BCRYPT_COST);

    const hospitalIds = {};
    for (const h of seed.hospitals) {
      const [res] = await conn.execute('INSERT INTO hospitals (code, name, address) VALUES (?, ?, ?)', [h.code, h.name, h.address]);
      hospitalIds[h.code] = res.insertId;
    }

    const userIds = {};
    const userHospital = {};
    for (const u of seed.users) {
      const creator = u.role === 'system_admin' ? null
        : u.role === 'hospital_admin' ? userIds.sysadmin
        : userIds[`${u.hospital.toLowerCase()}_admin`];
      const [res] = await conn.execute(
        `INSERT INTO users (hospital_id, role, full_name, email, medical_id, password_hash, must_change_password, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [u.hospital ? hospitalIds[u.hospital] : null, u.role, u.full_name, u.email, u.medical_id || null, u.temp ? tempHash : demoHash, !!u.temp, creator]
      );
      userIds[u.key] = res.insertId;
      userHospital[u.key] = u.hospital ? hospitalIds[u.hospital] : null;
    }

    const patientIds = {};
    const patientLogins = [];
    for (const p of seed.patients) {
      const phil = normalizePhilhealth(p.philhealth);
      const [res] = await conn.execute(
        `INSERT INTO patients (first_name, middle_name, last_name, sex, birthdate, contact_number, email, address,
                               philhealth_no_enc, philhealth_lookup, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [p.first_name, p.middle_name, p.last_name, p.sex, p.birthdate, p.contact_number, p.email, p.address,
          phil ? encrypt(phil) : null, phil ? lookupHash(phil) : null, userIds[p.registered_by]]
      );
      const medilinkId = formatMedilinkId(res.insertId);
      await conn.execute('UPDATE patients SET medilink_id = ? WHERE id = ?', [medilinkId, res.insertId]);
      patientIds[p.key] = res.insertId;

      await conn.execute(
        'INSERT INTO patient_accounts (patient_id, password_hash, must_change_password, created_by) VALUES (?, ?, ?, ?)',
        [res.insertId, p.tempAccount ? tempHash : demoHash, !!p.tempAccount, userIds[p.registered_by]]
      );
      patientLogins.push({ name: `${p.first_name} ${p.last_name}`, medilinkId, password: p.tempAccount ? seed.TEMP_PASSWORD : seed.DEMO_PASSWORD });

      for (const link of p.hospitals) {
        await conn.execute('INSERT INTO patient_hospitals (patient_id, hospital_id, registered_by) VALUES (?, ?, ?)',
          [res.insertId, hospitalIds[link.code], userIds[link.by]]);
        if (link.consent === 'none') continue;
        const revoked = link.consent === 'revoked';
        await conn.execute(
          `INSERT INTO consents (patient_id, hospital_id, granted_by, revoked_at, revoked_by_type, revoked_by_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [res.insertId, hospitalIds[link.code], userIds[link.by], revoked ? new Date() : null, revoked ? 'patient' : null, revoked ? res.insertId : null]
        );
      }
    }

    let entryCount = 0;
    for (const e of seed.encounters) {
      const doctorId = userIds[e.doctor];
      const [res] = await conn.execute(
        `INSERT INTO encounters (patient_id, hospital_id, doctor_id, visit_date, chief_complaint, notes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [patientIds[e.patient], userHospital[e.doctor], doctorId, e.visit_date, e.chief_complaint, e.notes]
      );
      const encounterId = res.insertId;

      for (const d of e.diagnoses) {
        const [dx] = await conn.execute(
          'INSERT INTO diagnoses (encounter_id, description, icd10_code, created_by) VALUES (?, ?, ?, ?)',
          [encounterId, d.description, d.icd10_code, doctorId]
        );
        if (d.voided) {
          // Same steps the app will follow: snapshot first, then mark as voided
          await conn.execute(
            `INSERT INTO record_revisions (entity_type, entity_id, change_type, snapshot, changed_by)
             VALUES ('diagnosis', ?, 'void', ?, ?)`,
            [dx.insertId, JSON.stringify({ description: d.description, icd10_code: d.icd10_code }), doctorId]
          );
          await conn.execute(
            'UPDATE diagnoses SET is_voided = TRUE, void_reason = ?, voided_by = ?, voided_at = NOW() WHERE id = ?',
            [d.voided, doctorId, dx.insertId]
          );
        }
        entryCount++;
      }
      for (const rx of e.prescriptions) {
        await conn.execute(
          `INSERT INTO prescriptions (encounter_id, drug_name, dosage, frequency, duration, instructions, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [encounterId, rx.drug_name, rx.dosage, rx.frequency, rx.duration, rx.instructions, doctorId]
        );
        entryCount++;
      }
      for (const t of e.treatments) {
        await conn.execute('INSERT INTO treatments (encounter_id, description, created_by) VALUES (?, ?, ?)',
          [encounterId, t.description, doctorId]);
        entryCount++;
      }
    }

    await conn.commit();
    console.log(`Seeded ${seed.hospitals.length} hospitals, ${seed.users.length} staff accounts, ${seed.patients.length} patients, ` +
      `${seed.encounters.length} visits and ${entryCount} record entries.\n`);
    printLogins(patientLogins);
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    await conn.end();
  }
}

function printLogins(patientLogins) {
  console.log('Demo staff logins (email / password):');
  for (const u of seed.users) {
    const pw = u.temp ? `${seed.TEMP_PASSWORD}  (must change on first login)` : seed.DEMO_PASSWORD;
    console.log(`  ${u.role.padEnd(15)} ${u.email.padEnd(28)} ${pw}`);
  }
  console.log('\nDemo patient logins (MediLink ID / password):');
  for (const p of patientLogins) {
    const note = p.password === seed.TEMP_PASSWORD ? '  (must change on first login)' : '';
    console.log(`  ${p.name.padEnd(22)} ${p.medilinkId}  ${p.password}${note}`);
  }
}

(async () => {
  requireEnv(['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_ROOT_USER', 'DATA_ENCRYPTION_KEY']);
  await confirm();
  await createDatabase();
  // Documents belong to records that no longer exist
  fs.rmSync(DOCUMENTS, { recursive: true, force: true });
  await seedData();
})().catch((err) => {
  console.error('\nDatabase reset failed:', err.message);
  process.exit(1);
});
