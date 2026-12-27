const express = require('express');
const accounts = require('../services/accounts');
const { logActivity } = require('../services/activityLog');
const { requireLogin, homeFor } = require('../middleware/auth');

const router = express.Router();

const actor = (a) => ({ actorType: a.type, actorId: a.id, actorRole: a.role, hospitalId: a.hospital_id });

// A fresh session ID after sign-in stops "session fixation" attacks.
function startSession(req, account) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.auth = { type: account.type, id: account.id };
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

function showLogin(res, { type = 'staff', identifier = '', error = null, notice = null, status = 200 } = {}) {
  res.status(status).render('login', { type, identifier, error, notice });
}

router.get('/login', (req, res) => {
  if (req.account) return res.redirect(homeFor(req.account));
  let notice = null;
  if (req.query.signedout) notice = 'You have signed out.';
  if (req.query.expired) notice = 'That page was open for too long. Please sign in again.';
  showLogin(res, { type: req.query.as === 'patient' ? 'patient' : 'staff', notice });
});

router.post('/login', async (req, res) => {
  const type = req.body.type === 'patient' ? 'patient' : 'staff';
  const identifier = String(req.body.identifier || '').trim().slice(0, 150);
  const password = String(req.body.password || '').slice(0, 200);

  if (!identifier || !password) {
    return showLogin(res, { type, identifier, status: 400, error: 'Enter both your sign-in ID and your password.' });
  }

  const result = await accounts.authenticate(type === 'patient' ? 'patient' : 'user', identifier, password);
  const { account } = result;

  if (!result.ok) {
    await logActivity(req, {
      ...(account ? actor(account) : {}),
      action: 'login_failed',
      patientId: account?.type === 'patient' ? account.id : null,
      details: { reason: result.reason, portal: type },
    });
    // One message for every failure, so nobody can find out which accounts exist
    return showLogin(res, {
      type, identifier, status: 401,
      error: type === 'patient' ? 'That MediLink ID and password don’t match.' : 'That email and password don’t match.',
    });
  }

  await startSession(req, account);
  await logActivity(req, {
    ...actor(account), action: 'login_success',
    patientId: account.type === 'patient' ? account.id : null,
  });
  res.redirect(303, account.must_change_password ? '/change-password' : homeFor(account));
});

router.get('/change-password', requireLogin, (req, res) => {
  res.render('change-password', { error: null });
});

router.post('/change-password', requireLogin, async (req, res) => {
  const current = String(req.body.current || '');
  const password = String(req.body.password || '');
  const fail = (error) => res.status(400).render('change-password', { error });

  // Re-checking the current password also counts toward the lockout limit
  const account = req.account;
  if (!(await accounts.verifyCurrent(account, current))) return fail('Your current password isn’t right.');

  const problem = accounts.passwordProblem(password);
  if (problem) return fail(problem);
  if (password !== String(req.body.confirm || '')) return fail('The two new passwords don’t match.');
  if (password === current) return fail('Choose a password different from the current one.');

  await accounts.setPassword(account, password);
  await startSession(req, account);
  await logActivity(req, {
    ...actor(account), action: 'password_change',
    patientId: account.type === 'patient' ? account.id : null,
  });
  res.redirect(303, homeFor(account));
});

router.post('/logout', async (req, res) => {
  if (req.account) await logActivity(req, { ...actor(req.account), action: 'logout' });
  req.session.destroy(() => {
    res.clearCookie('medilink.sid');
    res.redirect(303, '/login?signedout=1');
  });
});

module.exports = router;
