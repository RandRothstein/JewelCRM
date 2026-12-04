/**
 * One-way read of Jewel Master (MariaDB `njm`) into JewelCRM's Prisma DB.
 * Bills are inserted directly (not via recordSale) so stock and loyalty stay correct.
 *
 * Env: NJM_HOST, NJM_PORT, NJM_USER, NJM_PASSWORD, NJM_DATABASE
 * Optional: NJM_STAFF_PASSWORD
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import bcrypt from "bcryptjs";
import mysql, { type RowDataPacket, type Connection } from "mysql2/promise";
import { PrismaClient, type CustomerStage, type Role } from "@prisma/client";
import { str, num, asDate, normalizePhone } from "../src/lib/adapters/jewelMaster";

loadEnvFile(resolve(process.cwd(), ".env"));

const NJM = {
  host: process.env.NJM_HOST || "172.20.10.2",
  port: Number(process.env.NJM_PORT || 3306),
  user: process.env.NJM_USER || "root",
  password: process.env.NJM_PASSWORD || "",
  database: process.env.NJM_DATABASE || "njm",
};
const STAFF_PASSWORD = process.env.NJM_STAFF_PASSWORD || "JewelStaff@123";
const BATCH = 500;
const DEMO_EMAILS = new Set([
  "owner@jewelcrm.local",
  "manager@jewelcrm.local",
  "greeter@jewelcrm.local",
  "sales@jewelcrm.local",
  "sales2@jewelcrm.local",
  "marketing@jewelcrm.local",
]);
const LAPSED_DAYS = 180;

type AnyRow = Record<string, unknown>;

const prisma = new PrismaClient();
const summary = {
  company: "",
  rates: 0,
  staff: 0,
  customers: 0,
  customersSkippedNoPhone: 0,
  customersDupPhone: 0,
  leads: 0,
  racks: 0,
  products: 0,
  sales: 0,
  salesSkippedNoCustomer: 0,
  returns: 0,
  returnsSkippedNoOriginal: 0,
  loyalty: 0,
  targets: 0,
  source: {} as Record<string, number>,
};

function loadEnvFile(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 0) continue;
    const key = t.slice(0, i).trim();
    let val = t.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

function normalizePurity(raw: string): string {
  const s = raw.trim().toUpperCase().replace(/\s+/g, " ");
  if (!s) return "22K";
  if (/^\d+K$/.test(s.replace(/\s/g, ""))) return s.replace(/\s/g, "");
  if (s.includes("18")) return "18K";
  if (s.includes("14")) return "14K";
  if (s.includes("24") || s.includes("999")) return "24K";
  if (s.includes("916") || s.includes("22") || s.includes("92")) return "22K";
  if (s.includes("SILVER") || s.includes("92.5")) return "SILVER";
  return s.slice(0, 16);
}

async function tableExists(conn: Connection, table: string): Promise<boolean> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT 1 AS ok FROM information_schema.tables WHERE table_schema = ? AND table_name = ? LIMIT 1`,
    [NJM.database, table]
  );
  return rows.length > 0;
}

async function requireTables(conn: Connection, tables: string[]) {
  for (const t of tables) {
    if (!(await tableExists(conn, t))) throw new Error(`Required table missing: ${t}`);
  }
}

async function countTable(conn: Connection, table: string): Promise<number> {
  const [rows] = await conn.query<RowDataPacket[]>(`SELECT COUNT(*) AS c FROM \`${table}\``);
  return Number(rows[0]?.c || 0);
}

async function selectAll(conn: Connection, sql: string, params: unknown[] = []): Promise<AnyRow[]> {
  const [rows] = await conn.query<RowDataPacket[]>(sql, params);
  return rows as AnyRow[];
}

async function inspect(conn: Connection) {
  const tables = [
    "customer",
    "stock",
    "sale",
    "sale_details",
    "salesreturn",
    "salesman",
    "usermaster",
    "rate",
    "purity",
    "metaltype",
    "itemtype",
    "design",
    "loyalty",
    "company",
    "crm_lead_entry",
    "crm_enquiry",
    "salesman_target",
  ];
  console.log("\n── NJM source counts ──");
  for (const t of tables) {
    if (!(await tableExists(conn, t))) {
      console.log(`· ${t}: (absent)`);
      continue;
    }
    const c = await countTable(conn, t);
    summary.source[t] = c;
    console.log(`✓ ${t}: ${c}`);
  }
}

async function clearCommercialData() {
  console.log("\n── Clearing demo commercial data (keeping seed staff) ──");
  const steps = [
    "DELETE FROM LoyaltyLedger",
    "DELETE FROM Coupon",
    "DELETE FROM LoyaltyAccount",
    "DELETE FROM SaleImport",
    "DELETE FROM EstimateItem",
    "DELETE FROM SaleLink",
    "DELETE FROM Estimate",
    "DELETE FROM VisitItem",
    "DELETE FROM Visit",
    "DELETE FROM Hold",
    "DELETE FROM Booking",
    "DELETE FROM Feedback",
    "DELETE FROM MessageLog",
    "DELETE FROM PersonalOffer",
    "DELETE FROM Consent",
    "DELETE FROM Payment",
    "DELETE FROM OtpAccessRequest",
    "DELETE FROM Customer",
    "DELETE FROM StockMismatch",
    "DELETE FROM StockCheck",
    "DELETE FROM Product",
  ];
  for (const sql of steps) await prisma.$executeRawUnsafe(sql);
  await prisma.staffShift.updateMany({ data: { rackId: null } });
  await prisma.$executeRawUnsafe("DELETE FROM Rack");
  await prisma.$executeRawUnsafe("DELETE FROM GoldRate");
  await prisma.$executeRawUnsafe("DELETE FROM IncentiveTier");
  await prisma.$executeRawUnsafe("DELETE FROM Target");

  const imported = await prisma.user.findMany({
    where: { OR: [{ email: { endsWith: "@jewelcrm.local" } }, { role: "SALES_CRO" }] },
  });
  for (const u of imported) {
    if (DEMO_EMAILS.has(u.email)) continue;
    await prisma.notification.deleteMany({ where: { userId: u.id } });
    await prisma.loginOtp.deleteMany({ where: { userId: u.id } });
    await prisma.staffShift.deleteMany({ where: { userId: u.id } });
    await prisma.auditLog.updateMany({ where: { actorId: u.id }, data: { actorId: null } });
    await prisma.user.delete({ where: { id: u.id } });
  }
  console.log("Cleared.");
}

async function importCompany(conn: Connection) {
  const rows = await selectAll(conn, `SELECT c_compname, ccomptitl FROM company LIMIT 5`);
  for (const r of rows) {
    const name = str(r.c_compname) || str(r.ccomptitl);
    if (!name) continue;
    await prisma.setting.upsert({
      where: { key: "storeName" },
      update: { value: name, description: "Imported from Jewel Master" },
      create: { key: "storeName", value: name, description: "Imported from Jewel Master" },
    });
    summary.company = name;
    console.log(`Store name: ${name}`);
    return;
  }
}

async function importRates(conn: Connection) {
  const rows = await selectAll(
    conn,
    `SELECT r.recorddate, r.rate, r.purity AS purity_id, r.metaltype,
            p.name AS purity_name, p.description AS purity_desc, m.name AS metal_name
     FROM rate r
     LEFT JOIN purity p ON p.id = r.purity
     LEFT JOIN metaltype m ON m.id = r.metaltype
     WHERE r.rate IS NOT NULL AND r.rate > 0
     ORDER BY r.recorddate DESC`
  );

  const latest = new Map<string, { rate: number; at: Date }>();
  for (const r of rows) {
    // Only rows that join a real purity master (avoid metaltype-id leftovers like "9")
    const label = str(r.purity_name) || str(r.purity_desc);
    if (!label) continue;
    const purity = normalizePurity(label);
    const rate = num(r.rate);
    if (!(rate > 0)) continue;
    const minRate = purity === "SILVER" ? 10 : 500;
    if (rate < minRate) continue;
    const at = asDate(r.recorddate) || new Date();
    const prev = latest.get(purity);
    if (!prev || at >= prev.at) latest.set(purity, { rate, at });
  }

  const rateMap = new Map<string, number>();
  for (const [purity, { rate, at }] of latest) {
    await prisma.goldRate.create({ data: { purity, ratePerGram: rate, effectiveAt: at } });
    rateMap.set(purity, rate);
    summary.rates += 1;
    console.log(`  rate ${purity}: ₹${rate}`);
  }
  console.log(`Gold rates: ${summary.rates}`);
  return rateMap;
}

async function importStaff(conn: Connection) {
  const passwordHash = await bcrypt.hash(STAFF_PASSWORD, 10);
  const byKey = new Map<string, string>(); // loginid/name lower -> userId

  // Prefer usermaster staff; salesman table in this DB is often empty
  const users = await selectAll(
    conn,
    `SELECT id, name, loginid, contact, email, status, isstaff
     FROM usermaster
     WHERE (isstaff = 'Y' OR isstaff = 'y' OR loginid IS NOT NULL)
       AND (status IS NULL OR status = '1' OR status = 'A' OR status = 'Y')`
  );

  // Also collect staff strings that appear on bills
  const billStaff = await selectAll(conn, `SELECT DISTINCT staff FROM sale WHERE staff IS NOT NULL AND staff <> ''`);
  const needed = new Set(billStaff.map((r) => str(r.staff).toLowerCase()).filter(Boolean));

  for (const r of users) {
    const login = str(r.loginid) || str(r.name);
    if (!login) continue;
    const isStaff = ["y", "1"].includes(str(r.isstaff).toLowerCase());
    if (!isStaff && !needed.has(login.toLowerCase()) && !needed.has(str(r.name).toLowerCase())) continue;

    const slug = login.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 32) || `u${r.id}`;
    let email = str(r.email).toLowerCase();
    if (!email.includes("@")) email = `salesman.${slug}@jewelcrm.local`;
    if (DEMO_EMAILS.has(email)) email = `salesman.${slug}@jewelcrm.local`;

    const user = await prisma.user.upsert({
      where: { email },
      update: {
        name: str(r.name) || login,
        phone: normalizePhone(r.contact) || null,
        active: true,
        role: "SALES_CRO" as Role,
      },
      create: {
        name: str(r.name) || login,
        email,
        phone: normalizePhone(r.contact) || null,
        passwordHash,
        role: "SALES_CRO",
        active: true,
        requires2fa: false,
      },
    });
    byKey.set(login.toLowerCase(), user.id);
    byKey.set(str(r.name).toLowerCase(), user.id);
    byKey.set(slug, user.id);
    summary.staff += 1;
  }

  // Ensure every bill staff code has a user even if not in usermaster
  for (const code of needed) {
    if (byKey.has(code)) continue;
    const slug = code.replace(/[^a-z0-9]+/g, "").slice(0, 32) || "staff";
    const email = `salesman.${slug}@jewelcrm.local`;
    if (DEMO_EMAILS.has(email)) continue;
    const user = await prisma.user.upsert({
      where: { email },
      update: { name: code, role: "SALES_CRO" },
      create: {
        name: code,
        email,
        passwordHash,
        role: "SALES_CRO",
        active: true,
        requires2fa: false,
      },
    });
    byKey.set(code, user.id);
    summary.staff += 1;
  }

  console.log(`Sales staff: ${summary.staff}`);
  return byKey;
}

async function importCustomers(conn: Connection) {
  const rows = await selectAll(
    conn,
    `SELECT id, name, phone, mobileno, email, dob, anvsry, address, place, area, preference, infosrc
     FROM customer`
  );
  const byCode = new Map<string, string>();
  const byPhone = new Map<string, string>();

  for (const r of rows) {
    const code = str(r.id);
    const name = str(r.name) || "Customer";
    const mobile = normalizePhone(r.mobileno);
    const landline = normalizePhone(r.phone);
    const phone = mobile || landline;
    const altPhone = mobile && landline && mobile !== landline ? landline : null;
    if (!phone) {
      summary.customersSkippedNoPhone += 1;
      continue;
    }
    if (byPhone.has(phone)) {
      summary.customersDupPhone += 1;
      byCode.set(code, byPhone.get(phone)!);
      continue;
    }

    let email = str(r.email) || null;
    if (email && !email.includes("@")) email = null;
    const notes = [str(r.address), str(r.place), str(r.area), str(r.preference)].filter(Boolean).join(" · ") || null;

    const customer = await prisma.customer.create({
      data: {
        name,
        phone,
        altPhone,
        email,
        birthday: asDate(r.dob),
        anniversary: asDate(r.anvsry),
        notes,
        source: str(r.infosrc) || "JEWEL_MASTER",
        stage: "PROSPECT",
        whatsappOptIn: false,
        totalSpend: 0,
        purchaseCount: 0,
      },
    });
    await prisma.loyaltyAccount.upsert({
      where: { customerId: customer.id },
      update: {},
      create: { customerId: customer.id, points: 0, tier: "GOLD" },
    });
    byPhone.set(phone, customer.id);
    byCode.set(code, customer.id);
    summary.customers += 1;
  }

  console.log(
    `Customers: ${summary.customers} (skipped no-phone ${summary.customersSkippedNoPhone}, dup ${summary.customersDupPhone})`
  );
  return { byCode, byPhone };
}

async function importLeads(conn: Connection, byPhone: Map<string, string>) {
  if (await tableExists(conn, "crm_lead_entry")) {
    const rows = await selectAll(conn, `SELECT L_NAME, L_MOBILE, L_NOTE, L_EMAIL FROM crm_lead_entry`);
    for (const r of rows) {
      const phone = normalizePhone(r.L_MOBILE);
      if (!phone || byPhone.has(phone)) continue;
      const customer = await prisma.customer.create({
        data: {
          name: str(r.L_NAME) || "Lead",
          phone,
          email: str(r.L_EMAIL).includes("@") ? str(r.L_EMAIL) : null,
          notes: str(r.L_NOTE) || null,
          source: "JEWEL_MASTER_LEAD",
          stage: "LEAD",
        },
      });
      byPhone.set(phone, customer.id);
      summary.leads += 1;
    }
  }
  if (await tableExists(conn, "crm_enquiry")) {
    const rows = await selectAll(conn, `SELECT name, mobile, email, notes FROM crm_enquiry`);
    for (const r of rows) {
      const phone = normalizePhone(r.mobile);
      if (!phone || byPhone.has(phone)) continue;
      const customer = await prisma.customer.create({
        data: {
          name: str(r.name) || "Enquiry",
          phone,
          email: str(r.email).includes("@") ? str(r.email) : null,
          notes: str(r.notes) || null,
          source: "JEWEL_MASTER_ENQUIRY",
          stage: "LEAD",
        },
      });
      byPhone.set(phone, customer.id);
      summary.leads += 1;
    }
  }
  console.log(`Leads added: ${summary.leads}`);
}

async function importProducts(conn: Connection, rateMap: Map<string, number>) {
  // Import showroom floors as Racks first so stock & shifts map to real floor names
  const rackIds = new Map<string, string>();
  if (await tableExists(conn, "floor")) {
    const floors = await selectAll(conn, `SELECT Id, name, location FROM floor`);
    for (const f of floors) {
      const id = str(f.Id);
      const name = str(f.name) || `Floor ${id}`;
      const code = `FL-${id}`;
      const rack = await prisma.rack.upsert({
        where: { code },
        update: { name, location: str(f.location) || name },
        create: { code, name, location: str(f.location) || name },
      });
      rackIds.set(id, rack.id);
      rackIds.set(code, rack.id);
      summary.racks += 1;
    }
  }

  // flag N = in showroom; S = sold
  const rows = await selectAll(
    conn,
    `SELECT s.tagno, s.flag, s.netwt, s.wastage, s.makingcharge, s.mctype, s.beedsvalue,
            s.floor, s.location, s.tray,
            s.item_name, s.design_name, s.purity_ref, s.entrydate,
            it.name AS itemtype_name, it.groupname,
            d.name AS design_name_join,
            p.name AS purity_name, p.description AS purity_desc,
            m.name AS metal_name
     FROM stock s
     LEFT JOIN itemtype it ON it.id = s.itemtype
     LEFT JOIN design d ON d.id = s.design
     LEFT JOIN purity p ON p.id = s.purity
     LEFT JOIN metaltype m ON m.id = s.metaltype
     WHERE UPPER(IFNULL(s.flag,'')) <> 'S'`
  );

  for (const r of rows) {
    const sku = str(r.tagno);
    if (!sku) continue;
    const floorId = str(r.floor);
    const fallbackCode = (str(r.location) || str(r.tray) || "UNASSIGNED").slice(0, 64);
    let rackId = (floorId && rackIds.get(floorId)) || rackIds.get(fallbackCode);
    if (!rackId) {
      const rack = await prisma.rack.upsert({
        where: { code: fallbackCode },
        update: {},
        create: { code: fallbackCode, name: `Location ${fallbackCode}`, location: fallbackCode },
      });
      rackId = rack.id;
      rackIds.set(fallbackCode, rackId);
      summary.racks += 1;
    }

    const name =
      str(r.item_name) ||
      str(r.design_name) ||
      str(r.design_name_join) ||
      str(r.itemtype_name) ||
      `Tag ${sku}`;
    const category = str(r.itemtype_name) || str(r.groupname) || "Jewellery";
    const metal = str(r.metal_name) || "Gold";
    const purity = normalizePurity(str(r.purity_name) || str(r.purity_desc) || str(r.purity_ref) || "22K");
    const weightGrams = Math.max(0, num(r.netwt));
    const wastage = Math.max(0, num(r.wastage));
    const rawMc = num(r.makingcharge);
    const mcType = str(r.mctype).toUpperCase();
    const purityRate = rateMap.get(purity) || rateMap.get("22K") || 0;
    let makingCharge = 0;
    if (wastage > 0 && rawMc <= 0 && purityRate > 0) {
      makingCharge = Math.round(wastage * purityRate);
    } else if (rawMc > 0) {
      makingCharge = mcType.includes("GM") ? Math.round(rawMc * weightGrams) : Math.round(rawMc);
    }
    const stoneValue = Math.max(0, num(r.beedsvalue));
    const acquiredAt = asDate(r.entrydate) || undefined;

    await prisma.product.upsert({
      where: { sku },
      update: {
        name: name.slice(0, 200),
        category: category.slice(0, 100),
        metal: metal.slice(0, 50),
        purity,
        weightGrams,
        makingCharge,
        stoneValue,
        stockQty: 1,
        available: true,
        rackId,
        ...(acquiredAt ? { acquiredAt } : {}),
      },
      create: {
        sku,
        name: name.slice(0, 200),
        category: category.slice(0, 100),
        metal: metal.slice(0, 50),
        purity,
        weightGrams,
        makingCharge,
        stoneValue,
        stockQty: 1,
        available: true,
        rackId,
        ...(acquiredAt ? { acquiredAt } : {}),
      },
    });
    summary.products += 1;
  }
  console.log(`Racks: ${summary.racks}, Products (in stock): ${summary.products}`);
}

async function importSales(
  conn: Connection,
  custByCode: Map<string, string>,
  staffByKey: Map<string, string>
) {
  const headers = await selectAll(
    conn,
    `SELECT billno, billdate, customer, staff, grandtotal, subtotal, mc, beedsval, status
     FROM sale`
  );
  const details = await selectAll(
    conn,
    `SELECT billno, stock, gross, mc, beedsval, ivalue, sub_amount, itemtype
     FROM sale_details`
  );
  const itemNames = new Map<string, string>();
  for (const it of await selectAll(conn, `SELECT id, name FROM itemtype`)) {
    itemNames.set(str(it.id), str(it.name));
  }

  const detByBill = new Map<string, AnyRow[]>();
  for (const d of details) {
    const bill = str(d.billno);
    if (!bill) continue;
    const list = detByBill.get(bill) || [];
    list.push(d);
    detByBill.set(bill, list);
  }

  const customerStats = new Map<string, { spend: number; count: number; lastAt: Date }>();
  type SaleRow = {
    externalRef: string;
    customerId: string | null;
    croUserId: string | null;
    amount: number;
    category: string | null;
    productSku: string | null;
    weightGrams: number;
    makingCharge: number;
    stoneValue: number;
    soldAt: Date;
    source: string;
  };
  const batch: SaleRow[] = [];

  for (const h of headers) {
    const billNo = str(h.billno);
    if (!billNo) continue;
    // status 3 appears to be a completed bill in this dump; skip cancelled if ever marked C/X
    const status = str(h.status).toUpperCase();
    if (["C", "X", "N"].includes(status)) continue;

    const lines = detByBill.get(billNo) || [];
    let weightGrams = 0;
    let makingCharge = 0;
    let stoneValue = 0;
    let lineAmount = 0;
    let category: string | null = null;
    let productSku: string | null = null;
    for (const line of lines) {
      weightGrams += num(line.gross);
      makingCharge += Math.max(0, num(line.mc));
      stoneValue += Math.max(0, num(line.beedsval));
      lineAmount += num(line.ivalue) || num(line.sub_amount);
      if (!productSku && str(line.stock)) productSku = str(line.stock);
      if (!category && str(line.itemtype)) category = itemNames.get(str(line.itemtype)) || null;
    }

    let amount = num(h.grandtotal);
    if (!(amount > 0)) amount = num(h.subtotal);
    if (!(amount > 0)) amount = lineAmount;
    if (!(amount > 0)) continue;

    const custCode = str(h.customer);
    const customerId = (custCode && custByCode.get(custCode)) || null;
    if (!customerId) summary.salesSkippedNoCustomer += 1;

    const sm = str(h.staff).toLowerCase();
    const croUserId = (sm && staffByKey.get(sm)) || null;
    const soldAt = asDate(h.billdate) || new Date();

    batch.push({
      externalRef: billNo,
      customerId,
      croUserId,
      amount,
      category,
      productSku,
      weightGrams,
      makingCharge: makingCharge || Math.max(0, num(h.mc)),
      stoneValue: stoneValue || Math.max(0, num(h.beedsval)),
      soldAt,
      source: "IMPORT",
    });
    summary.sales += 1;

    if (customerId) {
      const st = customerStats.get(customerId) || { spend: 0, count: 0, lastAt: soldAt };
      st.spend += amount;
      st.count += 1;
      if (soldAt > st.lastAt) st.lastAt = soldAt;
      customerStats.set(customerId, st);
    }
  }

  for (const row of batch) {
    const existing = await prisma.saleImport.findUnique({ where: { externalRef: row.externalRef } });
    if (existing) continue;
    await prisma.saleImport.create({ data: row });
  }

  const now = Date.now();
  for (const [customerId, st] of customerStats) {
    let stage: CustomerStage = st.count >= 2 ? "REPEAT" : st.count === 1 ? "CUSTOMER" : "PROSPECT";
    if (st.count > 0 && now - st.lastAt.getTime() > LAPSED_DAYS * 86400000) stage = "LAPSED";
    await prisma.customer.update({
      where: { id: customerId },
      data: { totalSpend: st.spend, purchaseCount: st.count, lastActivityAt: st.lastAt, stage },
    });
  }

  console.log(`Sales: ${summary.sales} (no customer link ${summary.salesSkippedNoCustomer})`);
}

async function importReturns(conn: Connection, custByCode: Map<string, string>, staffByKey: Map<string, string>) {
  if (!(await tableExists(conn, "salesreturn"))) {
    console.log("salesreturn absent — skipped");
    return;
  }
  const rows = await selectAll(
    conn,
    `SELECT id, billno, billdate, returndate, customerid, staff, amount, recno, tagnos
     FROM salesreturn`
  );
  if (!rows.length) {
    console.log("Returns: 0");
    return;
  }

  const batch = [];
  for (const r of rows) {
    const returnOf = str(r.billno);
    const ref = str(r.recno) || str(r.id);
    if (!returnOf || !ref) {
      summary.returnsSkippedNoOriginal += 1;
      continue;
    }
    const original = await prisma.saleImport.findUnique({ where: { externalRef: returnOf } });
    if (!original || original.isReturn) {
      summary.returnsSkippedNoOriginal += 1;
      continue;
    }
    const amount = num(r.amount) || original.amount;
    if (!(amount > 0)) continue;
    const sm = str(r.staff).toLowerCase();
    batch.push({
      externalRef: `RET-${ref}`,
      returnOfRef: returnOf,
      amount,
      isReturn: true,
      customerId: original.customerId || (str(r.customerid) && custByCode.get(str(r.customerid))) || null,
      croUserId: original.croUserId || (sm && staffByKey.get(sm)) || null,
      category: original.category,
      productSku: str(r.tagnos)?.split(/[,;\s]/)[0] || original.productSku,
      weightGrams: original.weightGrams,
      makingCharge: original.makingCharge,
      stoneValue: original.stoneValue,
      soldAt: asDate(r.returndate) || asDate(r.billdate) || new Date(),
      source: "IMPORT",
    });
    summary.returns += 1;
  }
  for (const row of batch) {
    const existing = await prisma.saleImport.findUnique({ where: { externalRef: row.externalRef } });
    if (existing) continue;
    await prisma.saleImport.create({ data: row });
  }
  console.log(`Returns: ${summary.returns} (skipped ${summary.returnsSkippedNoOriginal})`);
}

async function importLoyalty(conn: Connection, custByCode: Map<string, string>, custByPhone: Map<string, string>) {
  const rows = await selectAll(
    conn,
    `SELECT id, member_id, name, mobile, phone, point, customerid, Validity_date
     FROM loyalty`
  );
  for (const r of rows) {
    const points = Math.floor(num(r.point));
    const phone = normalizePhone(r.mobile) || normalizePhone(r.phone);
    let customerId =
      (str(r.customerid) && custByCode.get(str(r.customerid))) ||
      (phone && custByPhone.get(phone)) ||
      null;

    // Create customer from loyalty row when phone exists and CRM has no match
    if (!customerId && phone) {
      const customer = await prisma.customer.create({
        data: {
          name: str(r.name) || "Loyalty member",
          phone,
          source: "JEWEL_MASTER_LOYALTY",
          stage: "PROSPECT",
        },
      });
      customerId = customer.id;
      custByPhone.set(phone, customerId);
      summary.customers += 1;
    }
    if (!customerId) continue;

    const account = await prisma.loyaltyAccount.upsert({
      where: { customerId },
      update: {
        points,
        expiresAt: asDate(r.Validity_date),
      },
      create: {
        customerId,
        points,
        tier: "GOLD",
        expiresAt: asDate(r.Validity_date),
      },
    });
    const ledgerCount = await prisma.loyaltyLedger.count({ where: { accountId: account.id } });
    if (ledgerCount === 0 && points !== 0) {
      await prisma.loyaltyLedger.create({
        data: {
          accountId: account.id,
          points,
          reason: "JEWEL_MASTER_BALANCE",
          reference: str(r.member_id) || "NJM_IMPORT",
        },
      });
    }
    summary.loyalty += 1;
  }
  console.log(`Loyalty accounts: ${summary.loyalty}`);
}

async function importTargets(conn: Connection, staffByKey: Map<string, string>) {
  const month = new Date().toISOString().slice(0, 7);
  if (await tableExists(conn, "salesman_target")) {
    const rows = await selectAll(conn, `SELECT Month, staff, Monthly FROM salesman_target`);
    for (const r of rows) {
      const goal = num(r.Monthly);
      if (!(goal > 0)) continue;
      // staff is int in this schema — may not map; skip if unknown
      const staffKey = str(r.staff).toLowerCase();
      const userId = staffByKey.get(staffKey);
      if (!userId) continue;
      let rowMonth = month;
      const m = str(r.Month);
      if (/^\d{4}-\d{2}$/.test(m)) rowMonth = m;
      await prisma.target.upsert({
        where: { userId_month_metric: { userId, month: rowMonth, metric: "Revenue" } },
        update: { goal },
        create: { userId, month: rowMonth, metric: "Revenue", goal, achieved: 0 },
      });
      summary.targets += 1;
    }
  }

  const start = new Date(`${month}-01T00:00:00.000Z`);
  const sales = await prisma.saleImport.findMany({
    where: { isReturn: false, soldAt: { gte: start }, croUserId: { not: null } },
    select: { croUserId: true, amount: true },
  });
  const achieved = new Map<string, number>();
  for (const s of sales) {
    if (!s.croUserId) continue;
    achieved.set(s.croUserId, (achieved.get(s.croUserId) || 0) + s.amount);
  }
  for (const [userId, amt] of achieved) {
    await prisma.target.upsert({
      where: { userId_month_metric: { userId, month, metric: "Revenue" } },
      update: { achieved: amt },
      create: { userId, month, metric: "Revenue", goal: Math.max(amt, 1), achieved: amt },
    });
  }
  console.log(`Targets: ${summary.targets} goals, ${achieved.size} with achieved`);
}

async function main() {
  if (!NJM.password) {
    console.error("NJM_PASSWORD is not set. Add it to .env and re-run: npm run import:njm");
    process.exit(1);
  }

  const visitCount = await prisma.visit.count();
  if (visitCount > 0 && !process.argv.includes("--reset")) {
    console.error(
      `Refusing to wipe CRM data: ${visitCount} visit(s) exist. Re-run with --reset if you really want to delete visits, estimates, holds, bookings and feedback.`
    );
    process.exit(1);
  }

  console.log(`Connecting to ${NJM.user}@${NJM.host}:${NJM.port}/${NJM.database} (ssl off)…`);
  const conn = await mysql.createConnection({
    host: NJM.host,
    port: NJM.port,
    user: NJM.user,
    password: NJM.password,
    database: NJM.database,
    ssl: false as unknown as undefined,
  });
  await conn.query("SET NAMES utf8mb4");

  try {
    await requireTables(conn, ["customer", "stock", "sale", "sale_details", "rate", "usermaster"]);
    await inspect(conn);
    await clearCommercialData();
    await importCompany(conn);
    const rateMap = await importRates(conn);
    const staffByKey = await importStaff(conn);
    const { byCode: custByCode, byPhone: custByPhone } = await importCustomers(conn);
    await importLeads(conn, custByPhone);
    await importProducts(conn, rateMap);
    await importSales(conn, custByCode, staffByKey);
    await importReturns(conn, custByCode, staffByKey);
    await importLoyalty(conn, custByCode, custByPhone);
    await importTargets(conn, staffByKey);

    const syncedAt = new Date().toISOString();
    await prisma.setting.upsert({
      where: { key: "njmLastSyncAt" },
      update: { value: syncedAt, description: "Last successful Jewel Master bill sync" },
      create: { key: "njmLastSyncAt", value: syncedAt, description: "Last successful Jewel Master bill sync" },
    });

    console.log("\n════════ RECONCILIATION ════════");
    console.log(JSON.stringify(summary, null, 2));
    console.log(`\nImported salesman temporary password: ${STAFF_PASSWORD}`);
    console.log("Demo logins (owner/manager/…) are unchanged.");
  } finally {
    await conn.end();
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
