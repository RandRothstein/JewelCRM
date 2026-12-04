# JewelCRM AWS EC2 Deployment Runbook

Production deployment using a single Ubuntu 24.04 EC2 instance, Docker Compose, Caddy (automatic Let's Encrypt HTTPS), and MySQL 8 (AWS RDS or local Docker volume).

## 1. AWS Prerequisites

1. **EC2 Instance**: Ubuntu 24.04 LTS (`t3.small` or `t3.medium`, 30 GB gp3 EBS), attached to an **Elastic IP**.
2. **Security Group**:
   - Inbound `443/tcp` from `0.0.0.0/0` (HTTPS app + Meta WhatsApp & Razorpay webhooks)
   - Inbound `80/tcp` from `0.0.0.0/0` (Let's Encrypt ACME challenge + HTTP→HTTPS redirect)
   - Inbound `22/tcp` from your admin IP only (or use AWS SSM Session Manager)
3. **DNS**: Create an `A` record (e.g., `crm.yourdomain.com`) pointing to the EC2 Elastic IP.
4. **Database**:
   - Recommended: **AWS RDS MySQL 8.4** in the same VPC with automated daily snapshots.
   - Or run MySQL on EC2 using `--profile local-db` in `docker-compose.prod.yml`.

## 2. Install Docker on EC2

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker
```

## 3. Configure `.env.production`

Clone the repo on EC2 and create `.env.production` (chmod `600`):

```env
DOMAIN=crm.yourdomain.com
APP_URL=https://crm.yourdomain.com
NODE_ENV=production

# MySQL 8 (RDS or local container)
DATABASE_URL="mysql://jewelcrm:STRONG_DB_PASSWORD@<rds-endpoint-or-mysql>:3306/jewelcrm"

# Required secrets (min 32 random chars: `openssl rand -hex 32`)
JWT_SECRET=""
TOTP_ENCRYPTION_KEY=""
CRON_SECRET=""

# Meta WhatsApp Cloud API
WHATSAPP_PROVIDER=meta
WA_TOKEN=""
WA_PHONE_NUMBER_ID=""
WA_TEMPLATE_NAME=""
WA_TEMPLATE_LANG=en
WA_VERIFY_TOKEN=""
WA_APP_SECRET=""

# Razorpay Payment Links API
PAYMENT_PROVIDER=razorpay
RAZORPAY_KEY_ID=""
RAZORPAY_KEY_SECRET=""
RAZORPAY_WEBHOOK_SECRET=""

# RFID reader (optional)
RFID_PROVIDER=reader
RFID_INGEST_KEY=""
```

## 4. Build & Start

With AWS RDS:
```bash
DOMAIN=crm.yourdomain.com docker compose -f docker-compose.prod.yml up -d --build
```

With local MySQL on EC2:
```bash
DOMAIN=crm.yourdomain.com docker compose -f docker-compose.prod.yml --profile local-db up -d --build
```

Verify health:
```bash
curl -sf https://crm.yourdomain.com/api/health
```

## 5. Create the Initial Owner Account

Do **not** run `prisma/seed.ts` in production. Create the Owner login with a strong password:
```bash
docker compose -f docker-compose.prod.yml exec -e ADMIN_EMAIL=owner@yourdomain.com -e ADMIN_PASSWORD='YourStrongPassword123!' -e ADMIN_PHONE=+91XXXXXXXXXX app npx tsx scripts/create-admin.ts
```

## 6. Register Live Webhooks

- **Meta WhatsApp Developer Portal**:
  - Callback URL: `https://crm.yourdomain.com/api/whatsapp/webhook`
  - Verify Token: value of `WA_VERIFY_TOKEN`
  - Subscribe to: `messages`, `phone_number_quality_update`
  - Once verified, open **Settings** in JewelCRM and turn **Practice mode** off.
- **Razorpay Dashboard → Webhooks**:
  - Webhook URL: `https://crm.yourdomain.com/api/payments/webhook`
  - Secret: value of `RAZORPAY_WEBHOOK_SECRET`
  - Events: `payment_link.paid`, `payment_link.expired`, `payment_link.cancelled`

## 7. Background Jobs & Backups (EC2 Crontab)

```bash
crontab -e
```

Add:
```cron
# Run JewelCRM follow-ups, hold expiry, NPS & booking reminders every 15 minutes
*/15 * * * * curl -sf -X POST -H "x-cron-secret: YOUR_CRON_SECRET" https://crm.yourdomain.com/api/jobs/followups >/dev/null 2>&1
```

If using `--profile local-db`, add a daily `mysqldump` uploaded to S3 (`aws s3 cp`). If using AWS RDS, enable automated daily snapshots (7–30 day retention).

## 8. Updating & Rollback

```bash
git pull
DOMAIN=crm.yourdomain.com docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml logs -f app
```
