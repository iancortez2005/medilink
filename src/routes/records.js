// Medical records of one patient: visits, and the diagnoses, treatments, prescriptions and documents in them.
// Doctors write records at their own hospital and change only their own entries. Records Staff attach
// documents. Visits from other hospitals are read-only (the sharing rule is in services/records.js).
const express = require('express');
const records = require('../services/records');
const documents = require('../services/documents');
const { logActivity, actor } = require('../services/activityLog');
const { requireRole } = require('../middleware/auth');
const { VISIT, ENTRIES, readFields, fieldErrors, visitErrors, localNow } = require('../utils/recordFields');
const { clean } = require('../utils/validate');

const router = express.Router({ mergeParams: true });
const doctorOnly = requireRole('doctor');
const staffOnly = requireRole('records_staff');

const NOTICES = {
  created: 'Visit saved. Now add the diagnosis, treatments and prescriptions.',
  saved: 'Changes saved.',
  added: 'Added to the visit.',
  voided: 'Voided. It stays in the history, crossed out.',
  attached: 'Document attached.',
};

const problem = (res, status, title, message) => res.status(status).render('error', { title, message });
const notAllowed = (res) => problem(res, 403, 'Can’t change this record',
  'It may have been voided already, or it was written by another doctor or hospital.');

router.param('visitId', async (req, res, next, id) => {
  req.visit = /^\d{1,9}$/.test(id) ? await records.findVisit(req.account, req.patient.id, id) : null;
  if (!req.visit) return problem(res, 404, 'Visit not found', 'There is no such visit, or it isn’t shared with your hospital.');
  next();
});

router.param('kind', (req, res, next, kind) => {
  if (!Object.hasOwn(ENTRIES, kind)) return problem(res, 404, 'Page not found', 'There is nothing at this address.');
  next();
});

const findEntry = (req, kind) => req.visit.entries[kind].find((entry) => String(entry.id) === req.params.entryId);

// What the signed-in person may do with this visit. The buttons on the page and the routes use the same answers.
function rights({ account, visit }) {
  const open = !visit.is_voided && visit.hospital_id === account.hospital_id;
  const doctor = open && account.role === 'doctor';
  return {
    editVisit: doctor && visit.doctor_id === account.id,
    addEntries: doctor,
    editEntry: (entry) => doctor && !entry.is_voided && entry.created_by === account.id,
    attach: open && account.role === 'records_staff',
  };
}

const log = (req, action, targetType, targetId, details = null) =>
  logActivity(req, { ...actor(req.account), action, targetType, targetId, patientId: req.patient.id, details });

const visitUrl = (req, visitId, notice) => `/patients/${req.patient.id}/visits/${visitId}${notice ? `?notice=${notice}` : ''}`;

function showVisit(req, res, { status = 200, notice = null, message = null, upload = {} } = {}) {
  res.status(status).render('visits/show', {
    patient: req.patient, visit: req.visit, can: rights(req), ENTRIES, notice, message, upload,
  });
}

// ---- Visits ----

const forDatabase = (form) => ({ ...form, visit_date: `${form.visit_date.replace('T', ' ')}:00` });

const showVisitForm = (req, res, { form, errors = {}, visit = null, status = 200 }) =>
  res.status(status).render('visits/form', { patient: req.patient, visit, form, errors, fields: VISIT.fields, latest: localNow() });

router.get('/', (req, res) => res.redirect(`/patients/${req.patient.id}`));
router.get('/new', doctorOnly, (req, res) => showVisitForm(req, res, { form: { visit_date: localNow() } }));

router.post('/', doctorOnly, async (req, res) => {
  const form = readFields(VISIT.fields, req.body);
  const errors = visitErrors(form, req.patient.birthdate);
  if (Object.keys(errors).length) return showVisitForm(req, res, { form, errors, status: 400 });
  const id = await records.createVisit(req.account, req.patient.id, forDatabase(form));
  await log(req, 'record_create', 'encounter', id);
  res.redirect(303, visitUrl(req, id, 'created'));
});

router.get('/:visitId', async (req, res) => {
  await log(req, 'record_view', 'encounter', req.visit.id, { hospital_id: req.visit.hospital_id });
  showVisit(req, res, { notice: NOTICES[req.query.notice] });
});

router.get('/:visitId/edit', doctorOnly, async (req, res) => {
  const { visit } = req;
  if (!rights(req).editVisit) return notAllowed(res);
  await log(req, 'record_view', 'encounter', visit.id, { hospital_id: visit.hospital_id, screen: 'edit' });
  showVisitForm(req, res, { visit, form: { ...visit, visit_date: visit.visit_date.replace(' ', 'T').slice(0, 16) } });
});

router.post('/:visitId', doctorOnly, async (req, res) => {
  const { visit } = req;
  if (!rights(req).editVisit) return notAllowed(res);
  const form = readFields(VISIT.fields, req.body);
  const errors = visitErrors(form, req.patient.birthdate);
  if (Object.keys(errors).length) return showVisitForm(req, res, { visit, form, errors, status: 400 });
  await saveEdit(req, res, 'encounter', visit.id, forDatabase(form));
});

// ---- Diagnoses, treatments and prescriptions ----

const showEntryForm = (req, res, { kind, form, errors = {}, entry = null, status = 200 }) =>
  res.status(status).render('visits/entry-form', { patient: req.patient, visit: req.visit, kind, ...ENTRIES[kind], entry, form, errors });

