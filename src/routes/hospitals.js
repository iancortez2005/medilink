// Hospital registration and settings. System Admin only (see app.js).
const express = require('express');
const hospitals = require('../services/hospitals');
const users = require('../services/users');
const { logActivity, actor } = require('../services/activityLog');
const { clean, hospitalErrors, codeError, personErrors } = require('../utils/validate');

const router = express.Router();

const NOTICES = { saved: 'Changes saved.', disabled: 'Hospital disabled.', enabled: 'Hospital enabled.' };

router.param('hospitalId', async (req, res, next, id) => {
  req.hospital = /^\d{1,9}$/.test(id) ? await hospitals.find(id) : null;
  if (!req.hospital) return res.status(404).render('error', { title: 'Hospital not found', message: 'It may have been typed incorrectly.' });
  next();
});

const log = (req, action, hospitalId, details = null) =>
  logActivity(req, { ...actor(req.account), action, targetType: 'hospital', targetId: hospitalId, details });

router.get('/', async (req, res) => {
  res.render('hospitals/list', { hospitals: await hospitals.list() });
});

router.get('/new', (req, res) => res.render('hospitals/new', { form: {}, errors: {} }));

router.post('/', async (req, res) => {
  const form = {
    name: clean(req.body.name),
    code: clean(req.body.code).toUpperCase(),
    address: clean(req.body.address),
    fullName: clean(req.body.fullName),
    email: clean(req.body.email).toLowerCase(),
  };
  const errors = { ...hospitalErrors(form), ...personErrors(form) };
  const badCode = codeError(form.code);
  if (badCode) errors.code = badCode;
  const retry = () => res.status(400).render('hospitals/new', { form, errors });
  if (Object.keys(errors).length) return retry();

  let created;
  try {
    created = await hospitals.createWithAdmin(form, form, req.account.id);
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    if (err.sqlMessage.includes('users.email')) errors.email = 'This email already has a MediLink account.';
    else errors.code = 'Another hospital already uses this code.';
    return retry();
  }

  await log(req, 'hospital_create', created.hospitalId, { code: form.code, name: form.name });
  await logActivity(req, {
    ...actor(req.account), action: 'user_create', targetType: 'user', targetId: created.adminId,
    details: { role: 'hospital_admin', target_hospital_id: created.hospitalId },
  });
  res.render('accounts/password', {
    heading: 'Hospital registered', person: form.fullName, loginId: form.email, tempPassword: created.tempPassword,
    next: `/hospitals/${created.hospitalId}`, nextLabel: `Go to ${form.name}`,
  });
});

async function showHospital(req, res, { form, errors = {}, status = 200 } = {}) {
  const admins = await users.list({ hospitalId: req.hospital.id, roles: ['hospital_admin'] });
  res.status(status).render('hospitals/show', {
    hospital: req.hospital, admins, form: form || req.hospital, errors, notice: NOTICES[req.query.notice] || null,
  });
}

router.get('/:hospitalId', (req, res) => showHospital(req, res));

router.post('/:hospitalId', async (req, res) => {
  const form = { name: clean(req.body.name), address: clean(req.body.address) };
  const errors = hospitalErrors(form);
  if (Object.keys(errors).length) return showHospital(req, res, { form, errors, status: 400 });

  const { id, name, address } = req.hospital;
  if (form.name !== name || form.address !== address) {
    await hospitals.update(id, form);
    await log(req, 'hospital_update', id, { before: { name, address }, after: form });
  }
  res.redirect(303, `/hospitals/${id}?notice=saved`);
});

// Disabling a hospital blocks every account that belongs to it at once (see STAFF_SELECT in accounts.js).
// Nothing is deleted, and enabling it brings all of them back.
router.post('/:hospitalId/status', async (req, res) => {
  const { id } = req.hospital;
  const active = req.body.active === '1';
  if (await hospitals.setActive(id, active)) await log(req, active ? 'hospital_enable' : 'hospital_disable', id);
  res.redirect(303, `/hospitals/${id}?notice=${active ? 'enabled' : 'disabled'}`);
});

module.exports = router;
