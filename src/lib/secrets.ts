const DEV_FALLBACK = "local-development-secret-change-in-production";

export function getJwtSecret(): Uint8Array {
  const raw = process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === "production") {
    if (!raw || raw.length < 32 || raw.includes("replace-with") || raw === DEV_FALLBACK) {
      throw new Error("JWT_SECRET must be set to a strong random string (>= 32 chars) in production");
    }
    return new TextEncoder().encode(raw);
  }
  return new TextEncoder().encode(raw || DEV_FALLBACK);
}

export function getTotpKeyMaterial(): string {
  const raw = (process.env.TOTP_ENCRYPTION_KEY || process.env.JWT_SECRET)?.trim();
  if (process.env.NODE_ENV === "production") {
    if (!raw || raw.length < 32 || raw.includes("replace-with") || raw === DEV_FALLBACK) {
      throw new Error("TOTP_ENCRYPTION_KEY or JWT_SECRET (>= 32 chars) must be set in production");
    }
    return raw;
  }
  return raw || DEV_FALLBACK;
}
