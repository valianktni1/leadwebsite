# Ivory Digital — Lead website demos

A self-hosted demo library for TrueNAS. Upload static websites in a password-protected studio and share each company’s own URL.

- Public address: `https://websites.ivorydigital.uk`
- Management dashboard: `https://websites.ivorydigital.uk/admin`
- Example demo: `https://websites.ivorydigital.uk/willow-and-stone/`
- TrueNAS application source: `/mnt/apps/leadwebsite`
- Persistent account/mail configuration: `/mnt/apps/leadwebsite/config`
- Persistent demo files: `/mnt/photographers_data/leadwebsitedemos`
- Dockge stack: `leadwebsites`, supplied in `leadwebsites.yaml`
- Published port: **30065**, forwarding to container port **3000**

The company URL without a trailing slash redirects to the slash version so relative images, scripts and styles work correctly. Demos are public to anyone who has or guesses their URL. The public homepage does not list companies; the collection and upload APIs require admin authentication. Search engines are asked not to index the app or demos.

## Deploy on TrueNAS using Dockge

1. The supplied Compose file builds directly from the public [valianktni1/leadwebsite](https://github.com/valianktni1/leadwebsite) repository. No local source checkout or source-folder mount inside Dockge is required. `/mnt/apps/leadwebsite` remains the location for persistent app configuration. Git build contexts are supported by the [Compose build specification](https://docs.docker.com/reference/compose-file/build/#context).
2. Create `/mnt/photographers_data/leadwebsitedemos` and `/mnt/apps/leadwebsite/config`. The config folder holds the admin password hash, SMTP settings and mail encryption key; it must stay outside the public demos dataset.
3. The container runs as UID/GID **1000:1000**. Grant that identity read, write and traverse access to both the demos dataset and config folder using your TrueNAS permissions/ACL settings. The application source only needs to be readable for the Docker build. Do not make the datasets world-writable.
4. In Dockge, create the stack **leadwebsites** and paste `leadwebsites.yaml` into its Compose editor. Remove the old `ADMIN_USER` / `ADMIN_PASSWORD` variables if upgrading. No admin credentials are set in Compose now.
5. Build and deploy. Docker downloads the source from GitHub and installs the pinned dependencies automatically. The TrueNAS Docker host needs access to GitHub, the container registry and the npm registry during the build. The optional Compose Bake performance notice can be ignored. If the repository becomes private, the build will need Git authentication or a locally accessible checkout instead.
6. Check `http://TRUENAS-LAN-IP:30065/healthz`, then configure the HTTPS reverse proxy below. Open `https://websites.ivorydigital.uk/admin` immediately and create your admin account before sharing the domain. The first person completing setup becomes the single admin; setup closes permanently once that account exists. There are no default credentials.
7. Choose your email and a password of 12–128 characters. You are signed in immediately. Existing accounts survive restarts and rebuilds. In HTTPS deployments session cookies require HTTPS; the raw LAN HTTP address is for the health check, not normal sign-in.

Compose CLI alternative on TrueNAS:

```sh
cd /mnt/apps
git clone https://github.com/valianktni1/leadwebsite.git leadwebsite
cd /mnt/apps/leadwebsite
docker compose -f leadwebsites.yaml up -d --build
```

If the source directory already exists, update that checkout instead of cloning over it. Do not replace or remove its ignored `config` folder.

## Nginx reverse proxy and DNS

Point DNS for `websites.ivorydigital.uk` at the address used by your existing reverse proxy. Create an Nginx Proxy Manager proxy host:

| Setting | Value |
| --- | --- |
| Domain | `websites.ivorydigital.uk` |
| Scheme | `http` |
| Forward hostname/IP | Your TrueNAS LAN IP |
| Forward port | `30065` |
| SSL | Valid certificate for `websites.ivorydigital.uk` |
| Force SSL | Enabled |

The hostname and forwarded port above are the upstream destination; there is no need to open 30065 directly to the internet. The proxy must preserve the path and forward ordinary cookie headers. Sign-in now uses an HttpOnly, SameSite=Strict session cookie. Websockets are not required. Add this in the proxy host’s Advanced configuration to allow uploads:

```nginx
client_max_body_size 75m;
proxy_read_timeout 120s;
```

For plain Nginx, adapt this location inside your existing HTTPS server block:

```nginx
server_name websites.ivorydigital.uk;
client_max_body_size 75m;

location / {
    proxy_pass http://TRUENAS-LAN-IP:30065;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 120s;
}
```

## UK lead finder

The admin dashboard now has **Demo collection**, **Find UK leads** and **Saved leads** tabs. Search 363 sectors across 17 groups, enter a UK town/city/postcode, choose 10/25/50/100 businesses and set a per-search Apify maximum charge (US $0.25–$5 in the UI). Search results have business names, addresses, listed phone numbers, website and Maps links, ratings/review counts where supplied, a check timestamp and website review evidence. Only records whose source country is GB/UK are retained; closed businesses and duplicate place IDs are excluded. Results are scoped by the provider's location search; manually confirm each address before outreach.

**Search settings** accepts an existing Apify token and stores it encrypted in the private config folder. **Check connection** only checks account access; it does not start a paid search. A server-side `APIFY_TOKEN` environment variable is also supported, with the saved encrypted token taking precedence. The app cannot extract a token from the ChatGPT connector: the TrueNAS app needs its own access to that same token.

Selecting **Find UK businesses** starts a paid [Compass Google Maps Scraper](https://apify.com/compass/crawler-google-places) run through the [Apify API](https://docs.apify.com/api/v2/actors-runs-post). The app submits `maxTotalChargeUsd`, a five-minute provider timeout, one search term and a business count limit. Reviews, image extraction, AI competitor analysis and person enrichment are disabled. Business website contact extraction is enabled within the same spending cap. Website/closed-place filters are applied locally after discovery to avoid adding provider filter events. The budget can limit how many results are returned. No searches run on page load, no automatic retries create replacement paid runs, and only one search runs at a time. The run ID links to the Apify console. Searches interrupted by an app restart are marked interrupted instead of restarted; a provider run can continue until its own timeout/cap. Check its linked run before starting another paid search.

The app checks public homepage HTML on TrueNAS after discovery, with bounded downloads/timeouts and DNS/IP checks that block private network targets and redirects. It reports:

- **No listed website:** the source listed no website; a separate unlisted website may still exist.
- **Social / directory only:** the supplied link is a recognised social profile or directory.
- **Website needs review:** multiple basic issues, such as missing mobile viewport declarations, HTTP-only delivery or legacy HTML, warrant a manual look.
- **Manual check / unavailable:** dynamic pages, access controls or connection failures prevent a reliable check. These are never labelled old just because they failed.

An old copyright year alone is not enough to flag a website. These are prospecting signals, not confirmed build dates or a complete design/SEO audit. Images and JavaScript rendering are not assessed. No OpenAI API key or AI service is required.

Save prospects to a shortlist, add notes and mark them New, Contacted, Demo created or Not suitable. Export saved leads as CSV; formula-like values are escaped. Up to 20 searches and 2,000 saved leads persist in private `config/leads.json`. All lead endpoints require the admin session. Data is not put in the public demo dataset. Searching/saving does not email or contact any business.

### Reuse the token from Highleads

The importer first checks the known Highleads container environment, then `/mnt/apps/dockge/data/highleads/compose.yaml` and its adjacent `.env`. It recognises APIFY_TOKEN, APIFY_API_TOKEN, APIFY_API_KEY and APIFY_KEY. The supplied one-time migration script copies **only the Apify token** to a mode-0600 import file owned by UID 1000, without printing the token or altering Highleads. It will not overwrite an existing pending import. The new app consumes that file on its next Search settings read/search, encrypts it using the private key and removes the plaintext import file.

After rebuilding the app, download and run the script **on TrueNAS** (the public demo share must not be used to transfer credentials):

```sh
curl -fsSL https://raw.githubusercontent.com/valianktni1/leadwebsite/main/scripts/import-apify-token.py -o /tmp/leadwebsite-import-apify.py
sudo python3 /tmp/leadwebsite-import-apify.py
```

Then open **Find UK leads → Search settings → Check connection**. If the script cannot find the existing token, it stops without changes; you can instead enter your existing token directly in Search settings. Never paste it into chat or commit it to GitHub. Back up `settings.json`, `mail.key` and `leads.json` together as private configuration.

## SMTP settings and sending emails

Inside the dashboard, open **Email settings**. Enter your sender name/email, SMTP host, port, encryption, SMTP username and password. Select **STARTTLS** (normally port 587) or **SSL/TLS** (normally port 465). TLS and certificate checks are required; plaintext SMTP is not supported. Some providers require an app password rather than your normal mailbox password. These transport settings follow the [Nodemailer SMTP documentation](https://nodemailer.com/smtp).

Save, then select **Send me a test email** to send to your admin account's email address. Saving does not contact the mail server or send an email. The test is a real delivery attempt, and a successful result means the mail server accepted it; check your inbox/spam folder for final delivery. The saved password never returns to the browser. Leave it blank to retain it; if you change the SMTP host or username, enter the password again.

Each demo has **Send by email**. Enter one recipient, review/edit the subject and message, and click **Send email**. The composer displays your saved sender address. The app sets the visible From, Reply-To and SMTP envelope sender to that address, using the same settings snapshot as the authenticated SMTP connection. SMTP providers can still apply their own return-path policies. The app includes that demo's public URL below the message. Nothing is sent automatically. Your SMTP provider's sending limits, sender verification and network access from TrueNAS still apply.

Send confirmations show the sender, SMTP server and message ID. Test messages include the configured sender and server, and all messages have an `X-Ivory-Digital-App: leadwebsite` header for tracing. These report what the app submitted; they do not claim that the receiving mailbox accepted SPF/DKIM/DMARC or placed the message in the inbox. The provider adds DKIM signatures using its own configured keys; the app does not generate or change your DNS records.

With `smtp.hostinger.com`, the studio also files a copy in the authenticated mailbox's Sent folder after SMTP accepts the message. It uses the saved mailbox login over TLS on `imap.hostinger.com:993`. The confirmation reports whether filing succeeded. If the copy is unconfirmed, check Hostinger's outbound delivery log before sending again. This applies to new messages after the update.

SMTP passwords use AES-256-GCM encryption with the key in `config/mail.key`. The admin password uses salted scrypt hashing. Back up the entire private config folder securely, including both `settings.json` and `mail.key`. Access to both files permits decrypting the SMTP password, so restrict filesystem permissions. Never commit this folder or put it in the public dataset. Session tokens live in memory, expire after 12 hours, and are invalidated on app restart. **Sign out** revokes the current session. Sign-in/setup requests are rate-limited.

## The two included website demos

The existing **Alder & Ash** kitchen and **Vale** plumbing demos, with all local images, styles and scripts, are bundled in `seed-demos`. On startup the app copies missing folders to the mounted demos dataset:

- `/mnt/photographers_data/leadwebsitedemos/alder-and-ash` serves `https://websites.ivorydigital.uk/alder-and-ash/`.
- `/mnt/photographers_data/leadwebsitedemos/vale-plumbing` serves `https://websites.ivorydigital.uk/vale-plumbing/`.

Existing folders are always left untouched, so local edits are preserved. Both appear in the dashboard after deployment. Their original enquiry forms remain browser-only demonstrations; outreach email delivery is managed from the studio. Removing a bundled demo from the dataset while leaving it in `seed-demos` makes it return on the next restart; remove its seed folder from the app source too if you no longer want it. Imagery attribution is in `DEMO-ASSETS.md`.

## Add and share demos

Open `/admin` and sign in with the email and password you chose during first-run setup. Select **Add a demo**, enter a company name, choose its URL slug, and select either an HTML file or an entire website folder. Folder upload preserves subfolders and removes the outer folder name. Choose files is suitable for a single HTML file or files all in the same directory. Publish, then use **View demo** or **Copy link**. Up to 1,000 files / 50 MB per upload. Existing slugs cannot be overwritten through the dashboard.

You can also copy a demo directly onto TrueNAS:

```text
/mnt/photographers_data/leadwebsitedemos/
  willow-and-stone/
    index.html
    about.html
    assets/
      style.css
      photo.webp
  another-company/
    index.html
```

This immediately serves `https://websites.ivorydigital.uk/willow-and-stone/` without restarting anything. Manually copied folders appear in the dashboard using their folder name; uploads also save the company name and date in a hidden `.demo.json` file. Do not place private files or secrets in a public demo directory. Hidden files and symlinks outside a demo's own folder are blocked.

Use relative links (`./assets/style.css`, `./about.html`), because `/assets/style.css` points to the host’s root rather than the company folder. Static HTML/CSS/JS websites are supported; PHP, WordPress and server-side applications need their own hosting. Uploaded demos receive a browser sandbox policy allowing scripts, forms, popups and downloads, while keeping them isolated from the admin dashboard. Features needing a same-origin context, such as localStorage, service workers and JavaScript module/CORS requests, may need adapting. Ordinary relative CSS, classic scripts and image links work. Demos never inherit the dashboard's authentication or get the Ivory Digital footer injected automatically: include the responsive footer and visible **Site designed by Ivory Digital** credit in every demo we build. A ready-to-use example is in `examples/sample-company/index.html`.

## Update, remove and back up

Choose **Edit** on a demo card to correct its name. Leave the files alone and choose **Save name**. This changes the label in Studio and leaves the public website, link and view history intact. If you chose a file by mistake, select **Clear selection and keep current files** first.

To replace the website at the same URL, select a self-contained HTML file or the entire updated site folder, then choose **Update demo**. The upload replaces all previous files, including subpages and assets. Anyone opening or refreshing the same link will see the new version. The studio retains the original creation date, analytics and associations with leads. If another edit has been published, refresh the collection and reopen Edit before trying again.

The server prepares the complete site in a hidden staging folder and switches directories on the same dataset. On restart it recovers an interrupted switch before importing any seeds. Run one instance of the service per dataset. Keep snapshots for recovery of earlier versions.

You can still replace files directly in the dataset folder. To remove a demo, move its folder outside the served dataset or delete it after taking a backup. The dashboard discovers these changes automatically. Back up/snapshot the demos dataset and the private config folder; retain source and Dockge configuration separately. Keep credentials out of Git.

For app updates, replace the source files and rebuild/redeploy the `leadwebsites` stack. The mounted demos dataset survives container rebuilds. Use **Sign out** on shared computers. There is no self-service password reset in this version; retain a password-manager copy of your chosen admin credentials. If access is lost, a server administrator can move the private config folder to a secure backup outside the checkout and create a fresh account, but SMTP settings must then be entered again. Never delete the sole config backup.

## Local development and checks

Node.js 22 or newer and npm. In PowerShell:

```powershell
npm ci
$env:PUBLIC_URL = 'http://localhost:3000'
node server.mjs
```

Open `http://localhost:3000/admin`. Local demos are stored in `./data` (ignored by Git). `node --test` (or `npm test` when npm is installed) covers first-run setup, concurrent setup protection, login/logout, persistence, password hashing, encrypted SMTP settings, email transport behaviour, demo seeding, uploads, redirects, assets and file boundaries. Lead-search tests use fake Apify responses and do not spend credits. SMTP tests use a fake mail transport; a real test email must be sent using your own settings after deployment. Docker/TrueNAS deployment must be validated on the destination host.

### Website calculator

The **Website calculator** studio tab manages a compact public calculator at `/website-calculator/`. Its initial £500 base build and £75 additional-page figures are **example prices**. Public pricing starts disabled. Enter your rates (GBP), pages included, optional hosting charge, enquiry email and VAT/pricing note, then enable public pricing and save. Two websites default to 10% off and three or more to 15% off the combined build price. Hosting is charged per website per month and is not discounted. Page count applies equally to each website in this first version.

Choose demo checkboxes to add a small Website pricing button. The server injects the shared script when serving selected HTML pages, preserving the files on TrueNAS. No copy into the demo dataset is necessary for this feature. Saved prices appear on the next calculator/demo load. External sites can use the embed code in the studio. The external embed opens the calculator in a dialog and needs the shared calculator host to be reachable.

Usage shows calculator loads, sessions that adjusted an option, and enquiry-link clicks, grouped by demo/source and date. Each stage counts once per loaded calculator session. Reopening the same loaded popup reuses that session. Counts are not verified unique people or delivered enquiries. The enquiry button opens the visitor's email app with their estimate; it does not send mail itself. Signed-in calculator/studio previews are excluded. Browsing an opaque sandboxed demo can still count as a visitor session. Usage retains up to 90 days, uses UTC dates, and stores random session identifiers rather than names, emails or IP addresses. Browser privacy settings, blockers and bots can affect counts.

Calculator settings, anonymous usage and the event signing key live in the private config directory (`calculator-settings.json`, `calculator-usage.json`, `calculator-event.key`), outside the public demo dataset and GitHub. Include these in the existing private config backup. The public anonymous event endpoint accepts only signed short-lived calculator sessions; admin settings and usage reports require the existing studio login.

The optional **Full on-page SEO and AI-ready search** checkbox uses a separate monthly base rate, included-page count and extra-page rate. Defaults are £35/month covering four pages plus £8.75/month per additional page, per website (10 pages = £87.50/month). All three settings are editable. SEO and hosting are itemised and added into a monthly total, outside build discounts. Existing saved build, hosting and discount settings are preserved when these fields are introduced. Optional online selling and custom/booking apps reveal explanatory notes and remain separately quoted; their pending charges are excluded from the displayed build amount and included in enquiry summaries.


### Demo view counters

The **Demo collection** now shows total page views, today and the last seven days on each card, plus the last-viewed time. A collection summary includes the last 30 days. **Refresh views** updates the display. Counts start when this version is deployed; previous visits cannot be recovered. All existing and future HTML demos are covered without changing their files on the mounted dataset.

A small script is injected into HTML responses and records a page view once that document is visible. Reloads and navigating to a different HTML page count again; these are **page views, not unique visitors or confirmed enquiries**. Signed-in previews, iframe previews, recognised bots and recognised prefetch requests are excluded where detectable. Blockers, disabled JavaScript, a demo's own restrictive security policy and undetected automation can affect totals. A direct signed-out preview counts normally.

Reports are only available through the authenticated studio. Choose **View history** on a demo to see recent page views in UK time, their IP addresses, the distinct address count and daily totals. Individual history begins on deployment. Older counters do not contain individual IPs. An address may be shared or change between visits. The counter stores no visitor names, email addresses, tracking cookies or browser-storage identifiers.

The authenticated history endpoint returns up to 30 days of details, subject to a global cap of 50,000 recent records. Expired details are excluded on read and removed at startup, on a new view and during hourly cleanup. Deleting a demo clears its individual history. Protect configuration backups and apply a suitable backup expiry period. Explain IP logging, its purpose and retention in the visitor privacy notice.

For this single local Nginx setup, restrict port 30065 to the proxy. The counter uses the rightmost X-Forwarded-For address when the socket peer is a local or private address. Nginx must append or overwrite that value with the actual client address. Otherwise the proxy address may appear. With an additional CDN, configure trusted real IP handling at Nginx first. These addresses are for analytics only.

Signed, short-lived per-document tokens prevent arbitrary slug submission and repeated delivery of the same event from counting again; a bounded recent-token cache survives restarts. Daily aggregates retain 90 days, while lifetime totals and last-viewed times persist. Dates use **Europe/London**. Summary totals cover demos currently in the collection. Reusing a previously removed slug continues its counters.

Private `config/demo-views.json` and `config/demo-views.key` store the counters and signing key; include both in the existing private configuration backups. Demo isolation is unchanged: the browser sandbox is preserved, and counter reports never become public. Rebuild and redeploy the existing `leadwebsites` stack to activate this feature; the mounted demo folders and other settings are preserved.


## Bridal appointments video walkthrough

After rebuilding the existing Dockge stack, the public appointmentdemo homepage gains a Watch the walkthrough button. It opens a keyboard-dismissable portrait player. The direct share links are /bridal-walkthrough/ and /appointmentdemo/#walkthrough. The bundled 44-second MP4 is the original portrait Reel (1080×1920); no autoplay is requested. Controls, playsinline and metadata-only preloading are enabled. MP4 responses support single byte ranges for seeking.

The walkthrough is seeded as a new independent demo; existing uploaded appointmentdemo files and browser storage are not rewritten. The button is injected into that demo's index.html response only. All other demo pages keep their normal behaviour. The player links back to the interactive demo. Rebuild using the established Dockge stack:

```bash
cd /mnt/apps/dockge/data/leadwebsites
sudo docker compose build --no-cache && sudo docker compose up -d
```

This retains the existing persistent demo and configuration mounts.

## Email campaigns

Open **Campaigns → Emails** for outbound email or **Lead searches** for the existing prospecting tools. The legacy SMTP profile remains the main sender. Use **Email settings → Second** to add a separate mailbox and test it yourself. For Hostinger, use the full mailbox login and its SMTP password. The encrypted profiles share the original private settings and key files.

1. Choose **New email campaign**. Paste addresses or import a CSV with Business, Email and optional Name. The park shortlist's Park and Public email columns also work. Invalid addresses and duplicates are counted before import. Only eligible recipients are scheduled.
2. Add a subject and message. Use `{{business}}` and `{{name}}` for personalisation. Save reusable wording with **Save template**. Add website and app links using the selectors.
3. Review recipients and their messages, grant the appropriate permission confirmations and set a UK start time. A blank start time means start on approval. The server runs the queue when the browser is closed. Pausing or cancelling cannot recall a message already submitted. Follow-ups are reminders, with no automatic repeat emails.
4. A sent status records SMTP acceptance. If an attempt is uncertain, check the provider and Sent folder before deciding on a separate manual send. Studio skips uncertain rows. Monitor provider limits and review consent for the entire list.

**Tracking** is optional and off by default. Only enable it with permission for both email and demo measurement. The estimated opens figure counts recipients with an image request, including possible privacy proxies and security scanners. Image blocking can hide genuine opens. Demo views are visible page loads on a tagged link, including forwards. They do not prove identity or measure browsing inside the demo. No email address is placed in a public URL. Tracking events expire after 30 days. The existing general demo history is independent.

**Reply checks** use the matching Hostinger profile with read-only IMAP. The worker checks recent messages in Inbox and available Junk, Trash and Archive folders every five minutes. It reads up to the latest 500 headers per folder in the sync window and inspects matching mail for campaigns from the last 30 days. Only events are saved. Automatic matching can miss aliases, unusual failure formats, or free-text opt-outs. Check replies manually and add missed opt-outs in **Exclusions**. The unsubscribe link requires a confirming POST, including standard one-click mailbox requests. Exclusions cover both Studio senders, including the single-email composer. Sending separately in webmail bypasses Studio exclusions and tracking.

**Storage and upgrades**. Keep a single service instance with a persistent, private CONFIG_DIR. Back up outreach.sqlite alongside the CRM, settings.json and mail.key. Use a consistent SQLite backup or a stopped service. Keep recipient data and any private history import outside the repository. Imports are historical only. Deploying this code does not authorise sending a new campaign. Run `npm ci --ignore-scripts` and `node --test` to test with simulated transports.

## Pause or restore one public link

Open **Demo collection**, choose **Edit** on the demo and switch **Public link** off. Choose **Save and pause link**. The paused card keeps **Edit**, **View history** and **Private preview**. A new upload can also start paused. To reopen the same URL, switch **Public link** on and choose **Save and restore link**.

Existing demos default to public. Pausing leaves the files, visit history and installation settings in place. The server returns an unavailable page (HTTP 410 with no storage) for public requests, including direct files and app resources. An already open page or disconnected device can retain content. The Studio PWA clears its saved copy on its next online launch while paused. Downloaded files cannot be recalled.

Private preview uses a signed-in Studio session and a short-lived, demo-specific cookie for relative files. It does not install the app or count a visit. Links pointing explicitly to the public address still show the unavailable page. Separately hosted sites and other demos have their own access settings.

The TrueNAS upgrade in `scripts/deploy-studio-access.py` targets the existing Demo Studio PWA release. It preserves the current mounts and backs up the previous image, demos and private settings. Rolling back to an older image removes enforcement of the pause setting.
