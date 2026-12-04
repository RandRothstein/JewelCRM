"""Generate the JewelCRM client workflow Word document."""
from datetime import date
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

OUT = Path(r"c:\Users\Rand Rothstein\Downloads\JewelCRM — Client Application Guide.docx")
OUT_ALT = Path(r"c:\Users\Rand Rothstein\OneDrive\Desktop\Work_Projects\JewelCRM\JewelCRM — Client Application Guide.docx")

doc = Document()

# Page margins
for section in doc.sections:
    section.top_margin = Inches(0.85)
    section.bottom_margin = Inches(0.85)
    section.left_margin = Inches(0.95)
    section.right_margin = Inches(0.95)

style = doc.styles["Normal"]
style.font.name = "Calibri"
style.font.size = Pt(11)
style._element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")

GOLD = RGBColor(0x8B, 0x62, 0x1F)
CHARCOAL = RGBColor(0x29, 0x27, 0x24)


def set_heading_color(paragraph, color=GOLD):
    for run in paragraph.runs:
        run.font.color.rgb = color


def h1(text):
    p = doc.add_heading(text, level=1)
    set_heading_color(p)
    return p


def h2(text):
    p = doc.add_heading(text, level=2)
    set_heading_color(p)
    return p


def h3(text):
    p = doc.add_heading(text, level=3)
    set_heading_color(p, CHARCOAL)
    return p


def p(text):
    return doc.add_paragraph(text)


def bullet(text, level=0):
    return doc.add_paragraph(text, style="List Bullet" if level == 0 else "List Bullet 2")


def numbered(text):
    return doc.add_paragraph(text, style="List Number")


def button_table(rows):
    """rows: list of (Button, What it does)"""
    table = doc.add_table(rows=1 + len(rows), cols=2)
    table.style = "Table Grid"
    hdr = table.rows[0].cells
    hdr[0].text = "Button / control"
    hdr[1].text = "What it does"
    for i, (a, b) in enumerate(rows, start=1):
        table.rows[i].cells[0].text = a
        table.rows[i].cells[1].text = b
    return table


def role_table(rows):
    table = doc.add_table(rows=1 + len(rows), cols=2)
    table.style = "Table Grid"
    table.rows[0].cells[0].text = "Role"
    table.rows[0].cells[1].text = "Screens they can open"
    for i, (a, b) in enumerate(rows, start=1):
        table.rows[i].cells[0].text = a
        table.rows[i].cells[1].text = b


# ── Cover ────────────────────────────────────────────────────────────
t = doc.add_paragraph()
t.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = t.add_run("JewelCRM")
r.bold = True
r.font.size = Pt(32)
r.font.color.rgb = GOLD

st = doc.add_paragraph()
st.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = st.add_run("Jewellery CRM + ERM")
r.font.size = Pt(18)
r.font.color.rgb = CHARCOAL

st2 = doc.add_paragraph()
st2.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = st2.add_run("Complete Client Application Guide")
r.font.size = Pt(14)
r.italic = True

meta = doc.add_paragraph()
meta.alignment = WD_ALIGN_PARAGRAPH.CENTER
meta.add_run(
    f"Workflows · Screens · Buttons · Customer journeys\n"
    f"Prepared for client review · {date.today().strftime('%d %B %Y')}"
)

p(
    "This document describes the JewelCRM application as built today: what the product does, "
    "how staff and customers use it, what every screen and button does, and how the main "
    "business flows connect. GST billing remains in Jewel Master; JewelCRM links visits, "
    "customers, marketing and loyalty to those bills."
)

# ── 1. Product overview ─────────────────────────────────────────────
h1("1. Product overview")
p(
    "JewelCRM is a browser application (also installable like a phone app on a tablet or PC) "
    "for a jewellery showroom. Staff use it on the floor; customers never install anything. "
    "Customers interact through WhatsApp and a personal online store link."
)
h3("What JewelCRM owns")
bullet("Showroom check-in, CRO assignment, pieces shown and estimates")
bullet("Customer profiles, lifecycle stages and timelines")
bullet("Product catalog with live gold-rate pricing")
bullet("WhatsApp campaigns, follow-ups, holds and bookings")
bullet("Loyalty points and coupons")
bullet("Feedback / NPS and owner alerts")
bullet("Staff shifts, targets, stock checks and reports")
h3("What Jewel Master still owns")
bullet("GST invoices and formal billing")
bullet("Bills are brought into JewelCRM by Excel import or by entering a bill number against an estimate")
h3("Out of current scope (later stage)")
bullet("Gold savings / chit schemes")
bullet("Automated voice feedback calls")
bullet("AI-written campaign copy")
bullet("Multi-branch operations, payroll, karigar / manufacturing, old-gold testing")
bullet("Public Play Store / App Store customer apps")