router.post('/:visitId/entries/:kind', doctorOnly, async (req, res) => {
  const { kind } = req.params;
  if (!rights(req).addEntries) return notAllowed(res);
  const form = readFields(ENTRIES[kind].fields, req.body);
  const errors = fieldErrors(ENTRIES[kind].fields, form);
  if (Object.keys(errors).length) return showEntryForm(req, res, { kind, form, errors, status: 400 });
  const id = await records.addEntry(req.account, req.visit.id, kind, form);
  if (!id) return notAllowed(res);
  await log(req, 'record_create', kind, id, { visit_id: req.visit.id });
  res.redirect(303, visitUrl(req, req.visit.id, 'added'));
});

router.get('/:visitId/entries/:kind/:entryId/edit', doctorOnly, async (req, res) => {
  const { kind } = req.params;
  const entry = findEntry(req, kind);
  if (!entry || !rights(req).editEntry(entry)) return notAllowed(res);
  await log(req, 'record_view', kind, entry.id, { visit_id: req.visit.id, screen: 'edit' });
  showEntryForm(req, res, { kind, entry, form: entry });
});

router.post('/:visitId/entries/:kind/:entryId', doctorOnly, async (req, res) => {
  const { kind } = req.params;
  const entry = findEntry(req, kind);
  if (!entry || !rights(req).editEntry(entry)) return notAllowed(res);
  const form = readFields(ENTRIES[kind].fields, req.body);
  const errors = fieldErrors(ENTRIES[kind].fields, form);
  if (Object.keys(errors).length) return showEntryForm(req, res, { kind, entry, form, errors, status: 400 });
  await saveEdit(req, res, kind, entry.id, form);
});

async function saveEdit(req, res, kind, id, form) {
  const result = await records.edit(req.account, req.visit.id, kind, id, form);
  if (!result) return notAllowed(res);
  // Only the names of the changed fields are logged. The old values are kept in record_revisions.
  if (result.changed.length) await log(req, 'record_update', kind, id, { visit_id: req.visit.id, changed: result.changed });
  res.redirect(303, visitUrl(req, req.visit.id, 'saved'));
}

// ---- Voiding: a wrong entry is crossed out with a reason, never deleted ----

async function voidRecord(req, res, kind, id) {
  const reason = clean(req.body.reason);
  if (reason.length < 3 || reason.length > 255) {
    return showVisit(req, res, { status: 400, message: 'Nothing was voided. Give a reason (3 to 255 characters) so others know what was wrong.' });
  }
  if (!(await records.voidEntry(req.account, req.visit.id, kind, id, reason))) return notAllowed(res);
  await log(req, 'record_void', kind, id, { visit_id: req.visit.id });
  res.redirect(303, visitUrl(req, req.visit.id, 'voided'));
}

router.post('/:visitId/void', doctorOnly, (req, res) =>
  (rights(req).editVisit ? voidRecord(req, res, 'encounter', req.visit.id) : notAllowed(res)));

router.post('/:visitId/entries/:kind/:entryId/void', doctorOnly, (req, res) => {
  const entry = findEntry(req, req.params.kind);
  if (!entry || !rights(req).editEntry(entry)) return notAllowed(res);
  return voidRecord(req, res, req.params.kind, entry.id);
});

// ---- Documents ----

const UPLOAD_ERRORS = {
  LIMIT_FILE_SIZE: 'This file is larger than 5 MB. Choose a smaller one.',
};

router.post('/:visitId/documents', staffOnly, async (req, res) => {
  if (!rights(req).attach) return notAllowed(res);
  const { file } = req;
  const description = clean(req.body.description);
  const type = file && documents.detectType(file.buffer);

  let error = null;
  if (req.uploadError) error = UPLOAD_ERRORS[req.uploadError] || 'The file couldn’t be uploaded. Try again.';
  else if (!file) error = 'Choose a file to attach.';
  else if (!type) error = 'Only PDF, JPG and PNG files can be attached.';
  else if (description.length < 3 || description.length > 255) error = 'Say what this document is (3 to 255 characters).';
  if (error) return showVisit(req, res, { status: 400, upload: { error, description } });

  const storedName = await documents.store(file, type);
  let id = null;
  try {
    id = await records.addEntry(req.account, req.visit.id, 'attachment', {
      original_name: (clean(file.originalname) || 'document').slice(-255), stored_name: storedName,
      mime_type: type.mime, size_bytes: file.size, description,
    });
  } finally {
    if (!id) await documents.discard(storedName); // never leave a file behind without its record
  }
  if (!id) return notAllowed(res);
  await log(req, 'attachment_upload', 'attachment', id, { visit_id: req.visit.id });
  res.redirect(303, visitUrl(req, req.visit.id, 'attached'));
});

router.get('/:visitId/documents/:entryId', async (req, res, next) => {
  const entry = findEntry(req, 'attachment');
  // A voided document may belong to someone else, so it can't be opened anymore
  if (!entry || entry.is_voided || req.visit.is_voided) {
    return problem(res, 404, 'Document not found', 'There is no such document, or it was voided.');
  }
  await log(req, 'attachment_view', 'attachment', entry.id, { visit_id: req.visit.id });
  const name = encodeURIComponent(entry.original_name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  res.sendFile(entry.stored_name, {
    root: documents.FOLDER,
    headers: { 'Content-Type': entry.mime_type, 'Content-Disposition': `inline; filename*=UTF-8''${name}` },
  }, (err) => {
    if (!err || res.headersSent) return;
    if (err.status !== 404) return next(err);
    res.removeHeader('Content-Disposition');
    problem(res, 404, 'File missing', 'The record of this document exists, but its file isn’t on the server.');
  });
});

router.post('/:visitId/documents/:entryId/void', staffOnly, (req, res) => {
  const entry = findEntry(req, 'attachment');
  if (!entry || entry.is_voided || !rights(req).attach) return notAllowed(res);
  return voidRecord(req, res, 'attachment', entry.id);
});

module.exports = router;
