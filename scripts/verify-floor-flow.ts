import "dotenv/config";
import assert from "node:assert/strict";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { getJwtSecret } from "../src/lib/secrets";
import { ROLE_NAV } from "../src/lib/roles";

const BASE = process.env.VERIFY_BASE_URL || "http://localhost:3000";
const prisma = new PrismaClient();

async function cookieForEmail(email: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const token = await new SignJWT({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getJwtSecret());
  return `jewelcrm_session=${token}`;
}

async function api(cookie: string, path: string, method = "GET", body?: Record<string, unknown>) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Cookie: cookie,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function main() {
  const health = await fetch(`${BASE}/api/health`);
  assert.equal(health.status, 200, `Dev server must be running at ${BASE}`);

  const [greeterCookie, cro1Cookie, cro2Cookie, managerCookie, ownerCookie, marketingCookie] = await Promise.all([
    cookieForEmail("greeter@jewelcrm.local"),
    cookieForEmail("sales@jewelcrm.local"),
    cookieForEmail("sales2@jewelcrm.local"),
    cookieForEmail("manager@jewelcrm.local"),
    cookieForEmail("owner@jewelcrm.local"),
    cookieForEmail("marketing@jewelcrm.local"),
  ]);

  const cro1 = await prisma.user.findUniqueOrThrow({ where: { email: "sales@jewelcrm.local" } });
  const rack = await prisma.rack.findFirst();
  const product = await prisma.product.findFirst({ where: { available: true, stockQty: { gt: 0 } } });
  assert.ok(product, "Need at least one in-stock product to verify floor flow");

  const billNo = `VERIFY-${Date.now()}`;
  let createdVisitId: string | null = null;
  let createdCustomerId: string | null = null;
  let createdEstimateId: string | null = null;

  try {
    // 1. Greeter starts a walk-in on a counter and assigns Sales CRO
    const startRes = await api(greeterCookie, "/api/visits", "POST", {
      action: "start",
      rackId: rack?.id || "",
      assignedCroId: cro1.id,
      reason: "End-to-end verification walk-in",
    });
    assert.equal(startRes.status, 201, `Greeter start visit failed: ${JSON.stringify(startRes.json)}`);
    createdVisitId = startRes.json.visit.id;
    createdCustomerId = startRes.json.visit.customer.id;
    console.log("1. Greeter checked in walk-in and assigned Sales CRO: OK");

    // 2. Role isolation checks on the visit
    const croStart = await api(cro1Cookie, "/api/visits", "POST", { action: "start", reason: "Unauthorized" });
    assert.equal(croStart.status, 403, "Sales CRO must not start visits");

    const greeterAdd = await api(greeterCookie, "/api/visits", "POST", { action: "addProduct", visitId: createdVisitId, productId: product.id });
    assert.equal(greeterAdd.status, 403, "Greeter must not add products");

    const cro2Add = await api(cro2Cookie, "/api/visits", "POST", { action: "addProduct", visitId: createdVisitId, productId: product.id });
    assert.equal(cro2Add.status, 403, "Unassigned Sales CRO must not modify another CRO's visit");

    const managerAdd = await api(managerCookie, "/api/visits", "POST", { action: "addProduct", visitId: createdVisitId, productId: product.id });
    assert.equal(managerAdd.status, 403, "Manager must not perform CRO floor selling");
    console.log("2. Floor isolation (Greeter / Sales CRO 2 / Manager blocked from selling): OK");

    // 3. Assigned Sales CRO adds product, creates estimate, ends visit as BOUGHT, records bill
    const cro1Visits = await api(cro1Cookie, "/api/visits?status=open");
    assert.equal(cro1Visits.status, 200);
    assert.ok(cro1Visits.json.visits.some((v: { id: string }) => v.id === createdVisitId), "Assigned CRO must see their visit");

    const addRes = await api(cro1Cookie, "/api/visits", "POST", { action: "addProduct", visitId: createdVisitId, productId: product.id });
    assert.equal(addRes.status, 201, `CRO addProduct failed: ${JSON.stringify(addRes.json)}`);

    const estRes = await api(cro1Cookie, "/api/visits", "POST", { action: "estimate", visitId: createdVisitId, discount: 0 });
    assert.equal(estRes.status, 201, `CRO estimate failed: ${JSON.stringify(estRes.json)}`);
    createdEstimateId = estRes.json.id;

    const endRes = await api(cro1Cookie, "/api/visits", "POST", { action: "end", visitId: createdVisitId, outcome: "BOUGHT" });
    assert.equal(endRes.status, 200, `CRO end visit failed: ${JSON.stringify(endRes.json)}`);

    const croSales = await api(cro1Cookie, "/api/sales");
    assert.equal(croSales.status, 200, "Assigned CRO must access /api/sales");
    assert.ok(
      croSales.json.estimates.some((e: { id: string }) => e.id === createdEstimateId),
      "Assigned CRO's open estimate must appear on /api/sales"
    );

    const saleRes = await api(cro1Cookie, "/api/sales", "POST", {
      action: "fromEstimate",
      estimateId: createdEstimateId,
      billNo,
    });
    if (saleRes.status === 503 && String(saleRes.json.error || "").includes("Jewel Master")) {
      console.log("3. Assigned Sales CRO added piece, created estimate, ended visit, estimate queued on /sales (Jewel Master DB offline on this network -> 503 as expected): OK");
    } else {
      assert.equal(saleRes.status, 201, `CRO record bill failed: ${JSON.stringify(saleRes.json)}`);
      console.log("3. Assigned Sales CRO added piece, created estimate, ended visit, recorded bill: OK");
    }

    // 4. Owner reports include sales; Owner cannot start visits or access campaigns
    const ownerReports = await api(ownerCookie, "/api/reports");
    assert.equal(ownerReports.status, 200);
    assert.ok(ownerReports.json.sales.total > 0, "Owner report should show positive net sales");

    const ownerVisit = await api(ownerCookie, "/api/visits", "POST", { action: "start" });
    assert.equal(ownerVisit.status, 403, "Owner must not start showroom visits");

    const ownerCampaigns = await api(ownerCookie, "/api/campaigns");
    assert.equal(ownerCampaigns.status, 403, "Owner must not manage outside-store campaigns");
    console.log("4. Owner reports OK; Owner blocked from showroom & campaigns: OK");

    // 5. Marketing CRO is isolated to outside-store promotion
    const mktVisits = await api(marketingCookie, "/api/visits");
    assert.equal(mktVisits.status, 403, "Marketing CRO must not access showroom visits");

    const mktCampaigns = await api(marketingCookie, "/api/campaigns");
    assert.equal(mktCampaigns.status, 200, "Marketing CRO must access campaigns");

    const mktCreateProduct = await api(marketingCookie, "/api/products", "POST", { sku: "TEST-NO", name: "No", weightGrams: 1 });
    assert.equal(mktCreateProduct.status, 403, "Marketing CRO must not add catalog products");
    console.log("5. Marketing CRO isolated to campaigns & read-only catalog: OK");

    // 6. Verify each user group has its own distinct dashboard & middleware route isolation
    const pageFetch = async (cookie: string, path: string) => {
      const res = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie }, redirect: "manual" });
      return { status: res.status, text: res.status === 200 ? await res.text() : "" };
    };

    const roleChecks = [
      {
        role: "OWNER" as const,
        cookie: ownerCookie,
        mustHave: ["Owner dashboard", "This month (net)", "Last month (net)"],
        mustNotHave: ["Open visits on floor", "Check-in walk-in", "My monthly target", "Audience stages"],
        forbiddenRoutes: ["/showroom", "/campaigns", "/stock-check", "/shifts"],
      },
      {
        role: "MANAGER" as const,
        cookie: managerCookie,
        mustHave: ["Manager dashboard", "Open visits on floor", "Stock mismatches"],
        mustNotHave: ["Last month (net)", "Check-in walk-in", "My monthly target", "Audience stages"],
        forbiddenRoutes: ["/campaigns", "/holds"],
      },
      {
        role: "GREETER" as const,
        cookie: greeterCookie,
        mustHave: ["Greeter dashboard", "Check-in walk-in", "Pending visit requests"],
        mustNotHave: ["This month (net)", "My monthly target", "Audience stages", "Stock mismatches"],
        forbiddenRoutes: ["/sales", "/reports", "/campaigns", "/customers", "/stock-check"],
      },
      {
        role: "SALES_CRO" as const,
        cookie: cro1Cookie,
        mustHave: ["Sales CRO dashboard", "My open visits", "My monthly target"],
        mustNotHave: ["This month (net)", "Check-in walk-in", "Audience stages", "Stock mismatches"],
        forbiddenRoutes: ["/campaigns", "/reports", "/stock-check", "/shifts"],
      },
      {
        role: "MARKETING_CRO" as const,
        cookie: marketingCookie,
        mustHave: ["Marketing CRO dashboard", "Audience stages", "14d attributed sales"],
        mustNotHave: ["This month (net)", "Check-in walk-in", "My monthly target", "Open visits on floor"],
        forbiddenRoutes: ["/showroom", "/sales", "/holds", "/bookings", "/stock-check", "/shifts"],
      },
    ];

    for (const check of roleChecks) {
      const me = await api(check.cookie, "/api/auth/me");
      assert.equal(me.status, 200);
      assert.equal(me.json.role, check.role);
      assert.deepEqual(me.json.nav, ROLE_NAV[check.role], `${check.role} nav mismatch`);

      const dash = await pageFetch(check.cookie, "/dashboard");
      assert.equal(dash.status, 200, `${check.role} /dashboard should return 200`);
      const rendered = dash.text.replace(/<!--.*?-->/g, "");
      for (const s of check.mustHave) {
        assert.ok(rendered.includes(s), `${check.role} dashboard missing "${s}"`);
      }
      for (const s of check.mustNotHave) {
        assert.ok(!rendered.includes(s), `${check.role} dashboard should NOT contain "${s}"`);
      }

      for (const route of check.forbiddenRoutes) {
        const res = await pageFetch(check.cookie, route);
        assert.ok(res.status === 307 || res.status === 302, `${check.role} accessing ${route} should redirect, got ${res.status}`);
      }
    }
    console.log("6. All 5 user groups verified with distinct dashboards, nav menus & route guards: OK");

    console.log("\nALL END-TO-END TABLET & MARKETING WORKFLOW CHECKS PASSED.");
  } finally {
    // Clean up synthetic test data so the local database stays clean
    await prisma.saleImport.deleteMany({ where: { externalRef: billNo } });
    if (createdEstimateId) {
      await prisma.saleLink.deleteMany({ where: { estimateId: createdEstimateId } });
      await prisma.estimateItem.deleteMany({ where: { estimateId: createdEstimateId } });
      await prisma.estimate.deleteMany({ where: { id: createdEstimateId } });
    }
    if (createdVisitId) {
      await prisma.visitItem.deleteMany({ where: { visitId: createdVisitId } });
      await prisma.visit.deleteMany({ where: { id: createdVisitId } });
    }
    if (createdCustomerId) {
      await prisma.loyaltyLedger.deleteMany({ where: { account: { customerId: createdCustomerId } } });
      await prisma.loyaltyAccount.deleteMany({ where: { customerId: createdCustomerId } });
      await prisma.customer.deleteMany({ where: { id: createdCustomerId } });
    }
    await prisma.product.update({ where: { id: product.id }, data: { stockQty: product.stockQty } });
  }
}

main()
  .catch((e) => {
    console.error("Verification failed:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
