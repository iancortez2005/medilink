const accounts = require('../services/accounts');

const homeFor = (account) => (account.type === 'patient' ? '/records' : '/home');

// Loads the signed-in account on every request, so disabling an account takes effect immediately.
async function loadAccount(req, res, next) {
  res.locals.account = null;
  const auth = req.session.auth;
  if (!auth) return next();

  const account = await accounts.findById(auth.type, auth.id);
  if (!account || !account.is_active) {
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

module.exports = { loadAccount, requireLogin, requireType, homeFor };