# ── 2. Roles ─────────────────────────────────────────────────────────
h1("2. Who uses the app (roles)")
p(
    "Every user has a role. The left menu only shows screens they are allowed to open, "
    "and typing a forbidden URL redirects them. Demo accounts are below for review."
)
role_table(
    [
        ("Owner", "Everything: Overview, Showroom, Customers, Catalog, Sales, Campaigns, Stock, Shifts, Targets, Holds, Bookings, Loyalty, Feedback, Reports, Settings"),
        ("Manager", "Same as Owner except Campaigns (marketing)"),
        ("Greeter", "Overview, Showroom, Customers, Bookings, Settings (own security only)"),
        ("Sales CRO", "Overview, Showroom, Customers, Catalog, Sales, Holds, Bookings, Targets, Loyalty, Feedback, Settings (own security)"),
        ("Marketing CRO", "Overview, Customers, Catalog, Campaigns, Reports, Settings (own security)"),
        ("Support", "Full operational access for THIMAX support"),
    ]
)
h3("Demo sign-in (for client review)")
bullet("Owner — owner@jewelcrm.local / Owner@123 (needs a one-time code)")
bullet("Manager — manager@jewelcrm.local / Manager@123 (needs a one-time code)")
bullet("Greeter — greeter@jewelcrm.local / Greeter@123")
bullet("Sales CRO — sales@jewelcrm.local / Sales@123")
bullet("Marketing CRO — marketing@jewelcrm.local / Marketing@123")
p(
    "Owner and Manager always use a second step: an authenticator-app code if set up under "
    "Settings → Security, otherwise a one-time code sent to their phone on WhatsApp "
    "(in demo/mock mode the code is also printed in the server console)."
)

# ── 3. Shared chrome ────────────────────────────────────────────────
h1("3. Shared screen elements (every signed-in page)")
button_table(
    [
        ("Left menu items", "Open that screen. Only items allowed for the signed-in role appear."),
        ("Sign out", "Ends the session, clears cached showroom data on this device."),
        ("Notifications (bell)", "Opens recent staff alerts (new shift, booking request, unhappy feedback, stock mismatch). A number badge shows unread count."),
        ("Mark all read", "Clears the unread badge for every notification."),
        ("Offline banner", "Appears when the network drops. Showroom actions are saved on the tablet and sync when the connection returns."),
        ("Sync now", "Replays queued offline showroom actions immediately."),
    ]
)

# ── 4. Login ─────────────────────────────────────────────────────────
h1("4. Sign in")
h3("Workflow")
numbered("Open the app URL (or the installed JewelCRM shortcut).")
numbered("Enter email and password.")
numbered("Tap Continue.")
numbered("If the account needs a second step, enter the 6-digit code and tap Verify code.")
numbered("You land on Overview (dashboard).")
button_table(
    [
        ("Continue", "Checks the password. If a second step is required, shows the code field; otherwise signs you in."),
        ("Verify code", "Completes sign-in with the authenticator or WhatsApp one-time code."),
        ("Email / Password fields", "Demo values are pre-filled for the Owner account during review."),
    ]
)

# ── 5. Overview ──────────────────────────────────────────────────────
h1("5. Overview (dashboard)")
p("Home screen for Owner / Manager pulse: sales, alerts and who is on the floor.")
button_table(
    [
        ("Today's net sales / This month / Last month", "Sales recorded in JewelCRM, minus returns."),
        ("Customers", "Total customer records."),
        ("Unhappy / bridal feedback", "Count waiting for owner review. Open Feedback from the list."),
        ("OTP access requests", "Staff waiting for elevated access to restricted customer data."),
        ("Stock mismatches", "Opens Stock. Counts that need manager approval."),
        ("Visit requests to confirm", "Opens Bookings. Requests from WhatsApp or the online store."),
        ("Monthly bill", "Opens Settings → Monthly costs."),
        ("Manage shifts →", "Opens Shifts."),
        ("Showroom", "Opens the live floor screen."),
        ("Open visits list", "Customers currently being helped."),
    ]
)

