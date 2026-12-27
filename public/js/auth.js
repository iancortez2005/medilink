// Small conveniences only. Signing in works without this file, and every real check happens on the server.

const identifier = document.getElementById('identifier');

// Switching between staff and patient relabels the ID field
document.querySelectorAll('input[name="type"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    const patient = radio.value === 'patient';
    document.querySelector('label[for="identifier"]').textContent = patient ? 'MediLink ID' : 'Work email';
    identifier.placeholder = patient ? 'ML-2026-000001' : 'name@hospital.ph';
    identifier.value = '';
    document.querySelectorAll('[data-for]').forEach((el) => { el.hidden = el.dataset.for !== radio.value; });
  });
});

// Patients can type just the digits; the dashes and "ML" are filled in when they leave the field
identifier?.addEventListener('blur', () => {
  if (!document.getElementById('type-patient').checked) return;
  const compact = identifier.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = compact.match(/^(?:ML)?(\d{4})(\d{6})$/);
  if (match) identifier.value = `ML-${match[1]}-${match[2]}`;
});

document.querySelectorAll('[data-reveal]').forEach((button) => {
  const input = document.getElementById(button.dataset.reveal);
  button.hidden = false;
  button.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.textContent = show ? 'Hide' : 'Show';
    button.setAttribute('aria-pressed', String(show));
  });
});

const capsHint = document.getElementById('caps-hint');
if (capsHint) {
  const check = (event) => { if (event.getModifierState) capsHint.hidden = !event.getModifierState('CapsLock'); };
  document.getElementById('password').addEventListener('keydown', check);
  document.getElementById('password').addEventListener('keyup', check);
}

// Stops double submits while the server checks the password
document.querySelectorAll('form').forEach((form) => {
  const button = form.querySelector('[data-busy]');
  if (!button) return;
  const label = button.textContent;
  form.addEventListener('submit', () => {
    button.disabled = true;
    button.textContent = button.dataset.busy;
  });
  window.addEventListener('pageshow', () => { button.disabled = false; button.textContent = label; });
});
