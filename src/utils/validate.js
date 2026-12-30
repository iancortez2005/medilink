// Form checks shared by the hospital and account screens. The browser checks too, but only these can be trusted.
const { normalizePhilhealth } = require('./patientIds');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const clean = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');

function hospitalErrors({ name, address }) {
  const errors = {};
  if (name.length < 3 || name.length > 150) errors.name = 'Enter the hospital’s full name (3 to 150 characters).';
  if (address.length < 5 || address.length > 255) errors.address = 'Enter the hospital’s address (5 to 255 characters).';
  return errors;
}

function codeError(code) {
  return /^[A-Z0-9]{2,10}$/.test(code) ? null : 'Use 2 to 10 letters or numbers, with no spaces.';
}

function personErrors({ fullName, email, role, medicalId }) {
  const errors = {};
  if (fullName.length < 2 || fullName.length > 150) errors.fullName = 'Enter the person’s full name (2 to 150 characters).';
  if (!EMAIL.test(email) || email.length > 150) errors.email = 'Enter a valid email address, like name@hospital.ph.';
  if (role === 'doctor' && !/^(?!0+$)\d{7}$/.test(medicalId)) errors.medicalId = 'Enter the doctor’s PRC license number (up to 7 digits).';
  return errors;
}

// Accepts only real calendar dates (YYYY-MM-DD), from 1900 up to today
function birthdateError(value) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  const real = date && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  if (!real || value < '1900-01-01') return 'Enter the patient’s date of birth.';
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  return value > today ? 'The date of birth can’t be in the future.' : null;
}

function patientErrors(form) {
  const errors = {};
  if (!form.firstName || form.firstName.length > 80) errors.firstName = 'Enter the patient’s first name.';
  if (form.middleName.length > 80) errors.middleName = 'Use 80 characters or fewer.';
  if (!form.lastName || form.lastName.length > 80) errors.lastName = 'Enter the patient’s last name.';
  const badDate = birthdateError(form.birthdate);
  if (badDate) errors.birthdate = badDate;
  if (!['male', 'female'].includes(form.sex)) errors.sex = 'Choose the patient’s sex.';
  if (form.contactNumber && !/^\+?[\d\s()-]{7,20}$/.test(form.contactNumber)) errors.contactNumber = 'Enter a phone number, like 0917 123 4567.';
  if (form.contactNumber.length > 20) errors.contactNumber = 'Use 20 characters or fewer.';
  if (form.email && (!EMAIL.test(form.email) || form.email.length > 150)) errors.email = 'Enter a valid email address, or leave this blank.';
  if (form.address.length > 255) errors.address = 'Use 255 characters or fewer.';
  if (form.philhealth && !normalizePhilhealth(form.philhealth)) errors.philhealth = 'A PhilHealth number has 12 digits. Leave this blank if they don’t have one.';
  return errors;
}

module.exports = { clean, hospitalErrors, codeError, personErrors, birthdateError, patientErrors };