# ── 6. Showroom ──────────────────────────────────────────────────────
h1("6. Showroom floor")
p(
    "The greeter and sales desk live here. This screen works offline: if Wi‑Fi drops, "
    "check-ins and visit updates are saved on the device and sync when the connection returns."
)
h3("End-to-end visit workflow")
numbered("Greeter enters Name, Phone, optional reason, optional WhatsApp consent, optional CRO assignment.")
numbered("Tap Start visit. The customer is created or matched by phone. A CRO is auto-assigned to the least-busy sales person on shift if none was chosen.")
numbered("Sales CRO adds products the customer viewed (Add product).")
numbered("Tap Create estimate (optional staff discount ₹ or offer code — not both). A customer store link is generated.")
numbered("If the customer buys, end the visit with outcome BOUGHT, then record the Jewel Master bill on Sales.")
numbered("Otherwise end with ESTIMATE, BROWSE or LEFT.")
button_table(
    [
        ("Name / Phone", "Required. Phone is the unique customer key (+91 is added for 10-digit Indian numbers)."),
        ("Assign CRO", "Pick a sales person, or leave Auto-assign (least busy)."),
        ("Reason for visit", "Free text (wedding, gifting, repair…)."),
        ("WhatsApp consent", "If ticked, the customer is opted in for WhatsApp and a consent record is stored."),
        ("Start visit", "Opens the visit. Rejected if this customer already has an open visit. Offline: saved as Waiting to sync."),
        ("Select a product… + Add product", "Adds a piece to Pieces viewed for this visit."),
        ("Staff discount ₹", "Manual discount on the estimate (staff capped at 3% unless Owner/Manager)."),
        ("or offer code", "Applies a personal or campaign offer instead of a staff discount. One offer per estimate."),
        ("Create estimate", "Prices pieces at today's gold rate, creates the estimate and a private customer link."),
        ("Customer link", "Opens the customer's personal store page in a new tab."),
        ("Outcome… + End visit", "Closes the visit as BOUGHT, ESTIMATE, BROWSE or LEFT."),
    ]
)
h3("Pricing on an estimate")
p("price = weight × current purity rate + making + stones − discount. Products with a fixed price override use that price instead.")

# ── 7. Customers ─────────────────────────────────────────────────────
h1("7. Customers")
h3("Customer list")
button_table(
    [
        ("+ Add customer", "Opens a form to create a customer by name and phone."),
        ("Save", "Creates the customer (phone must be unique)."),
        ("Stage chips (All, LEAD, PROSPECT…)", "Filters the list by lifecycle stage."),
        ("Search", "Matches name, phone or email."),
        ("Customer name row", "Opens the full profile."),
    ]
)
h3("Customer stages (automatic)")
bullet("LEAD — no WhatsApp consent (e.g. event list)")
bullet("PROSPECT — opted in, no deep interest yet")
bullet("INTERESTED — viewed pieces or has holds")
bullet("ESTIMATED — has an estimate")
bullet("CUSTOMER — one purchase")
bullet("REPEAT — two or more purchases")
bullet("LAPSED — was a buyer, inactive for the configured days (default 180)")
h3("Customer profile")
button_table(
    [
        ("Export customer data (JSON)", "Downloads a full JSON export. Owner / Manager / Support, or a session elevated with OTP. Every export is audit-logged."),
        ("Simulate WhatsApp reply buttons (HOLD, BOOK, 9, 4, STOP, START)", "Runs the real WhatsApp bot without Meta — for demos and training."),
        ("Type a customer message… + Send", "Sends a free-text reply through the same bot."),
        ("Timeline", "Chronological visits, estimates, holds, WhatsApp messages, replies, bills, bookings and feedback."),
    ]
)

# ── 8. Catalog ───────────────────────────────────────────────────────
h1("8. Catalogue")
button_table(
    [
        ("Import XLSX", "Uploads a spreadsheet of products (sku, name, category, weight, purity, making, stones, stock)."),
        ("+ Add product", "Shows the manual add form."),
        ("Save product", "Creates the product with live price from the current gold rate."),
        ("Search", "Filters by name, SKU or category."),
        ("Slow mover badge", "Shown when a piece has been in stock longer than the configured days (default 120)."),
    ]
)

