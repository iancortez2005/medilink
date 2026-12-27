// Blocks forged form submissions: every POST must carry the secret token stored in this visitor's session.
const crypto = require('crypto');

function csrf(req, res, next) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  res.locals.csrfToken = req.session.csrfToken;

  if (req.method !== 'POST') return next();

  const sent = Buffer.from(String(req.body?._csrf || ''));
  const expected = Buffer.from(req.session.csrfToken);
  if (sent.length === expected.length && crypto.timingSafeEqual(sent, expected)) return next();

  // Usually just a form left open past the 30-minute timeout
  return res.redirect(303, '/login?expired=1');
}

module.exports = csrf;
