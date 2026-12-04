import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";

export type NjmBill = {
  billNo: string;
  soldAt: Date;
  amount: number;
  cancelled: boolean;
  status: string;
  customerCode: string | null;
  customerName: string | null;
  customerPhone: string | null;
  staff: string | null;
  category: string | null;
  productSkus: string[];
  weightGrams: number;
  makingCharge: number;
  stoneValue: number;
};

export type NjmReturn = {
  externalRef: string;
  returnOfRef: string;
  amount: number;
  soldAt: Date;
  customerCode: string | null;
  staff: string | null;
  productSku: string | null;
};

export class JewelMasterUnreachableError extends Error {
  readonly status = 503;
  constructor(message = "Jewel Master database is unreachable", cause?: unknown) {
    super(message);
    this.name = "JewelMasterUnreachableError";
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}

export function isNjmUnreachableError(err: unknown): err is JewelMasterUnreachableError {
  return err instanceof JewelMasterUnreachableError;
}

export function str(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  return String(v).trim();
}

export function num(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = Number(String(v).replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function asDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  // Jewel Master often stores dob as varchar
  const raw = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}$/.test(raw)) {
    const parts = raw.split(/[\/\-]/);
    const [a, b, c] = parts;
    const year = c.length === 2 ? `20${c}` : c;
    const d = new Date(`${year}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function normalizePhone(raw: unknown): string {
  const s = String(raw ?? "").trim().replace(/[\s-]/g, "");
  if (!s) return "";
  const digits = s.replace(/\D/g, "");
  if (!digits || digits.replace(/0/g, "") === "") return "";
  if (s.startsWith("+") && digits.length >= 10) return `+${digits}`;
  if (/^\d{10}$/.test(digits)) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (digits.length >= 10) return `+${digits}`;
  return "";
}

function njmConfig() {
  return {
    host: process.env.NJM_HOST || "172.20.10.2",
    port: Number(process.env.NJM_PORT || 3306),
    user: process.env.NJM_USER || "root",
    password: process.env.NJM_PASSWORD || "",
    database: process.env.NJM_DATABASE || "njm",
  };
}

export function njmConfigured(): boolean {
  const cfg = njmConfig();
  return Boolean(cfg.host && cfg.password && cfg.database);
}

const globalForNjm = globalThis as unknown as { njmPool?: Pool };

function getPool(): Pool {
  if (!njmConfigured()) {
    throw new JewelMasterUnreachableError("Jewel Master is not configured (NJM_PASSWORD missing)");
  }
  if (!globalForNjm.njmPool) {
    const cfg = njmConfig();
    globalForNjm.njmPool = mysql.createPool({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      waitForConnections: true,
      connectionLimit: 5,
      connectTimeout: 5000,
      charset: "utf8mb4",
      ssl: false as unknown as undefined,
    });
  }
  return globalForNjm.njmPool;
}

type AnyRow = Record<string, unknown>;

async function queryRows(sql: string, params: unknown[] = []): Promise<AnyRow[]> {
  try {
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>(sql, params);
    return rows as AnyRow[];
  } catch (err) {
    if (err instanceof JewelMasterUnreachableError) throw err;
    const code = (err as { code?: string })?.code || "";
    const msg = (err as Error)?.message || "Connection failed";
    if (
      [
        "ECONNREFUSED",
        "ETIMEDOUT",
        "ENOTFOUND",
        "EHOSTUNREACH",
        "ENETUNREACH",
        "ECONNRESET",
        "PROTOCOL_CONNECTION_LOST",
        "ER_ACCESS_DENIED_ERROR",
        "ER_BAD_DB_ERROR",
      ].includes(code) ||
      /timeout|connect|refused|unreachable/i.test(msg)
    ) {
      throw new JewelMasterUnreachableError(`Jewel Master database is unreachable (${code || msg})`, err);
    }
    throw err;
  }
}

async function tableExists(table: string): Promise<boolean> {
  const cfg = njmConfig();
  const rows = await queryRows(
    `SELECT 1 AS ok FROM information_schema.tables WHERE table_schema = ? AND table_name = ? LIMIT 1`,
    [cfg.database, table]
  );
  return rows.length > 0;
}

function sqlDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function mapBill(
  h: AnyRow,
  lines: AnyRow[],
  customer: AnyRow | undefined,
  itemNames: Map<string, string>
): NjmBill {
  const billNo = str(h.billno);
  const status = str(h.status).toUpperCase();
  const cancelled = ["C", "X", "N"].includes(status);

  let weightGrams = 0;
  let makingCharge = 0;
  let stoneValue = 0;
  let lineAmount = 0;
  let category: string | null = null;
  const skuSet = new Set<string>();

  for (const line of lines) {
    weightGrams += num(line.gross);
    makingCharge += Math.max(0, num(line.mc));
    stoneValue += Math.max(0, num(line.beedsval));
    lineAmount += num(line.ivalue) || num(line.sub_amount);
    const sku = str(line.stock);
    if (sku) skuSet.add(sku);
    if (!category && str(line.itemtype)) {
      category = itemNames.get(str(line.itemtype)) || null;
    }
  }

  let amount = num(h.grandtotal);
  if (!(amount > 0)) amount = num(h.subtotal);
  if (!(amount > 0)) amount = lineAmount;

  const customerCode = str(h.customer) || null;
  const customerName = customer ? str(customer.name) || null : null;
  const customerPhone = customer
    ? normalizePhone(customer.mobileno) || normalizePhone(customer.phone) || null
    : null;

  return {
    billNo,
    soldAt: asDate(h.billdate) || new Date(),
    amount,
    cancelled,
    status,
    customerCode,
    customerName,
    customerPhone,
    staff: str(h.staff) || null,
    category,
    productSkus: [...skuSet],
    weightGrams,
    makingCharge: makingCharge || Math.max(0, num(h.mc)),
    stoneValue: stoneValue || Math.max(0, num(h.beedsval)),
  };
}

export async function fetchBill(billNo: string): Promise<NjmBill | null> {
  const ref = billNo.trim();
  if (!ref) return null;

  const headers = await queryRows(
    `SELECT billno, billdate, customer, staff, grandtotal, subtotal, mc, beedsval, status
     FROM sale
     WHERE billno = ?
     LIMIT 1`,
    [ref]
  );
  if (!headers.length) return null;
  const h = headers[0];

  const [lines, itemTypes, custRows] = await Promise.all([
    queryRows(
      `SELECT billno, stock, gross, mc, beedsval, ivalue, sub_amount, itemtype
       FROM sale_details
       WHERE billno = ?`,
      [ref]
    ),
    queryRows(`SELECT id, name FROM itemtype`),
    str(h.customer)
      ? queryRows(`SELECT id, name, phone, mobileno FROM customer WHERE id = ? LIMIT 1`, [str(h.customer)])
      : Promise.resolve([]),
  ]);

  const itemNames = new Map<string, string>();
  for (const it of itemTypes) itemNames.set(str(it.id), str(it.name));

  return mapBill(h, lines, custRows[0], itemNames);
}

export async function fetchBillsSince(since: Date): Promise<NjmBill[]> {
  const sinceStr = sqlDate(since);
  const headers = await queryRows(
    `SELECT billno, billdate, customer, staff, grandtotal, subtotal, mc, beedsval, status
     FROM sale
     WHERE billdate >= ?
     ORDER BY billdate ASC`,
    [sinceStr]
  );
  if (!headers.length) return [];

  const billNos = headers.map((h) => str(h.billno)).filter(Boolean);
  const custCodes = [...new Set(headers.map((h) => str(h.customer)).filter(Boolean))];

  const [details, itemTypes, custRows] = await Promise.all([
    billNos.length
      ? queryRows(
          `SELECT billno, stock, gross, mc, beedsval, ivalue, sub_amount, itemtype
           FROM sale_details
           WHERE billno IN (?)`,
          [billNos]
        )
      : Promise.resolve([]),
    queryRows(`SELECT id, name FROM itemtype`),
    custCodes.length
      ? queryRows(`SELECT id, name, phone, mobileno FROM customer WHERE id IN (?)`, [custCodes])
      : Promise.resolve([]),
  ]);

  const itemNames = new Map<string, string>();
  for (const it of itemTypes) itemNames.set(str(it.id), str(it.name));

  const detByBill = new Map<string, AnyRow[]>();
  for (const d of details) {
    const b = str(d.billno);
    if (!b) continue;
    const list = detByBill.get(b) || [];
    list.push(d);
    detByBill.set(b, list);
  }

  const custByCode = new Map<string, AnyRow>();
  for (const c of custRows) custByCode.set(str(c.id), c);

  const bills: NjmBill[] = [];
  for (const h of headers) {
    const billNo = str(h.billno);
    if (!billNo) continue;
    const mapped = mapBill(h, detByBill.get(billNo) || [], custByCode.get(str(h.customer)), itemNames);
    if (mapped.cancelled || !(mapped.amount > 0)) continue;
    bills.push(mapped);
  }
  return bills;
}

export async function fetchReturnsSince(since: Date): Promise<NjmReturn[]> {
  if (!(await tableExists("salesreturn"))) return [];
  const sinceStr = sqlDate(since);
  const rows = await queryRows(
    `SELECT id, billno, billdate, returndate, customerid, staff, amount, recno, tagnos
     FROM salesreturn
     WHERE COALESCE(returndate, billdate) >= ?
     ORDER BY COALESCE(returndate, billdate) ASC`,
    [sinceStr]
  );

  const results: NjmReturn[] = [];
  for (const r of rows) {
    const returnOfRef = str(r.billno);
    const ref = str(r.recno) || str(r.id);
    if (!returnOfRef || !ref) continue;
    results.push({
      externalRef: `RET-${ref}`,
      returnOfRef,
      amount: num(r.amount),
      soldAt: asDate(r.returndate) || asDate(r.billdate) || new Date(),
      customerCode: str(r.customerid) || null,
      staff: str(r.staff) || null,
      productSku: str(r.tagnos).split(/[,;\s]/)[0] || null,
    });
  }
  return results;
}
