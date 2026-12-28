// Form checks shared by the hospital and account screens. The browser checks too, but only these can be trusted.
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

function personErrors({ fullName, email }) {
  const errors = {};
  if (fullName.length < 2 || fullName.length > 150) errors.fullName = 'Enter the person’s full name (2 to 150 characters).';
  if (!EMAIL.test(email) || email.length > 150) errors.email = 'Enter a valid email address, like name@hospital.ph.';
  return errors;
}

module.exports = { clean, hospitalErrors, codeError, personErrors };
