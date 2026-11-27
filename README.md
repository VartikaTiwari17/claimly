# Claimly

**Receipt to reimbursement, powered by Claude. No AI inside the app.**

Claimly is an expense-claim tracker for small teams. An employee gives Claude a photo of a receipt, Claude reads it and sends the claim to Claimly over MCP. A manager then reviews, edits and approves it in the web dashboard or from a one-tap link.

**Live app:** https://claimly-18nk.onrender.com/

## The idea

Claude can read a receipt, but it forgets everything when the chat ends. It cannot store claims, ask a manager for approval or export a report. Claimly does that part.

| Claude does (paid by the user's own Claude plan) | Claimly does (only hosting cost) |
|---|---|
| Reads the receipt photo | Stores every claim in Postgres |
| Extracts vendor, amount, date, category | Dashboard to edit and approve |
| Calls the MCP tools | Public manager approval link |
| Answers questions about the claims | CSV export |

There are no OpenAI, Anthropic or other AI keys anywhere in this repo. The app pays nothing for AI.

## How it works

```
Receipt photo -> Claude -> (MCP tool call) -> Claimly -> Dashboard / approval link -> CSV
```

1. The user uploads a receipt in Claude and asks for a claim.
2. Claude extracts the details and calls `create_claim`.
3. Claimly saves it as `pending` and returns a dashboard link and a manager approval link.
4. The manager edits the claim in the dashboard or approves it from the link, no login needed.
5. Finance exports everything as CSV.

## MCP tools

| Tool | What it does |
|---|---|
| `create_claim` | Creates a claim (employee, vendor, amount, currency, date, category, notes) |
| `list_claims` | Lists claims, optionally filtered by status |
| `update_claim` | Edits fields or changes status (pending, approved, rejected) |
| `get_summary` | Totals by status and by category |

The MCP endpoint is `POST /mcp?key=<MCP_KEY>` using Streamable HTTP in stateless mode.

## Routes

| Route | Access | Purpose |
|---|---|---|
| `/` | Basic auth | Dashboard: edit, save, change status |
| `/api/claims` | Basic auth | JSON list of claims |
| `/api/export.csv` | Basic auth | CSV export |
| `/a/:token` | Public (random token) | Manager approve / reject page |
| `/mcp?key=...` | Secret key | MCP server for Claude |

## Tech stack

- Node.js, Express
- `@modelcontextprotocol/sdk` (Streamable HTTP)
- Postgres (Neon), `pg`
- `zod` for tool input validation
- Hosted on Render

## Connect it to Claude

Works on the Free plan too (one custom connector allowed).

1. Open claude.ai, go to Settings, then Connectors, then **Add custom connector**.
2. Name: `Claimly`
3. URL: `https://<your-app>/mcp?key=<MCP_KEY>` (leave the OAuth fields empty).
4. Click Add.
5. In a new chat, click `+`, then Connectors, and turn Claimly on.
6. Upload a receipt and type: `Create an expense claim from this receipt. Employee: Rahul Sharma.`
7. Open the dashboard, edit the claim, then open the approval link and approve it.

Other prompts to try: `Show all pending claims`, `Give me a summary of all claims`.

Note: on a free host the first request after inactivity can take 30 to 50 seconds.

## Run locally

Requirements: Node.js 18+ and a Postgres database (a free Neon project works).

```bash
git clone https://github.com/<your-username>/claimly.git
cd claimly
npm install
```

Set the environment variables, then start the server.

macOS / Linux:
```bash
export DATABASE_URL="postgresql://user:password@host/dbname?sslmode=require"
export MCP_KEY="a-long-random-secret"
export DASH_USER="admin"
export DASH_PASS="choose-a-password"
npm start
```

Windows (CMD):
```cmd
set "DATABASE_URL=postgresql://user:password@host/dbname?sslmode=require"
set MCP_KEY=a-long-random-secret
set DASH_USER=admin
set DASH_PASS=choose-a-password
npm start
```

Open http://localhost:3000. The `claims` table is created automatically on first start.

To use it with Claude, deploy it publicly first (Claude connects from Anthropic's servers, so `localhost` will not work).

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | Postgres connection string |
| `MCP_KEY` | Yes | Secret key in the MCP URL |
| `DASH_USER` | No | Dashboard username (default `admin`) |
| `DASH_PASS` | No | Dashboard password (default `demo123`, change it) |
| `PORT` | No | Port (default `3000`) |

## Security notes

This is a first version built in 24 hours. For production I would:

- Replace the key in the URL with OAuth for the MCP endpoint
- Replace basic auth with real user accounts and per-company data separation
- Add expiry and one-time use for approval tokens
- Store receipt images and add audit logs

## Business model

- **Cost to run:** hosting only, roughly 50 to 100 INR per customer per month. No AI cost.
- **Price:** 499 INR per team per month.
- **First 100 customers:** startup founders and finance teams on LinkedIn, plus referrals from CAs and accountants.
- **Roadmap:** Tally and Zoho Books export, spend policy limits, email reminders, multi-company support.

## Author

Vartika Tiwari, CSE student. Built for the Volopay Product and Tech assignment.
