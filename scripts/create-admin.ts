import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient, Role } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "";
  const name = (process.env.ADMIN_NAME || "Store Owner").trim();
  const phone = (process.env.ADMIN_PHONE || "").trim() || null;

  if (!email || !email.includes("@")) {
    console.error("Set ADMIN_EMAIL to a valid email address.");
    process.exit(1);
  }
  if (password.length < 12) {
    console.error("Set ADMIN_PASSWORD to at least 12 characters.");
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.upsert({
    where: { email },
    update: { name, passwordHash, role: Role.OWNER, active: true, requires2fa: true, ...(phone ? { phone } : {}) },
    create: { name, email, passwordHash, role: Role.OWNER, active: true, requires2fa: true, phone },
  });

  console.log(`Owner account ready: ${user.email} (${user.id})`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