# ── 9. Sales ─────────────────────────────────────────────────────────
h1("9. Sales & returns")
p(
    "Bills stay in Jewel Master. Recording them here updates spend, stage, CRO target, stock, "
    "loyalty points, holds, estimates and campaign results in one step."
)
h3("Workflow after a sale on the floor")
numbered("Close the showroom visit with outcome BOUGHT (optional but recommended).")
numbered("On Sales, choose the open estimate, enter the Jewel Master bill number, optional coupon code.")
numbered("Tap Record bill.")
h3("Buttons")
button_table(
    [
        ("Open estimate", "Lists open estimates for this user (Sales CRO sees their own)."),
        ("Jewel Master bill no", "Unique bill reference. Re-entering the same number is rejected."),
        ("Billed amount ₹", "Optional; defaults to the estimate total."),
        ("Coupon used", "Optional coupon code used on the bill."),
        ("Record bill", "Applies the sale pipeline to this estimate."),
        ("Import (XLSX)", "Bulk import from Jewel Master. Columns: billNo, amount, phone, croEmail, category, sku, weightGrams, makingCharge, stoneValue, couponCode, soldAt. Returns: isReturn=1 and returnOf."),
        ("Record sale", "Manual bill without an estimate (Owner / Manager / Support)."),
        ("Record return", "Claws back the CRO's target for this month and reverses loyalty points in proportion."),
    ]
)

# ── 10. Campaigns ────────────────────────────────────────────────────
h1("10. Campaign studio")
p("WhatsApp marketing to opted-in customers only. Recently messaged customers (default 7 days) are skipped.")
button_table(
    [
        ("Campaign name / Template type / Goal", "Draft metadata. Template types: Festive, Bridal, New arrival, Winback, Birthday, Custom."),
        ("Message", "Body text. Placeholders: {name}, {link}, {code}."),
        ("Segment by stage", "Limit the audience; leave empty for all opted-in customers."),
        ("Attach an offer code", "Creates a campaign offer (max 8% by default). One offer per estimate; never stacked with personal offers."),
        ("Create campaign", "Saves a DRAFT campaign."),
        ("Send mock WhatsApp / Send WhatsApp", "Sends to the audience. Practice mode routes every message to a staff phone. Low WhatsApp quality rating pauses or caps sends."),
        ("Send remaining", "Appears when a previous send was throttled by quality limits."),
        ("Results tiles", "Sent, Read, Holds, Visits, Payments, Sales within 14 days, Cost."),
    ]
)
h3("Attribution")
p(
    "If a customer who received a campaign message places a hold, books a visit, pays, or buys "
    "within 14 days, that action is credited to the campaign."
)

# ── 11. Stock ────────────────────────────────────────────────────────
h1("11. Stock check")
button_table(
    [
        ("Select rack", "Choose which display rack to count."),
        ("Scan rack (RFID)", "Runs a mock RFID scan (or waits for a real reader when connected)."),
        ("Count manually", "Shows a checklist of expected stock; staff enter counted quantities."),
        ("Submit count", "Records mismatches for manager approval."),
        ("Approve & adjust", "Owner / Manager only. Updates the product stock quantity to the counted value."),
    ]
)

# ── 12. Shifts & targets ─────────────────────────────────────────────
h1("12. Shifts")
button_table(
    [
        ("User / Rack / Task / Start / End", "Plan who covers which counter."),
        ("Create shift", "Saves the shift and notifies the staff member (in-app + WhatsApp). Rejected if it overlaps another shift for the same person."),
        ("Delete (per row)", "Removes a planned shift."),
    ]
)
h1("13. Targets & incentives")
p(
    "Shows monthly revenue goals, progress bars and incentive tiers. Achieved amount rises when "
    "bills are recorded and falls when returns are recorded this month. Sales CRO only sees their own targets."
)

# ── 13. Holds ────────────────────────────────────────────────────────
h1("14. Product holds")
p(
    "Reserve a piece for 24 hours at a locked gold rate and price. Maximum 2 active holds per "
    "customer (configurable). Pieces above the deposit threshold need a deposit payment."
)
button_table(
    [
        ("Customer / Product / Notes", "Who and what to reserve."),
        ("Create 24h hold", "Locks rate and price, marks the product unavailable, may create a deposit payment link."),
        ("Extend", "Adds another hold period (up to 3× the base hours in total)."),
        ("Cancel", "Releases the piece. Deposit policy (refundable / keep) is noted."),
        ("Deposit paid badge", "Shows when the deposit payment has been confirmed by the payment gateway."),
    ]
)

