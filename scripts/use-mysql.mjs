// Switches prisma/schema.prisma between SQLite and MySQL: `node scripts/use-mysql.mjs mysql|sqlite`.
// Prisma cannot read the provider from env, and MySQL needs @db.Text on long text columns
// (its default VARCHAR(191) is too short) while SQLite rejects that attribute.
import { readFileSync, writeFileSync } from "node:fs";

const target = process.argv[2];
if (target !== "mysql" && target !== "sqlite") {
  console.error("Usage: node scripts/use-mysql.mjs mysql|sqlite");
  process.exit(1);
}

const LONG_TEXT = new Set([
  "itemsJson", "body", "metadata", "segmentJson", "featuredJson", "notes", "festivalsJson", "comment", "ownerComment",
  "productIds", "purpose", "scopeJson", "description", "imageUrl", "paymentUrl", "qrPayload", "reason", "cancelReason", "task", "title", "label", "value",
]);

const path = "prisma/schema.prisma";
const lines = readFileSync(path, "utf8").split(/\r?\n/);
let inDatasource = false;
const out = lines.map((line) => {
  if (/^datasource\s/.test(line)) inDatasource = true;
  if (inDatasource && /^\s*provider\s*=/.test(line)) {
    inDatasource = false;
    return line.replace(/"(sqlite|mysql)"/, `"${target}"`);
  }
  const field = line.match(/^(\s+)(\w+)(\s+)String(\??)(.*)$/);
  if (!field || !LONG_TEXT.has(field[2])) return line;
  const rest = field[5].replace(/\s*@db\.Text/, "");
  return `${field[1]}${field[2]}${field[3]}String${field[4]}${target === "mysql" ? `${rest} @db.Text` : rest}`.replace(/\s+$/, "");
});
writeFileSync(path, out.join("\n"));
console.log(`prisma/schema.prisma now targets ${target}. Set DATABASE_URL accordingly, then run: npx prisma db push && npm run prisma:seed`);
