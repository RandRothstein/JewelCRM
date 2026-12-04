import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "crypto";
import { calculateJewelleryPrice, isSlowMover } from "../src/lib/pricing";
import { ROLE_NAV, canStartVisit, canSellOnFloor, canManageCatalog, roleLabel } from "../src/lib/roles";
import { getJwtSecret, getTotpKeyMaterial } from "../src/lib/secrets";
import { checkRateLimit, recordRateLimitFailure, clearRateLimit } from "../src/lib/rate-limit";
import { verifyWhatsAppSignature } from "../src/lib/adapters/whatsapp";
import { verifyRazorpaySignature } from "../src/lib/adapters/payments";

describe("Jewellery pricing & slow movers", () => {
  it("calculates gold + making + stone - discount accurately", () => {
    const res = calculateJewelleryPrice({
      weightGrams: 10,
      goldRate: 7000,
      makingCharge: 8000,
      stoneValue: 2000,
      discount: 1500,
    });
    assert.equal(res.goldValue, 70000);
    assert.equal(res.subtotal, 80000);
    assert.equal(res.total, 78500);
  });

  it("never returns a negative total when discount exceeds subtotal", () => {
    const res = calculateJewelleryPrice({ weightGrams: 1, goldRate: 1000, discount: 5000 });
    assert.equal(res.total, 0);
  });

  it("identifies slow movers past threshold", () => {
    const old = new Date(Date.now() - 121 * 86400000);
    const fresh = new Date(Date.now() - 10 * 86400000);
    assert.equal(isSlowMover(old, 120), true);
    assert.equal(isSlowMover(fresh, 120), false);
  });
});

describe("Strict role isolation matrix", () => {
  it("keeps Greeter isolated from sales, reports, campaigns, and floor selling", () => {
    assert.equal(ROLE_NAV.GREETER.includes("/sales"), false);
    assert.equal(ROLE_NAV.GREETER.includes("/reports"), false);
    assert.equal(ROLE_NAV.GREETER.includes("/campaigns"), false);
    assert.equal(canStartVisit("GREETER"), true);
    assert.equal(canSellOnFloor("GREETER"), false);
    assert.equal(canManageCatalog("GREETER"), false);
  });

  it("keeps Sales CRO isolated from check-in, campaigns, stock checks, and reports", () => {
    assert.equal(ROLE_NAV.SALES_CRO.includes("/campaigns"), false);
    assert.equal(ROLE_NAV.SALES_CRO.includes("/stock-check"), false);
    assert.equal(ROLE_NAV.SALES_CRO.includes("/reports"), false);
    assert.equal(canStartVisit("SALES_CRO"), false);
    assert.equal(canSellOnFloor("SALES_CRO"), true);
    assert.equal(canManageCatalog("SALES_CRO"), false);
  });

  it("keeps Marketing CRO isolated from showroom, sales, holds, and stock", () => {
    assert.equal(ROLE_NAV.MARKETING_CRO.includes("/showroom"), false);
    assert.equal(ROLE_NAV.MARKETING_CRO.includes("/sales"), false);
    assert.equal(ROLE_NAV.MARKETING_CRO.includes("/holds"), false);
    assert.equal(canStartVisit("MARKETING_CRO"), false);
    assert.equal(canSellOnFloor("MARKETING_CRO"), false);
  });

  it("keeps Owner and Manager out of CRO selling actions and campaigns out of Owner", () => {
    assert.equal(ROLE_NAV.OWNER.includes("/showroom"), false);
    assert.equal(ROLE_NAV.OWNER.includes("/campaigns"), false);
    assert.equal(canSellOnFloor("OWNER"), false);
    assert.equal(canSellOnFloor("MANAGER"), false);
    assert.equal(roleLabel("MANAGER"), "Manager");
  });
});

describe("Production secret guards", () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevJwt = process.env.JWT_SECRET;
  const prevTotp = process.env.TOTP_ENCRYPTION_KEY;

  afterEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    process.env.JWT_SECRET = prevJwt;
    process.env.TOTP_ENCRYPTION_KEY = prevTotp;
  });

  it("throws in production when JWT_SECRET is missing or weak", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.JWT_SECRET = "short";
    assert.throws(() => getJwtSecret());
    process.env.TOTP_ENCRYPTION_KEY = "";
    assert.throws(() => getTotpKeyMaterial());
  });

  it("accepts a strong 32+ char JWT_SECRET in production", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.JWT_SECRET = "a-very-strong-production-secret-key-32-chars-minimum";
    assert.ok(getJwtSecret().byteLength >= 32);
  });
});

describe("Login & OTP rate limiter", () => {
  it("blocks after max attempts and resets on clear", () => {
    const key = "test:ip:user@example.com";
    clearRateLimit(key);
    for (let i = 0; i < 5; i++) {
      assert.equal(checkRateLimit(key, 5, 60000).allowed, true);
      recordRateLimitFailure(key, 60000);
    }
    assert.equal(checkRateLimit(key, 5, 60000).allowed, false);
    clearRateLimit(key);
    assert.equal(checkRateLimit(key, 5, 60000).allowed, true);
  });
});

describe("Webhook HMAC signature verification", () => {
  it("validates Meta WhatsApp sha256 signatures", () => {
    const secret = "wa-test-secret";
    const body = JSON.stringify({ entry: [] });
    const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    assert.equal(verifyWhatsAppSignature(body, sig, secret), true);
    assert.equal(verifyWhatsAppSignature(body, "sha256=deadbeef", secret), false);
    assert.equal(verifyWhatsAppSignature(body, null, secret), false);
  });

  it("validates Razorpay webhook HMAC signatures", () => {
    const secret = "rzp-test-secret";
    const body = JSON.stringify({ event: "payment_link.paid" });
    const sig = createHmac("sha256", secret).update(body).digest("hex");
    assert.equal(verifyRazorpaySignature(body, sig, secret), true);
    assert.equal(verifyRazorpaySignature(body, "wrong", secret), false);
    assert.equal(verifyRazorpaySignature(body, null, secret), false);
  });
});
