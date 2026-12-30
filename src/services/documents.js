// Uploaded patient documents. The files stay outside the public folder under random names, so the only
// way to open one is through the route that checks who is asking.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const multer = require('multer');

const FOLDER = path.join(__dirname, '..', '..', 'storage', 'attachments');
const MAX_BYTES = 5 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { fileSize: MAX_BYTES, files: 1, fields: 10, fieldSize: 10 * 1024 },
}).single('document');

// Runs before the form protection check, because the secret token arrives inside the upload form.
// Only signed-in hospital personnel get this far, so strangers can't make the server read large files.
function parseUpload(req, res, next) {
  if (req.method !== 'POST' || !req.is('multipart/form-data') || req.session.auth?.type !== 'user') return next();
  upload(req, res, (err) => {
    if (err && !(err instanceof multer.MulterError)) return next(err);
    req.uploadError = err ? err.code : null;
    next();
  });
}

// The type is read from the file's first bytes. A renamed file can fake its extension, but not these.
const TYPES = [
  { mime: 'application/pdf', ext: '.pdf', start: Buffer.from('%PDF-') },
  { mime: 'image/png', ext: '.png', start: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { mime: 'image/jpeg', ext: '.jpg', start: Buffer.from([0xff, 0xd8, 0xff]) },
];
const detectType = (buffer) => TYPES.find(({ start }) => buffer.subarray(0, start.length).equals(start)) || null;

async function store(file, type) {
  const storedName = crypto.randomBytes(16).toString('hex') + type.ext;
  await fs.mkdir(FOLDER, { recursive: true });
  await fs.writeFile(path.join(FOLDER, storedName), file.buffer, { flag: 'wx' });
  return storedName;
}

const discard = (storedName) => fs.rm(path.join(FOLDER, storedName), { force: true });

module.exports = { FOLDER, parseUpload, detectType, store, discard };
