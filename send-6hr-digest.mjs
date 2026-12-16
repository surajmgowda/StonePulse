// StonePulse Automatic 6-Hourly Owner Digest Runner (Supabase -> Email / Webhook)
import nodemailer from "nodemailer";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://anfagqyaytrdaffejlkf.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFuZmFncXlheXRyZGFmZmVqbGtmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczOTc4NDMsImV4cCI6MjExMjk3Mzg0M30.FTssgwCylJKMr_9a7fw6Yk0wiCtRQoUTGXs-uPgzfB0";
const SMTP_EMAIL = process.env.SMTP_EMAIL || "";
const SMTP_APP_PASSWORD = process.env.SMTP_APP_PASSWORD || "";
const GLOBAL_WEBHOOK = process.env.DIGEST_WEBHOOK_URL || "";

async function supaGet(id) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/erp_store?id=eq.${encodeURIComponent(id)}&select=payload,updated_at`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }
  });
  const rows = await res.json();
  return Array.isArray(rows) && rows[0] ? rows[0].payload : null;
}

async function logAudit(plantId, detail) {
  await fetch(`${SUPABASE_URL}/rest/v1/audit_events`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      plant_id: plantId,
      actor: "StonePulse Auto-Digest",
      event_type: "AUTO_DIGEST_SENT",
      detail,
      severity: "info"
    })
  });
}

function buildDigest(code, data) {
  const company = data.company || { name: code };
  const tickets = data.tickets || [];
  const invoices = data.invoices || [];
  const fuelLogs = data.fuelLogs || [];
  const tank = data.fuelTank || { openingDipLiters: 0, inwardTankerLiters: 0, physicalClosingDipLiters: 0 };

  const completed = tickets.filter(t => t.status === "COMPLETED");
  const openCount = tickets.filter(t => t.status === "OPEN").length;
  const totalMt = completed.reduce((s, t) => s + Number(t.netMt || 0), 0);
  const totalCft = completed.reduce((s, t) => s + Number(t.netCft || 0), 0);
  const totalRev = invoices.reduce((s, i) => s + Number(i.grandTotal || 0), 0);
  const totalGst = invoices.reduce((s, i) => s + Number(i.gstAmount || 0), 0);
  const creditRev = invoices.filter(i => i.paymentMode === "Credit").reduce((s, i) => s + Number(i.grandTotal || 0), 0);
  const dispensed = fuelLogs.reduce((s, l) => s + Number(l.liters || 0), 0);
  const bookDiesel = Number(tank.openingDipLiters || 0) + Number(tank.inwardTankerLiters || 0) - dispensed;
  const physDiesel = Number(tank.physicalClosingDipLiters || 0);
  const istNow = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

  const text = [
    `StonePulse 6-Hourly Operations Digest — ${company.name} (${code})`,
    `Time (IST): ${istNow}`,
    `--------------------------------------------------`,
    `Dispatched Tonnage : ${totalMt.toFixed(2)} MT (${Math.round(totalCft)} CFT across ${completed.length} trips)`,
    `Billed Revenue     : Rs ${Math.round(totalRev).toLocaleString("en-IN")} (GST: Rs ${Math.round(totalGst).toLocaleString("en-IN")})`,
    `Cash/UPI vs Credit : Cash/UPI Rs ${Math.round(totalRev - creditRev).toLocaleString("en-IN")} | Credit Rs ${Math.round(creditRev).toLocaleString("en-IN")}`,
    `Trucks Inside Plant: ${openCount}`,
    `Bulk Diesel Tank   : Book ${bookDiesel} L | Physical Dip ${physDiesel} L`,
    `--------------------------------------------------`,
    `Sent automatically by StonePulse ERP Cloud.`
  ].join("\n");

  return { subject: `StonePulse 6-Hr Digest: ${company.name} (${totalMt.toFixed(1)} MT | Rs ${Math.round(totalRev).toLocaleString("en-IN")})`, text };
}

async function run() {
  const reg = await supaGet("__super_admin_registry__");
  const activeCrushers = (reg && Array.isArray(reg.crushers)) ? reg.crushers.filter(c => c.active) : [];
  if (!activeCrushers.length) {
    console.log("No active crushers in registry.");
    return;
  }

  let transporter = null;
  if (SMTP_EMAIL && SMTP_APP_PASSWORD) {
    transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: SMTP_EMAIL, pass: SMTP_APP_PASSWORD }
    });
  }

  for (const c of activeCrushers) {
    const plantId = "crusher-" + c.code.toLowerCase();
    const data = await supaGet(plantId);
    if (!data) continue;
    const settings = data.settings || {};
    if (settings.autoDigestEnabled === false) continue;

    const { subject, text } = buildDigest(c.code, data);
    const deliveries = [];

    if (transporter && settings.ownerEmail) {
      await transporter.sendMail({ from: SMTP_EMAIL, to: settings.ownerEmail, subject, text });
      deliveries.push(`Email -> ${settings.ownerEmail}`);
    }

    const webhookUrl = settings.digestWebhookUrl || GLOBAL_WEBHOOK;
    if (webhookUrl) {
      await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ crusherCode: c.code, subject, message: text, whatsapp: settings.ownerWhatsapp || "" })
      });
      deliveries.push("Webhook");
    }

    if (deliveries.length) {
      await logAudit(plantId, `Auto 6-hr digest delivered (${deliveries.join(", ")}).`);
      console.log(`Delivered digest for ${c.code}: ${deliveries.join(", ")}`);
    } else {
      console.log(`Skipped ${c.code}: configure Owner Email + GitHub SMTP secrets or Webhook URL.`);
    }
  }
}

run().catch(err => { console.error(err); process.exit(1); });
