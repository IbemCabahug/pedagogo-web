/**
 * Pedagogo Desk V2: Authenticated AES-256-GCM Encrypted Study Backup (.pedagogo.enc)
 * Uses native Web Crypto API (PBKDF2-SHA256 100k iterations + random salt/IV + AES-GCM).
 * Works identically in browser and Node 24 tests with zero external crypto dependencies.
 */

const MAGIC_FORMAT = 'pedagogo-enc-v2';
const PBKDF2_ITERATIONS = 100_000;

function getSubtle() {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('Web Crypto API is unavailable in this environment.');
  }
  return c;
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveAesKey(passphrase, saltBytes) {
  const c = getSubtle();
  const encoder = new TextEncoder();
  const keyMaterial = await c.subtle.importKey(
    'raw',
    encoder.encode(String(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return c.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypt a full Pedagogo V2 snapshot object into a portable JSON envelope string (.pedagogo.enc).
 */
export async function encryptBackupPayload(snapshot, passphrase) {
  const pass = String(passphrase || '');
  if (pass.length < 8) {
    throw new Error('Please use a backup passphrase of at least 8 characters.');
  }
  const c = getSubtle();
  const salt = c.getRandomValues(new Uint8Array(16));
  const iv = c.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(pass, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(snapshot));

  const ciphertextBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

  const envelope = {
    format: MAGIC_FORMAT,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    createdAt: new Date().toISOString(),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertextBuf)),
  };
  return JSON.stringify(envelope, null, 2);
}

/**
 * Decrypt and validate a .pedagogo.enc envelope string using the user's passphrase.
 * Rejects tampered ciphertext or wrong passphrases cleanly via GCM auth tag verification.
 */
export async function decryptBackupPayload(envelopeText, passphrase) {
  const pass = String(passphrase || '');
  if (!pass) throw new Error('Enter your backup passphrase to decrypt this file.');

  let parsed;
  try {
    parsed = JSON.parse(String(envelopeText || ''));
  } catch {
    throw new Error('This file is not a valid Pedagogo encrypted backup (.pedagogo.enc).');
  }

  if (!parsed || parsed.format !== MAGIC_FORMAT || !parsed.salt || !parsed.iv || !parsed.ciphertext) {
    throw new Error('Unrecognized backup format. Expected a Pedagogo V2 (.pedagogo.enc) archive.');
  }

  const c = getSubtle();
  const salt = base64ToBytes(parsed.salt);
  const iv = base64ToBytes(parsed.iv);
  const ciphertext = base64ToBytes(parsed.ciphertext);
  const key = await deriveAesKey(pass, salt);

  let plaintextBuf;
  try {
    plaintextBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  } catch {
    throw new Error('Could not decrypt backup — wrong passphrase or damaged archive.');
  }

  const decoded = new TextDecoder().decode(plaintextBuf);
  const snapshot = JSON.parse(decoded);
  if (!snapshot || typeof snapshot !== 'object' || snapshot.schemaVersion !== 2) {
    throw new Error('Decrypted backup payload is missing V2 schema metadata.');
  }
  return snapshot;
}
