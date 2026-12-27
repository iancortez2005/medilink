// MediLink ID format: ML-<year registered>-<6-digit number>, e.g. ML-2026-000123
function formatMedilinkId(patientId, year = new Date().getFullYear()) {
  return `ML-${year}-${String(patientId).padStart(6, '0')}`;
}

// PhilHealth numbers are 12 digits; staff may type them with dashes (12-345678901-2).
function normalizePhilhealth(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length === 12 ? digits : null;
}

module.exports = { formatMedilinkId, normalizePhilhealth };
