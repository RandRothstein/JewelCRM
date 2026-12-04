import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { authenticator } from "otplib";
import QRCode from "qrcode";
import { getTotpKeyMaterial } from "@/lib/secrets";

authenticator.options = { window: 1 };

/** TOTP secrets are stored AES-256-GCM encrypted with a key derived from TOTP_ENCRYPTION_KEY (or JWT_SECRET). */
function key() {
  return createHash("sha256").update(getTotpKeyMaterial()).digest();
}

export function encryptSecret(secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${data.toString("base64")}`;
}

export function decryptSecret(stored: string) {
  const [version, iv, tag, data] = stored.split(":");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Unrecognised TOTP secret format");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

export async function newTotpEnrollment(email: string) {
  const secret = authenticator.generateSecret();
  const uri = authenticator.keyuri(email, "JewelCRM", secret);
  return { secret, uri, qrDataUrl: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
}

export function verifyTotp(storedSecret: string | null, code: string) {
  if (!storedSecret || !/^\d{6}$/.test(code.trim())) return false;
  try {
    return authenticator.verify({ token: code.trim(), secret: decryptSecret(storedSecret) });
  } catch {
    return false;
  }
}
