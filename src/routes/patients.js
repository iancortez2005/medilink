// Patient registration, profiles and sharing permission, always for the signed-in person's own hospital.
// Doctors find their patients here and open their medical records (see records.js).
// Records Staff do everything here. Hospital Admins can register and edit profiles, but only
// Records Staff record permission and hand out patient sign-ins.
const express = require('express');
const patients = require('../services/patients');
const records = require('../services/records');
const recordRoutes = require('./records');
const { logActivity, actor } = require('../services/activityLog');
const { requireRole } = require('../middleware/auth');
const { formatPhilhealth, normalizeMedilinkId, normalizePhilhealth } = require('../utils/patientIds');
const { clean, birthdateError, patientErrors } = require('../utils/validate');

const router = express.Router();
const staffOnly = requireRole('records_staff');
const registrars = requireRole('records_staff', 'hospital_admin');
const isStaff = (req) => req.account.role === 'records_staff';

const NOTICES = {
  registered: 'Patient registered.',
  linked: 'Patient registered at your hospital.',
  already: 'This patient was already registered at your hospital.',
  saved: 'Changes saved.',
  granted: 'Sharing permission recorded.',
  revoked: 'Sharing permission withdrawn.',
};

router.param('patientId', async (req, res, next, id) => {
  req.patient = /^\d{1,9}$/.test(id) ? await patients.find(req.account.hospital_id, id) : null;
  if (!req.patient) {
    return res.status(404).render('error', { title: 'Patient not found', message: 'There is no such patient registered at your hospital.' });
  }
  next();
});

const log = (req, action, patientId, details = null) =>
  logActivity(req, { ...actor(req.account), action, targetType: 'patient', targetId: patientId, patientId, details });

const readProfile = (body) => ({
  firstName: clean(body.firstName),
  middleName: clean(body.middleName),
  lastName: clean(body.lastName),
  sex: clean(body.sex),
  birthdate: clean(body.birthdate),
  contactNumber: clean(body.contactNumber),
  email: clean(body.email).toLowerCase(),
  address: clean(body.address),
  philhealth: clean(body.philhealth),
});

const CONSENT_MISSING = 'Ask the patient, then choose one.';
const samePhilhealth = { philhealth: 'Another MediLink profile already has this number. Check the number and the date of birth, then search again.' };

router.get('/', async (req, res) => {
  const filters = {
    search: clean(req.query.search).slice(0, 100),
    consent: ['active', 'inactive'].includes(req.query.consent) ? req.query.consent : '',
  };
  const found = await patients.list(req.account.hospital_id, filters);
  res.render('patients/list', { ...found, filters, limit: patients.PAGE_SIZE });
});

// ---- Registering: search every hospital first, then link the profile that exists or create a new one ----

router.get('/new', registrars, (req, res) => res.render('patients/check', { form: {}, errors: {} }));
router.get(['/check', '/link'], registrars, (req, res) => res.redirect('/patients/new'));

async function showMatches(req, res, { matches, form, consentError = null, status = 200 }) {
  // Seeing that another hospital's patient exists is itself an access to patient data, so it is logged
  for (const match of matches) if (!match.registered_here) await log(req, 'patient_lookup', match.id);
  res.status(status).render('patients/matches', { matches, form, consentError });
}

const showNewForm = (req, res, { form, errors = {}, consent = '', different = false, status = 200 }) =>
  res.status(status).render('patients/new', { form, errors, consent, different });

// Searches are sent as POST so names and ID numbers never end up in the address bar or browser history
router.post('/check', registrars, async (req, res) => {
  const form = { ...readProfile(req.body), idNumber: clean(req.body.idNumber) };
  if (req.body.different === '1') return showNewForm(req, res, { form, different: true });

  const errors = {};
  const badDate = birthdateError(form.birthdate);
  if (badDate) errors.birthdate = badDate;
  if (form.idNumber && !normalizeMedilinkId(form.idNumber) && !normalizePhilhealth(form.idNumber)) {
    errors.idNumber = 'Enter a MediLink ID like ML-2026-000001, or a 12-digit PhilHealth number.';
  }
  if (!form.idNumber || form.firstName || form.lastName) {
    if (!form.firstName) errors.firstName = 'Enter the first name, or search by ID number.';
    if (!form.lastName) errors.lastName = 'Enter the last name, or search by ID number.';
  }
  if (Object.keys(errors).length) return res.status(400).render('patients/check', { form, errors });

  const matches = await patients.findMatches(req.account.hospital_id, form);
  if (matches.length) return showMatches(req, res, { matches, form });
  // A MediLink ID that finds nobody is a typing mistake, never a new patient
  if (!form.firstName || normalizeMedilinkId(form.idNumber)) {
    errors.idNumber = 'No profile has this number and date of birth. Check both, or search by name.';
    return res.status(404).render('patients/check', { form, errors });
  }
  if (normalizePhilhealth(form.idNumber)) form.philhealth = form.idNumber;
  showNewForm(req, res, { form });
});

