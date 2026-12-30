// MediLink ID format: ML-<year registered>-<6-digit number>, e.g. ML-2026-000123
function formatMedilinkId(patientId, year = new Date().getFullYear()) {
  return `ML-${year}-${String(patientId).padStart(6, '0')}`;
}

// Accepts "ML-2026-000001", "ml2026000001" or "2026 000001" and returns the official format.
function normalizeMedilinkId(value) {
  const compact = String(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = compact.match(/^(?:ML)?(\d{4})(\d{6})$/);
  return match ? `ML-${match[1]}-${match[2]}` : null;
}

// PhilHealth numbers are 12 digits; staff may type them with dashes (12-345678901-2).
function normalizePhilhealth(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length === 12 ? digits : null;
}

const formatPhilhealth = (digits) => digits.replace(/^(\d{2})(\d{9})(\d)$/, '$1-$2-$3');

module.exports = { formatMedilinkId, normalizeMedilinkId, normalizePhilhealth, formatPhilhealth };