# ── 14. Bookings ─────────────────────────────────────────────────────
h1("15. Bookings")
p("Private viewings. Requests can come from staff, WhatsApp (reply BOOK) or the online store.")
button_table(
    [
        ("Create booking", "Staff creates a confirmed booking."),
        ("Confirm (on REQUESTED)", "Sets the final time, messages the customer, notifies the assigned CRO."),
        ("Decline", "Cancels a WhatsApp / store request."),
        ("Complete / No-show / Cancel", "Close a confirmed booking."),
    ]
)
p("Automatic reminders: the day before, and again about one hour before the visit.")

# ── 15. Loyalty ──────────────────────────────────────────────────────
h1("16. Loyalty")
p(
    "Points are earned automatically when a bill is recorded (from gold weight, making and stone value). "
    "They can only reduce making charges (default up to 50%)."
)
button_table(
    [
        ("Redeem coupon", "Applies an ACTIVE coupon to a Jewel Master bill's making charge. Coupons are single use."),
        ("Redeem points", "Spends points against making on a bill."),
        ("Issue (coupon value)", "Creates a goodwill coupon with a QR code (values above ₹50,000 need the Owner)."),
        ("Coupon code link", "Opens the QR code for the counter to scan / show."),
        ("Close", "Closes the QR popup."),
    ]
)

# ── 16. Feedback ─────────────────────────────────────────────────────
h1("17. Feedback & NPS")
p(
    "After a visit ends, the system can WhatsApp the customer asking for a score from 0 to 10. "
    "Their reply is stored automatically. Scores of 6 or less, and bridal feedback, alert the Owner."
)
button_table(
    [
        ("Submit", "Records feedback taken in person or by phone."),
        ("Acknowledge", "CRO marks that they have seen the feedback."),
        ("Save comment", "Owner / Manager adds a review note."),
    ]
)

# ── 17. Reports ──────────────────────────────────────────────────────
h1("18. Reports & insights")
bullet("Net sales, last 30 days, bill count, returns")
bullet("Sales by category, CRO and month")
bullet("Campaign performance (sent, read, holds, visits, payments, sales in 14 days, cost)")
bullet("Coupons vs billing for a chosen day (flags coupons used on bills that were never imported)")
bullet("Slow movers and value tied up")
bullet("NPS score and average store / staff / collection ratings")
bullet("Customers by stage and estimates by status")

# ── 18. Settings ─────────────────────────────────────────────────────
h1("19. Settings")
h3("Security (every role)")
button_table(
    [
        ("Set up authenticator app", "Shows a QR code for Google Authenticator / Microsoft Authenticator / Authy."),
        ("Turn on", "Enables app-based codes after you enter a valid 6-digit code from the app."),
        ("Turn off", "Removes the authenticator; sign-in codes go back to WhatsApp."),
    ]
)
h3("Managers / Owners also see")
button_table(
    [
        ("Monthly costs →", "Opens the monthly cost tracker (WhatsApp message costs appear here automatically)."),
        ("Run background jobs now", "Sends due follow-ups, reminders, NPS requests; expires holds, points and coupons; marks lapsed customers."),
        ("Record rate", "Enters today's gold rate (₹ per gram) for a purity."),
        ("Save (on a business rule)", "Updates a rule immediately (hold hours, loyalty rates, practice mode, quality thresholds, and more)."),
        ("Add cost / Delete", "Manual cost lines on the Monthly costs page."),
    ]
)
h3("Practice mode")
p(
    "While practiceMode is true, every WhatsApp message is sent to a staff phone, never to a "
    "real customer. Turn it off only when a live WhatsApp provider is connected."
)

# ── 19. Public store ─────────────────────────────────────────────────
h1("20. Customer online store (no login)")
p(
    "Customers open a private link from an estimate or a campaign message. Demo links after seeding: "
    "/store/demo (anonymous catalogue) and /store/ananya-estimate (named estimate)."
)
button_table(
    [
        ("Name / Phone / WhatsApp updates OK", "Required for anonymous visitors before hold or book."),
        ("Hold for 24 hours", "Reserves that piece at today's locked price. May show a Pay deposit link."),
        ("Pay deposit", "Opens the payment link (mock page in demo; Razorpay when live)."),
        ("Request visit", "Creates a booking request for staff to confirm."),
        ("Date / piece / note", "Preferred visit time, optional piece of interest, free-text note."),
    ]
)

