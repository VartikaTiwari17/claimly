import express from "express";
import pg from "pg";
import crypto from "crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const { DATABASE_URL, MCP_KEY, DASH_USER = "admin", DASH_PASS = "demo123", PORT = 3000 } = process.env;
if (!DATABASE_URL || !MCP_KEY) throw new Error("Set DATABASE_URL and MCP_KEY env vars");

const pool = new pg.Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } });
await pool.query(`create table if not exists claims(
  id serial primary key, employee text, vendor text, amount numeric, currency text default 'INR',
  date text, category text, notes text, status text default 'pending',
  token text, created_at timestamptz default now())`);

const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "1mb" }));
const baseUrl = (req) => `${req.protocol}://${req.get("host")}`;

/* ---------- MCP (Claude yahan se connect hota hai) ---------- */
const out = (o) => ({ content: [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o, null, 2) }] });

function buildServer(base) {
  const s = new McpServer({ name: "claimly", version: "1.0.0" });

  s.tool("create_claim",
    "Create an expense claim from a receipt. Extract vendor, amount, date (YYYY-MM-DD), category from the receipt yourself.",
    { employee: z.string(), vendor: z.string(), amount: z.number(), currency: z.string().default("INR"),
      date: z.string(), category: z.string().describe("Travel, Food, Software, Office, Other"), notes: z.string().optional() },
    async (a) => {
      const token = crypto.randomBytes(12).toString("hex");
      const r = await pool.query(
        `insert into claims(employee,vendor,amount,currency,date,category,notes,token) values($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [a.employee, a.vendor, a.amount, a.currency, a.date, a.category, a.notes || "", token]);
      return out({ id: r.rows[0].id, status: "pending", dashboard: base + "/", manager_approval_link: `${base}/a/${token}` });
    });

  s.tool("list_claims", "List claims, optionally filtered by status (pending/approved/rejected).",
    { status: z.string().optional() },
    async ({ status }) => {
      const r = status ? await pool.query("select id,employee,vendor,amount,currency,date,category,status from claims where status=$1 order by id desc", [status])
                       : await pool.query("select id,employee,vendor,amount,currency,date,category,status from claims order by id desc");
      return out(r.rows);
    });

  s.tool("update_claim", "Update fields of a claim by id.",
    { id: z.number(), vendor: z.string().optional(), amount: z.number().optional(), date: z.string().optional(),
      category: z.string().optional(), notes: z.string().optional(), status: z.enum(["pending", "approved", "rejected"]).optional() },
    async ({ id, ...f }) => {
      const keys = Object.keys(f).filter((k) => f[k] !== undefined);
      if (!keys.length) return out("Nothing to update");
      const set = keys.map((k, i) => `${k}=$${i + 2}`).join(",");
      await pool.query(`update claims set ${set} where id=$1`, [id, ...keys.map((k) => f[k])]);
      return out(`Claim ${id} updated`);
    });

  s.tool("get_summary", "Totals by status and by category.", {},
    async () => {
      const a = await pool.query("select status, count(*)::int n, coalesce(sum(amount),0)::float total from claims group by status");
      const b = await pool.query("select category, count(*)::int n, coalesce(sum(amount),0)::float total from claims group by category");
      return out({ by_status: a.rows, by_category: b.rows });
    });
  return s;
}

app.post("/mcp", async (req, res) => {
  if (req.query.key !== MCP_KEY) return res.status(401).json({ error: "bad key" });
  const server = buildServer(baseUrl(req));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.get("/mcp", (_, res) => res.status(405).json({ error: "POST only" }));

/* ---------- Dashboard (login: DASH_USER / DASH_PASS) ---------- */
const auth = (req, res, next) => {
  const [u, p] = Buffer.from((req.headers.authorization || "").split(" ")[1] || "", "base64").toString().split(":");
  if (u === DASH_USER && p === DASH_PASS) return next();
  res.set("WWW-Authenticate", 'Basic realm="Claimly"').status(401).send("Login required");
};

app.get("/api/claims", auth, async (_, res) => res.json((await pool.query("select * from claims order by id desc")).rows));
app.patch("/api/claims/:id", auth, async (req, res) => {
  const allowed = ["employee", "vendor", "amount", "date", "category", "notes", "status"];
  const keys = Object.keys(req.body).filter((k) => allowed.includes(k));
  if (!keys.length) return res.json({ ok: true });
  await pool.query(`update claims set ${keys.map((k, i) => `${k}=$${i + 2}`).join(",")} where id=$1`, [req.params.id, ...keys.map((k) => req.body[k])]);
  res.json({ ok: true });
});
app.get("/api/export.csv", auth, async (_, res) => {
  const rows = (await pool.query("select id,employee,vendor,amount,currency,date,category,status from claims order by id")).rows;
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  res.type("text/csv").send(["id,employee,vendor,amount,currency,date,category,status", ...rows.map((r) => Object.values(r).map(esc).join(","))].join("\n"));
});

app.get("/", auth, (_, res) => res.type("html").send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<title>Claimly</title>
<style>body{font-family:system-ui;margin:24px;background:#f6f7fb}h1{margin:0 0 4px}table{width:100%;border-collapse:collapse;background:#fff}
td,th{padding:8px;border-bottom:1px solid #eee;font-size:14px}input,select{width:100%;padding:6px;border:1px solid #ddd;border-radius:6px}
button{padding:6px 10px;border:0;border-radius:6px;background:#4f46e5;color:#fff;cursor:pointer}.ok{background:#16a34a}.no{background:#dc2626}
.wrap{overflow-x:auto}.pill{padding:2px 8px;border-radius:99px;font-size:12px}</style>
<h1>Claimly</h1><p>Claude se banaye gaye claims. Edit karo, approve/reject karo. <a href="/api/export.csv">CSV export</a></p>
<div class=wrap><table><thead><tr><th>#<th>Employee<th>Vendor<th>Amount<th>Date<th>Category<th>Status<th></thead><tbody id=b></tbody></table></div>
<script>
const F=["employee","vendor","amount","date","category"];
async function load(){const r=await (await fetch("/api/claims")).json();const b=document.getElementById("b");b.innerHTML="";
for(const c of r){const tr=document.createElement("tr");tr.insertCell().textContent=c.id;const inp={};
for(const f of F){const i=document.createElement("input");i.value=c[f]??"";inp[f]=i;tr.insertCell().appendChild(i)}
const sel=document.createElement("select");for(const s of ["pending","approved","rejected"]){const o=new Option(s,s);sel.add(o)}sel.value=c.status;tr.insertCell().appendChild(sel);
const bt=document.createElement("button");bt.textContent="Save";bt.onclick=async()=>{const body={status:sel.value};for(const f of F)body[f]=inp[f].value;
await fetch("/api/claims/"+c.id,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});bt.textContent="Saved ✓";setTimeout(()=>bt.textContent="Save",1200)};
tr.insertCell().appendChild(bt);b.appendChild(tr)}}
load();setInterval(()=>{if(!document.activeElement||document.activeElement.tagName==="BODY")load()},5000);
</script>`));

/* ---------- Public manager approval link (bina login ke) ---------- */
const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
app.get("/a/:token", async (req, res) => {
  const c = (await pool.query("select * from claims where token=$1", [req.params.token])).rows[0];
  if (!c) return res.status(404).send("Not found");
  res.type("html").send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Approve claim</title>
<body style="font-family:system-ui;max-width:420px;margin:40px auto;padding:0 16px">
<h2>Claim #${c.id}</h2><p><b>${h(c.employee)}</b> — ${h(c.vendor)}<br>${h(c.currency)} ${h(c.amount)} · ${h(c.category)} · ${h(c.date)}</p>
<p>Status: <b>${h(c.status)}</b></p>
<form method=post action="/a/${c.token}/approved" style="display:inline"><button style="padding:10px 18px;background:#16a34a;color:#fff;border:0;border-radius:8px">Approve</button></form>
<form method=post action="/a/${c.token}/rejected" style="display:inline"><button style="padding:10px 18px;background:#dc2626;color:#fff;border:0;border-radius:8px">Reject</button></form></body>`);
});
app.post("/a/:token/:decision", async (req, res) => {
  if (!["approved", "rejected"].includes(req.params.decision)) return res.sendStatus(400);
  await pool.query("update claims set status=$1 where token=$2", [req.params.decision, req.params.token]);
  res.redirect("/a/" + req.params.token);
});

app.listen(PORT, () => console.log("Claimly running on", PORT));