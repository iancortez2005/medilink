// Field-level encryption for sensitive identifiers (currently the PhilHealth number).
// AES-256-GCM both hides the value and detects tampering. The key comes from .env and never enters the database.
const crypto = require('crypto');

function getKey() {
  const hex = process.env.DATA_ENCRYPTION_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('DATA_ENCRYPTION_KEY must be 64 hex characters. See .env.example.');
  }
  return Buffer.from(hex, 'hex');
}

// Returns "iv:authTag:ciphertext" (all base64) so everything needed to decrypt is in one column.
function encrypt(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((b) => b.toString('base64')).join(':');
}

function decrypt(stored) {
  const [iv, tag, data] = stored.split(':').map((part) => Buffer.from(part, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

// Encryption is randomized, so the same number never encrypts the same way twice.
// To still allow "search by PhilHealth number", we also store a keyed hash (HMAC) of it.
function lookupHash(value) {
  return crypto.createHmac('sha256', getKey()).update(`lookup:${value}`).digest('hex');
}

module.exports = { encrypt, decrypt, lookupHash };
