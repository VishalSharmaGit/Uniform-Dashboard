# Uniform Flow System (GitHub Pages + Supabase)

Same screens as the Apps Script app: **Client Report**, **Dispatched List**, **Dashboard**.

```
Google Sheets ──(Apps Script, every minute)──► Supabase Postgres ──(Realtime)──► web app on GitHub Pages
      ▲                                                │
      └────── FMS: remaining qty + timestamp ◄── create_dispatch() writes a queue, sync pastes it into FMS
```

| Part | Where |
|---|---|
| Static site (your original UI, unchanged logic) | `web/` |
| Tables, RLS, `create_dispatch()` RPC, PDF bucket, realtime | `supabase/migrations/001_schema.sql` |
| Optional edge functions (`image-proxy`, `whatsapp-cloud`) | `supabase/functions/` |
| Sheet → Supabase sync + FMS write-back | `sheet-sync/Sync.gs` |

## Setup (about 20 minutes)

1. **Supabase**: create a project, open *SQL Editor*, run `supabase/migrations/001_schema.sql`.
2. **Who may log in**: in the SQL editor, e.g.
   `insert into allowed_domains values ('mycompany.com');` and/or `insert into allowed_users values ('a@gmail.com');`
   (both tables empty = any Google account can log in. Don't leave it that way.)
3. **Google login**: Google Cloud Console > OAuth client (Web). Redirect URI = `https://<project>.supabase.co/auth/v1/callback`.
   Supabase > Authentication > Providers > Google: paste client ID/secret.
   Supabase > Authentication > URL Configuration: Site URL = your GitHub Pages URL.
   For e-mail, enable the *Gmail API* and add scope `gmail.send` to the consent screen (for private Drive images also `drive.readonly`).
4. **Sync script**: new standalone project at script.google.com. Paste `sheet-sync/Sync.gs` and `sheet-sync/appsscript.json`
   (Project Settings > show manifest). Set Script properties `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` (service_role key, never commit it).
   Run `setup()` once and authorize. It now runs every minute. The owner account needs edit access to both spreadsheets.
5. **GitHub**: push this repo, *Settings > Pages > Source: GitHub Actions*, then *Settings > Secrets and variables > Actions > Variables*:
   `SUPABASE_URL`, `SUPABASE_ANON_KEY` (anon/public key only). Push to `main` deploys.
6. **Optional edge functions** (`npm i -g supabase`, `supabase link --project-ref <ref>`):
   ```
   supabase functions deploy image-proxy          # images inside PDFs
   supabase secrets set WA_TOKEN=... WA_PHONE_ID=...
   supabase functions deploy whatsapp-cloud       # only if you want automatic WhatsApp delivery
   ```

## Optional features (`web/config.js` > `FEATURES`)
- `email`: sends from the user's own Gmail via the Gmail API (needs the `gmail.send` permission; if the Google token has expired the user signs out/in once).
- `whatsapp`: wa.me click-to-chat link. `whatsappCloud`: real delivery via the edge function.
- `imageProxy`: set `false` if you don't need photos in PDFs (then only CORS-enabled image URLs load).
Set any to `false` and the buttons disappear. Nothing else depends on them.

## How "real time" works
- Sync runs every minute and only uploads chunks whose content changed. After each change `sheet_meta.synced_at` updates, the browser receives it
  through Supabase Realtime (30 s polling as fallback), drops its cache and refreshes the open Dashboard / Dispatch list.
- **Create dispatch** (with "Yes, update FMS"): one database transaction validates the quantities, queues the new
  Remaining Qty (and the timestamp when it reaches 0) and stores the PDF. The sync pastes them into FMS (columns CN and BO, from row 7) within ~1 minute.
  Until that happens the pending quantity is subtracted, so a second dispatch can't over-draw. Rejected rows (UN Code missing/duplicated) are logged in `fms_writeback.error`.

## Behaviour changes you should know about
- **31/12/1899 dates** from blank formulas are now treated as blank (the old code counted them as completed steps). Time-only cells also become blank.
- **Fully dispatched orders**: the old code treated `Remaining = 0` as "use original qty", which let a finished UN Code be dispatched again.
  Now `0` with a timestamp in FMS means fully dispatched (0 available).
- The dispatch PDF is generated in the browser (jsPDF) and stored in the private `dispatch-pdfs` bucket (links are signed for 1 hour) instead of Drive.
- Report filtering and the Dashboard maths run in the browser on the synced rows (same code as before). Fine for tens of thousands of rows.
- The sync script is a standalone project, so it can't be seen from the site, but keep the repo private if the sheet IDs in it are sensitive.

## Order to be Issued / Pending tab
- Source: sheet `Order to be Issued/ Pending` (same spreadsheet as FMS). Synced as key `pending`; the tab shows only the 16 requested columns, with search, client / category / status / delivery-date filters, sorting and paging.
- The *Prefilled Link* cell is synced as the real URL (from the hyperlink in the cell) and shown as an **Open form** link.
- If the sheet is renamed, change `sheet:` for the `pending` entry in `sheet-sync/Sync.gs`.

## Theme
`web/css/theme-glass.css` is loaded after `style.css` and only changes colours, radii, shadows and backgrounds. Delete its `<link>` in `index.html` to go back to the old look.

## v3 additions
- **Left sidebar menu** with all tabs; content is sized to the screen (no sideways scrolling on the page).
- **All Orders** (`Form responses 1`) and **Update FMS** (`DB_Format`) tabs: read-only, newest first, searchable filters, paging, sortable columns.
- **Uniform IMS** tab: stock register moved from Apps Script into Supabase (`supabase/migrations/002_ims.sql`).
  1. Run `002_ims.sql` in the SQL editor.
  2. Paste the new `sheet-sync/Sync.gs` into the sync project, run `migrateIms()` once (copies old Sheet1 rows, safe to re-run), then run `syncAll`.
  3. In the Uniform IMS tab click **Import lists** and follow the on-screen steps to bring over the old dropdown lists.
- Client Report: **Select all** in every checkbox filter, and **Download Excel** next to Download PDF.
- Dashboard and Order-to-be-Issued filters are searchable; the Pending tab filters include **(Blank)**.

## v5 additions
- Menu / header controls are icon-only: a cross in the menu closes it, a menu icon in the top bar reopens it, a chevron hides / shows the header.
- **Update FMS** shows only the rows whose *Final Doer Email* matches the signed-in e-mail (`supabase/migrations/003_my_tasks.sql`, enforced in the database). Nobody matching: "No task assigned to You."
- **Fabric Issue / Purchase** tab (sheet `Fabric issue /Purchase`): 13 columns, only rows where *Fabric Available Date* is empty; the *Update Status* link is a Google Form link.
- Optional instant **Sync now** on Refresh: set Script property `SYNC_WEBHOOK_KEY`, deploy `sheet-sync` as a web app (execute as you, access Anyone), then put the URL and key in `web/config.js` (`SYNC_URL`, `SYNC_KEY`).

## v7: Fabric update inside the app (replaces the v6 Google Form flow)
- The Fabric tab has an **Update** button per order: Fabric / Item Available, Fabric Purchase or Item Purchase (days > 0 required for the two purchase options).
- Saved by the database function `fabric_update()` (`supabase/migrations/004_fabric_actions.sql`): First Action Date is set once, Current Status / Expected Total Days are overwritten each time, Fabric Available Date is set the first time "Available" is submitted. Every submission is kept in `fabric_log`.
- The table shows the change instantly (and for everyone, via realtime); `sheet-sync/Sync.gs` pastes plain values into columns O:R of the sheet (no formulas).
- One-time clean-up in `sheet-sync/FabricSetup.gs`: `migrateFabricResponses()`, `removeFabricFormulas()` (only if you ran the old setup), then `removeFabricForm()`.
