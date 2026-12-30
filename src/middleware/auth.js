const accounts = require('../services/accounts');

// Everyone lands on the screen they work in until the dashboard is built
const HOMES = { patient: '/records', system_admin: '/hospitals', hospital_admin: '/staff', records_staff: '/patients', doctor: '/patients' };
const homeFor = (account) => HOMES[account.role] || '/home';

// Loads the signed-in account on every request, so disabling an account takes effect immediately.
async function loadAccount(req, res, next) {
  res.locals.account = null;
  const auth = req.session.auth;
  if (!auth) return next();

  const account = await accounts.findById(auth.type, auth.id);
  if (!account || !account.is_active || accounts.passwordStamp(account) !== auth.stamp) {
    return req.session.destroy(() => res.redirect('/login'));
  }
  delete account.password_hash;
  req.account = account;
  res.locals.account = account;
  next();
}

// Gate for protected pages. Temporary passwords must be replaced before anything else opens.
function requireLogin(req, res, next) {
  if (!req.account) return res.redirect('/login');
  if (req.account.must_change_password && req.path !== '/change-password') {
    return res.redirect('/change-password');
  }
  next();
}

function requireType(type) {
  return (req, res, next) => (req.account.type === type ? next() : res.redirect(homeFor(req.account)));
}

// Role gate. Typing the address of a page meant for another role gives "no access", not the page.
function requireRole(...roles) {
  return (req, res, next) => {
    if (roles.includes(req.account.role)) return next();
    res.status(403).render('error', { title: 'No access', message: 'Your account doesn’t have access to this page.' });
  };
}

module.exports = { loadAccount, requireLogin, requireType, requireRole, homeFor };
