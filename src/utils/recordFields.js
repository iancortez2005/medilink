// The boxes a doctor fills in for each kind of record. The forms, the checks and the saved columns all
// come from this list. Names are the database column names.
const { clean } = require('./validate');

const VISIT = {
  noun: 'visit',
  fields: [
    { name: 'visit_date', label: 'Date and time of the visit', type: 'datetime-local', max: 16, missing: 'Enter when the visit took place.' },
    { name: 'chief_complaint', label: 'Reason for the visit', max: 255, missing: 'Enter why the patient came in.', hint: 'The patient’s main complaint, like “Cough and fever for 4 days”.' },
    { name: 'notes', label: 'Notes', max: 5000, lines: 5, optional: true, hint: 'Findings, vital signs and advice.' },
  ],
};

const ENTRIES = {
  diagnosis: {
    noun: 'diagnosis',
    fields: [
      { name: 'description', label: 'Diagnosis', max: 255, missing: 'Enter the diagnosis.' },
      { name: 'icd10_code', label: 'ICD-10 code', max: 10, optional: true, hint: 'The international code for the illness, like J18.9.' },
    ],
  },
  treatment: {
    noun: 'treatment',
    fields: [{ name: 'description', label: 'Treatment', max: 2000, lines: 3, missing: 'Enter the treatment or procedure.' }],
  },
  prescription: {
    noun: 'prescription',
    fields: [
      { name: 'drug_name', label: 'Medicine', max: 150, missing: 'Enter the medicine.' },
      { name: 'dosage', label: 'Dosage', max: 50, missing: 'Enter the dosage.', placeholder: '500 mg', group: true },
      { name: 'frequency', label: 'How often', max: 50, missing: 'Enter how often to take it.', placeholder: 'Every 8 hours', group: true },
      { name: 'duration', label: 'For how long', max: 50, missing: 'Enter for how long.', placeholder: '7 days', group: true },
      { name: 'instructions', label: 'Instructions', max: 255, optional: true },
    ],
  },
};

const cleanLines = (value) => String(value ?? '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim();

function readFields(fields, body) {
  const form = {};
  for (const { name, lines } of fields) form[name] = lines ? cleanLines(body[name]) : clean(body[name]);
  if (form.icd10_code) form.icd10_code = form.icd10_code.toUpperCase();
  return form;
}

function fieldErrors(fields, form) {
  const errors = {};
  for (const { name, max, optional, missing } of fields) {
    if (!form[name] && !optional) errors[name] = missing;
    else if (form[name].length > max) errors[name] = `Use ${max} characters or fewer.`;
  }
  if (form.icd10_code && !/^[A-Z]\d[0-9A-Z](\.[0-9A-Z]{1,4})?$/.test(form.icd10_code)) {
    errors.icd10_code = 'Use a code like J18.9, or leave this blank.';
  }
  return errors;
}

// "2026-02-03T14:00" in this computer's own time, the format date boxes use
function localNow() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function visitErrors(form, birthdate) {
  const errors = fieldErrors(VISIT.fields, form);
  if (errors.visit_date) return errors;
  const value = form.visit_date;
  const date = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? new Date(`${value}Z`) : null;
  const real = date && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 16) === value;
  if (!real) errors.visit_date = 'Enter a real date and time.';
  else if (value > localNow()) errors.visit_date = 'The visit can’t be in the future.';
  else if (value.slice(0, 10) < birthdate) errors.visit_date = 'The visit can’t be before the patient was born.';
  return errors;
}

module.exports = { VISIT, ENTRIES, readFields, fieldErrors, visitErrors, localNow };