router.post('/', registrars, async (req, res) => {
  const form = readProfile(req.body);
  const { consent } = req.body;
  const different = req.body.different === '1';
  const errors = patientErrors(form);
  if (isStaff(req) && !['yes', 'no'].includes(consent)) errors.consent = CONSENT_MISSING;
  const retry = () => showNewForm(req, res, { form, errors, consent, different, status: 400 });
  if (Object.keys(errors).length) return retry();

  // Checked again here because the name or date may have been changed since the search
  if (!different) {
    const matches = await patients.findMatches(req.account.hospital_id, form);
    if (matches.length) return showMatches(req, res, { matches, form, status: 409 });
  }

  let created;
  try {
    created = await patients.register(form, {
      hospitalId: req.account.hospital_id, userId: req.account.id,
      consent: isStaff(req) && consent === 'yes', withAccount: isStaff(req),
    });
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    Object.assign(errors, samePhilhealth);
    return retry();
  }

  await log(req, 'patient_register', created.id);
  if (!isStaff(req)) return res.redirect(303, `/patients/${created.id}?notice=registered`);
  await log(req, 'patient_account_create', created.id);
  if (consent === 'yes') await log(req, 'consent_grant', created.id);
  showPassword(res, 'Patient registered', {
    id: created.id, name: `${form.firstName} ${form.lastName}`, medilinkId: created.medilinkId, tempPassword: created.tempPassword,
  });
});

router.post('/link', registrars, async (req, res) => {
  const form = { ...readProfile(req.body), idNumber: clean(req.body.medilinkId) };
  const { consent } = req.body;
  // Both values are checked again, so a made-up form can't pull in a patient whose details aren't known
  const matches = birthdateError(form.birthdate) ? []
    : await patients.findMatches(req.account.hospital_id, { idNumber: form.idNumber, birthdate: form.birthdate });
  if (!matches.length) return res.redirect(303, '/patients/new');
  const [match] = matches;
  if (match.registered_here) return res.redirect(303, `/patients/${match.id}?notice=already`);
  if (isStaff(req) && !['yes', 'no'].includes(consent)) {
    return showMatches(req, res, { matches, form, consentError: CONSENT_MISSING, status: 400 });
  }

  const agreed = isStaff(req) && consent === 'yes';
  const linked = await patients.link(match.id, { hospitalId: req.account.hospital_id, userId: req.account.id, consent: agreed });
  if (linked) {
    await log(req, 'patient_link', match.id);
    if (agreed) await log(req, 'consent_grant', match.id);
  }
  res.redirect(303, `/patients/${match.id}?notice=${linked ? 'linked' : 'already'}`);
});

// ---- One patient ----

// Visits hold medical information, so Hospital Admins are kept out
router.use('/:patientId/visits', requireRole('doctor', 'records_staff'), recordRoutes);

router.get('/:patientId', async (req, res) => {
  const { patient, account } = req;
  await log(req, 'patient_view', patient.id);
  const visits = account.role === 'hospital_admin' ? null : await records.listVisits(account, patient.id);
  if (account.role === 'doctor') return res.render('patients/chart', { patient, visits });
  res.render('patients/show', {
    patient, visits, history: await patients.consentHistory(req.account.hospital_id, patient.id),
    canManage: isStaff(req), notice: NOTICES[req.query.notice] || null,
  });
});

const profileForm = (p) => ({
  firstName: p.first_name, middleName: p.middle_name || '', lastName: p.last_name, sex: p.sex, birthdate: p.birthdate,
  contactNumber: p.contact_number || '', email: p.email || '', address: p.address || '',
  philhealth: p.philhealth ? formatPhilhealth(p.philhealth) : '',
});

router.get('/:patientId/edit', registrars, async (req, res) => {
  await log(req, 'patient_view', req.patient.id, { screen: 'edit' });
  res.render('patients/edit', { patient: req.patient, form: profileForm(req.patient), errors: {} });
});

router.post('/:patientId', registrars, async (req, res) => {
  const { patient } = req;
  const form = readProfile(req.body);
  const errors = patientErrors(form);
  const retry = () => res.status(400).render('patients/edit', { patient, form, errors });
  if (Object.keys(errors).length) return retry();

  const before = profileForm(patient);
  if (form.philhealth) form.philhealth = formatPhilhealth(normalizePhilhealth(form.philhealth));
  const changed = Object.keys(form).filter((key) => form[key] !== before[key]);
  if (changed.length) {
    try {
      await patients.update(patient.id, form);
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY') throw err;
      errors.philhealth = 'Another MediLink profile already has this number.';
      return retry();
    }
    // Only the names of the changed fields are logged, so personal details don't pile up in the log
    await log(req, 'patient_update', patient.id, { changed });
  }
  res.redirect(303, `/patients/${patient.id}?notice=saved`);
});

router.post('/:patientId/consent', staffOnly, async (req, res) => {
  const { patient, account } = req;
  const back = (notice) => res.redirect(303, `/patients/${patient.id}${notice ? `?notice=${notice}` : ''}`);
  if (req.body.confirmed !== '1') return back();

  if (req.body.action === 'grant') {
    if (await patients.grantConsent(account.hospital_id, patient.id, account.id)) await log(req, 'consent_grant', patient.id);
    return back('granted');
  }
  if (req.body.action === 'revoke') {
    if (await patients.revokeConsent(account.hospital_id, patient.id, account.id)) await log(req, 'consent_revoke', patient.id);
    return back('revoked');
  }
  back();
});

// Shown directly in this response instead of after a redirect, so the password is never stored anywhere
function showPassword(res, heading, { id, name, medilinkId, tempPassword }) {
  res.render('accounts/password', {
    heading, person: name, loginLabel: 'MediLink ID', loginId: medilinkId, tempPassword,
    next: `/patients/${id}`, nextLabel: 'Go to the patient’s page',
  });
}

router.post('/:patientId/password', staffOnly, async (req, res) => {
  const { patient } = req;
  const tempPassword = await patients.issuePassword(patient.id, req.account.id);
  await log(req, patient.has_account ? 'password_reset' : 'patient_account_create', patient.id);
  showPassword(res, patient.has_account ? 'Password reset' : 'Patient sign-in created', {
    id: patient.id, name: `${patient.first_name} ${patient.last_name}`, medilinkId: patient.medilink_id, tempPassword,
  });
});

module.exports = router;
