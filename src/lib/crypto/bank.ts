/**
 * Bank account number protection (CLAUDE.md Sections 9.4 and 13).
 *  - encryptAccountNumber: AES-256-GCM, app-level; ciphertext stored in bank_accounts.account_number_encrypted
 *  - hashAccountNumber: keyed HMAC-SHA256 for duplicate detection (E3). A plain SHA-256 of a 9–18 digit
 *    number could be brute-forced from a DB leak; the key prevents that while keeping equality lookups.
 * Key: BANK_ENCRYPTION_KEY (32 random bytes, base64). Server-only.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

function key(): Buffer {
  const raw = process.env.BANK_ENCRYPTION_KEY;
  if (!raw) throw new Error("Missing BANK_ENCRYPTION_KEY in .env.local");
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("BANK_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  return k;
}

const digits = (s: string) => s.replace(/\D+/g, "");

/** "v1:<iv>:<tag>:<ciphertext>" (base64 parts). */
export function encryptAccountNumber(accountNumber: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(digits(accountNumber), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function decryptAccountNumber(payload: string): string {
  const [v, iv, tag, ct] = payload.split(":");
  if (v !== "v1") throw new Error("Unknown ciphertext version");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64")), decipher.final()]).toString("utf8");
}

/** Deterministic keyed hash of the digits; equal accounts → equal hashes. */
export function hashAccountNumber(accountNumber: string): string {
  return createHmac("sha256", key()).update(`acct:${digits(accountNumber)}`).digest("hex");
}