# ── 20. WhatsApp bot ─────────────────────────────────────────────────
h1("21. Customer WhatsApp replies (bot)")
p("Customers text the business WhatsApp number. The bot understands:")
button_table(
    [
        ("HOLD", "Holds the piece from their latest estimate (or tells them to pick one on the store link)."),
        ("BOOK", "Creates a visit request; staff confirm the time on Bookings."),
        ("STOP", "Opts out of WhatsApp; consent is recorded."),
        ("START", "Opts back in."),
        ("0–10", "After an NPS request, stores feedback. Low scores alert the Owner."),
        ("Anything else", "Replies with a short menu and their personal store link."),
    ]
)

# ── 21. Background jobs ──────────────────────────────────────────────
h1("22. Background jobs (automatic)")
bullet("Day-2 estimate follow-up (WhatsApp reminder with Hold / Book)")
bullet("Day-5 personal offer (coded discount, valid 3 days)")
bullet("Hold reminders and expiry")
bullet("Booking reminders (day before and shortly before)")
bullet("NPS request a few hours after a visit ends")
bullet("Upcoming shift notices")
bullet("Expiry of loyalty points and coupons")
bullet("Mark inactive buyers as LAPSED")
p("Run automatically when JOBS_ENABLED=true, from a scheduler, or with Run background jobs now in Settings.")

# ── 22. End-to-end journeys ──────────────────────────────────────────
h1("23. Complete business journeys")
h3("A. Walk-in who buys")
numbered("Greeter: Start visit with WhatsApp consent.")
numbered("CRO: Add products → Create estimate → share Customer link if needed.")
numbered("Customer buys in store. CRO: End visit → BOUGHT.")
numbered("On Sales: Record bill against the estimate (Jewel Master bill number).")
numbered("System updates spend, stage, target, stock, points and campaign credit.")
numbered("Later: NPS WhatsApp; customer replies with a score.")
h3("B. Walk-in who needs time")
numbered("Create estimate → customer receives day-2 and day-5 WhatsApp follow-ups.")
numbered("Customer replies HOLD (24h lock) or BOOK (visit request).")
numbered("Or opens the store link, holds a piece and pays the deposit if required.")
h3("C. Marketing campaign")
numbered("Marketing CRO creates a campaign, optional offer code, stage segment.")
numbered("Send WhatsApp (practice mode for dry runs).")
numbered("Holds, bookings, payments and sales within 14 days appear on the campaign results.")
h3("D. Return")
numbered("On Sales: Record return against the original bill.")
numbered("CRO target for this month is reduced; loyalty points are reversed in proportion.")

# ── 23. Integrations ─────────────────────────────────────────────────
h1("24. Live connections (when credentials are ready)")
bullet("WhatsApp — Meta WhatsApp Cloud API (mock by default)")
bullet("Payments — Razorpay Payment Links (mock confirm page by default)")
bullet("RFID — reader posts scan batches to the app (mock scan by default)")
bullet("Database — SQLite for local demo; MySQL available for production")
p(
    "A screenshot is never enough to mark a payment paid. Only the payment provider's signed "
    "confirmation (or the demo mock pay page) does that."
)

# ── 24. Glossary ─────────────────────────────────────────────────────
h1("25. Glossary")
bullet("CRO — Customer Relationship Officer (sales associate)")
bullet("ERM — Engagement / experience operations around the customer journey")
bullet("Hold — 24-hour reservation at a locked price")
bullet("NPS — Net Promoter Score (0–10 likelihood to recommend)")
bullet("Practice mode — messages only go to staff phones")
bullet("Jewel Master — existing GST billing / ERP system")

# ── Closing ──────────────────────────────────────────────────────────
h1("26. Summary for client sign-off")
p(
    "JewelCRM covers the go-live CRM + ERM scope: showroom operations, customer lifecycle, "
    "catalogue and gold pricing, campaigns, WhatsApp and personal store, holds and bookings, "
    "loyalty, feedback, stock checks, shifts, targets, reports and role-based security. "
    "GST invoicing stays in Jewel Master. Live WhatsApp, Razorpay and RFID switch on with "
    "credentials; until then the app runs safely in practice / mock mode for training and review."
)
p("Document generated from the JewelCRM application for client review.")

OUT.parent.mkdir(parents=True, exist_ok=True)
doc.save(OUT)
doc.save(OUT_ALT)
print(OUT)
print(OUT_ALT)
