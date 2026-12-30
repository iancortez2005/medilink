// Account management screens, used in two places (see app.js):
//   /staff                    Hospital Admin manages doctors and records staff at their own hospital
//   /hospitals/:id/admins     System Admin manages that hospital's administrators
// Each one sets req.scope, which decides whose accounts can be seen or changed.
const express = require('express');
const hospitals = require('../services/hospitals');
const users = require('../services/users');
const { logActivity, actor } = require('../services/activityLog');
const { clean, personErrors } = require('../utils/validate');

const router = express.Router();

const NOTICES = { saved: 'Changes saved.', disabled: 'Account disabled.', enabled: 'Account enabled.' };

// The hospital comes from the signed-in admin's own account, never from the form or the address bar
function staffScope(req, res, next) {
  req.scope = {
    hospitalId: req.account.hospital_id, hospitalName: req.account.hospital_name,
    roles: ['doctor', 'records_staff'], base: '/staff', back: '/staff', backLabel: 'Staff accounts',
  };
  next();
}

async function hospitalAdminScope(req, res, next) {
  const id = req.params.hospitalId;
  const hospital = /^\d{1,9}$/.test(id) ? await hospitals.find(id) : null;
  if (!hospital) return res.status(404).render('error', { title: 'Hospital not found', message: 'It may have been typed incorrectly.' });
  req.scope = {
    hospitalId: hospital.id, hospitalName: hospital.name,
    roles: ['hospital_admin'], base: `/hospitals/${hospital.id}/admins`, back: `/hospitals/${hospital.id}`, backLabel: hospital.name,
  };
  next();
}

router.param('userId', async (req, res, next, id) => {
  req.person = /^\d{1,9}$/.test(id) ? await users.find(req.scope, id) : null;
  if (!req.person) return res.status(404).render('error', { title: 'Account not found', message: 'There is no such account at this hospital.' });
  next();
});

const log = (req, action, userId, details = {}) =>
  logActivity(req, {
    ...actor(req.account), action, targetType: 'user', targetId: userId,
    details: { target_hospital_id: req.scope.hospitalId, ...details },
  });

function duplicateErrors(err) {
  if (err.code !== 'ER_DUP_ENTRY') return null;
  if (err.sqlMessage.includes('users.medical_id')) return { medicalId: 'Another doctor’s account already uses this Medical ID.' };
  return { email: 'This email already has a MediLink account.' };
}

// Only doctors have a Medical ID (their PRC license number). Anything sent for another role is dropped.
// Zeros at the start are filled in, so "98214" and "0098214" can't become two different doctors.
function medicalIdFor(role, value) {
  if (role !== 'doctor') return null;
  const digits = clean(value).replace(/[\s-]/g, '');
  return digits && digits.padStart(7, '0');
}

router.get('/', async (req, res) => {
  if (req.scope.back !== req.scope.base) return res.redirect(req.scope.back); // admins are listed on the hospital's page
  const filters = {
    search: clean(req.query.search).slice(0, 100),
    role: req.scope.roles.includes(req.query.role) ? req.query.role : '',
    status: ['active', 'disabled'].includes(req.query.status) ? req.query.status : '',
  };
  res.render('accounts/list', { area: req.scope, filters, people: await users.list(req.scope, filters) });
});

router.get('/new', (req, res) => res.render('accounts/new', { area: req.scope, form: {}, errors: {} }));

router.post('/', async (req, res) => {
  const { scope } = req;
  const form = {
    fullName: clean(req.body.fullName),
    email: clean(req.body.email).toLowerCase(),
    role: scope.roles.length === 1 ? scope.roles[0] : req.body.role,
  };
  form.medicalId = medicalIdFor(form.role, req.body.medicalId);
  let errors = personErrors(form);
  // Also stops a forged form from creating a more powerful role than this admin is allowed to give
  if (!scope.roles.includes(form.role)) errors.role = 'Choose what this person does.';
  const retry = () => res.status(400).render('accounts/new', { area: scope, form, errors });
  if (Object.keys(errors).length) return retry();

  let created;
  try {
    created = await users.create({ ...form, hospitalId: scope.hospitalId, createdBy: req.account.id });
  } catch (err) {
    errors = duplicateErrors(err);
    if (!errors) throw err;
    return retry();
  }
  await log(req, 'user_create', created.id, { role: form.role });
  // Shown directly in this response instead of after a redirect, so the password is never stored anywhere
  res.render('accounts/password', {
    heading: 'Account created', person: form.fullName, loginId: form.email, tempPassword: created.tempPassword,
    next: scope.back, nextLabel: `Back to ${scope.backLabel}`,
  });
});

function showPerson(req, res, { form, errors = {}, status = 200 } = {}) {
  const { person, scope } = req;
  res.status(status).render('accounts/show', {
    area: scope, person, errors,
    form: form || { fullName: person.full_name, email: person.email, medicalId: person.medical_id },
    notice: NOTICES[req.query.notice] || null,
  });
}

router.get('/:userId', (req, res) => showPerson(req, res));

router.post('/:userId', async (req, res) => {
  const { person, scope } = req;
  const form = {
    fullName: clean(req.body.fullName),
    email: clean(req.body.email).toLowerCase(),
    medicalId: medicalIdFor(person.role, req.body.medicalId),
  };
  const errors = personErrors({ ...form, role: person.role });
  if (Object.keys(errors).length) return showPerson(req, res, { form, errors, status: 400 });

  const before = { fullName: person.full_name, email: person.email, medicalId: person.medical_id };
  if (Object.keys(form).some((key) => form[key] !== before[key])) {
    try {
      await users.update(scope, person.id, form);
    } catch (err) {
      const duplicate = duplicateErrors(err);
      if (!duplicate) throw err;
      return showPerson(req, res, { form, errors: duplicate, status: 400 });
    }
    await log(req, 'user_update', person.id, { before, after: form });
  }
  res.redirect(303, `${scope.base}/${person.id}?notice=saved`);
});

router.post('/:userId/reset-password', async (req, res) => {
  const { person, scope } = req;
  const tempPassword = await users.resetPassword(scope, person.id);
  await log(req, 'password_reset', person.id);
  res.render('accounts/password', {
    heading: 'Password reset', person: person.full_name, loginId: person.email, tempPassword,
    next: `${scope.base}/${person.id}`, nextLabel: 'Back to the account',
  });
});

router.post('/:userId/status', async (req, res) => {
  const { person, scope } = req;
  const active = req.body.active === '1';
  if (await users.setActive(scope, person.id, active)) await log(req, active ? 'user_enable' : 'user_disable', person.id);
  res.redirect(303, `${scope.base}/${person.id}?notice=${active ? 'enabled' : 'disabled'}`);
});

module.exports = { router, staffScope, hospitalAdminScope };
