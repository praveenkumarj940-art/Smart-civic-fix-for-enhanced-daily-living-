# Smart Civic Fix — Full-stack MVP

A modular civic issue reporting and community verification application. The original dark frontend direction and city illustration are retained and expanded into a responsive dashboard. A Flask backend now serves the frontend and REST-style API from the same origin.

## What's implemented in this MVP

- Account registration, sign-in, sign-out and password hashing. Registration provides live checks for name, email, password strength (8+ characters, uppercase, lowercase, number and symbol) and password confirmation.
- Show/hide controls for the sign-in password, registration password, confirmation password and account-settings password fields. Password visibility controls do not clear the input while typing.
- A “keep me signed in” option, editable display name and change-password workflow (current-password check plus the same password-strength rules).
- Citizen and administrator demo accounts.
- Civic issue reporting with category, severity, description, GPS/map pin and optional image upload.
- Community issue feed with category and status filters, global search and report detail view.
- Interactive Google Maps views (when a restricted Maps JavaScript API key is configured) with roadmap/satellite controls, advanced civic markers and issue-location previews; OpenStreetMap/Leaflet remains the automatic no-key fallback.
- Clickable workspace breadcrumbs: open the current page menu and switch directly to any accessible section.
- Private saved/bookmarked reports, a Saved reports page, shareable report links and one-click Google Maps directions.
- Nearby issue sorting when the browser location is available.
- Community verification: still exists, marked fixed, or incorrect. A user can update their vote; users cannot vote on their own report. If two independent users flag a resolved issue as still existing, it is automatically reopened for review.
- Issue progress timeline and community text updates.
- Duplicate-report suggestions for same-category active reports within 150 metres.
- Suggested responsible department on a report, with administrator-editable department and estimated resolution date. These are platform tracking details, not proof of official department acceptance.
- My reports dashboard and contribution leaderboard.
- Basic category insights and resolution percentage.
- Administrator Authority Desk for updating public tracking status.
- Notification preferences (100–500 metres plus category selection) and nearby alerts while the website is open.
- Responsive desktop, tablet and mobile layouts.
- Live registration and password-change validation, password confirmation, backend connection diagnostics, automatic connection retry and batched community-feed rendering.
- Non-blocking external font/icon/map loading. If Leaflet is unavailable, map views retain the nearby issue list and the report form offers GPS/manual coordinate alternatives.
- Consistent JSON error responses for API errors, image extension plus file-signature checks, multipart upload headroom and radius-bounded nearby database queries.
- Clearly labelled sample data so the demo does not misrepresent sample reports as real complaints.

## Not included yet (planned later)

These need more engineering, native app capabilities, external services, or civic authority agreements, so they are deliberately shown as roadmap items rather than fake-working buttons:

- Reliable background geofencing when the browser/app is closed.
- Production push notification setup (Firebase/APNs) and native Android/iOS apps.
- AI photo classification, issue heatmaps, offline sync and multilingual UI.
- Formal integration with municipal/civic authority systems and verified agency accounts.
- Production-grade moderation, abuse reporting, rate limiting, audit logs and security review.

## Updating an earlier local copy

1. Stop Flask with `Ctrl+C`.
2. Back up the old `backend/instance/smart_civic_fix.db` file and everything inside `backend/uploads/`.
3. Extract this updated project into a separate folder and open that folder in VS Code.
4. Create/activate its virtual environment and install `requirements.txt` using the setup steps below.
5. To retain your old accounts and reports, copy the backed-up database into the new `backend/instance/` folder and copy the backed-up image files into the new `backend/uploads/` folder. The app's startup `db.create_all()` step will add the new `saved_issues` table without deleting existing tables or rows. Keep the old folder as a backup until the new copy is working.

Do not copy the old `.venv` folder into the new project. Recreate the virtual environment in the new folder.

## Requirements

- Windows 10/11, macOS or Linux.
- Python 3.10 or newer.
- Internet connection for the external map tiles, fonts and icon library.

## Run on Windows 11 (PowerShell)

1. Extract the ZIP and open the `Smart-Civic-Fix` folder in VS Code.
2. Open Terminal → New Terminal. Make sure the terminal is in the project root (the folder containing `run.py`).
3. Create a virtual environment:

   ```powershell
   py -m venv .venv
   ```

4. Activate it:

   ```powershell
   .\.venv\Scripts\Activate.ps1
   ```

   If PowerShell blocks activation, use Command Prompt and run `.venv\Scripts\activate.bat`, or follow Microsoft's PowerShell execution-policy guidance. Do not change machine-wide policy just for this project.

5. Install dependencies:

   ```powershell
   py -m pip install --upgrade pip
   pip install -r requirements.txt
   ```

6. Start the app:

   ```powershell
   py run.py
   ```

7. Open **http://127.0.0.1:5000** in Chrome or Edge.

Important: do not use VS Code Live Server for this full-stack version. Flask serves both the frontend files and backend API from port 5000. The database file is created automatically at `backend/instance/smart_civic_fix.db`.


## Troubleshooting: “Failed to fetch”

The full-stack version must be opened through Flask, not VS Code Live Server or by double-clicking `index.html`.

1. In VS Code, open the project root (the folder containing `run.py`).
2. Activate `.venv` if it is not active.
3. Run `py run.py` and keep that terminal running.
4. Open `http://127.0.0.1:5000` in the same computer's browser.
5. The top bar should show **Backend connected**. If it shows **Backend offline**, click the indicator to retry after checking the Flask terminal.

A `Failed to fetch` message usually means the browser could not reach the API server at all (for example, Flask is stopped or the page is being served from another port). It is different from an incorrect password or an account validation error.

## Registration and password controls

New accounts must use a valid email address and a password with at least 8 characters, one uppercase letter, one lowercase letter, one number and one special character. The registration form shows a green check for each rule as it is met and requires the confirmation field to match. These checks are also enforced by the Flask backend.

All password fields have a Show/Hide control, including sign-in, registration confirmation and account password-change fields. The toggle preserves the text already entered. A Caps Lock hint appears while typing when the browser reports that Caps Lock is active. Users can choose whether to keep a session signed in on the device. Profile editing and password changes are available from Settings.

There is no “Forgot password by email” workflow in this local build: it would require a configured email provider, single-use reset tokens and expiry checks. The interface explains this rather than displaying a non-working recovery button.

## Demo accounts

| Account | Email | Password |
|---|---|---|
| Demo citizen | `citizen@smartcivicfix.demo` | `CivicFix@123` |
| Demo admin | `admin@smartcivicfix.demo` | `CivicFixAdmin@123` |

The landing dashboard can be viewed without signing in. Sign in to create reports, vote, add updates, save notification preferences or use the Authority Desk. The first run seeds a few **illustrative demo reports** around central Bengaluru. They are labelled DEMO DATA and do not represent live or verified civic complaints.

## Location alerts: what to expect

1. Sign in using the demo citizen account or your own account.
2. Click **Enable location alerts** in the sidebar or **Location off** in the top bar.
3. Allow location permission in the browser. For local development, `http://127.0.0.1` is treated as a secure context by modern browsers.
4. Choose your alert radius under Settings (100, 200, 300, 400 or 500 metres).
5. Keep the page open. As the browser reports your location, the app checks for active community issues inside your selected radius and adds an in-app notification. If browser notifications are allowed, it also attempts a desktop notification.

This website MVP does **not** track location after the page is closed or guarantee background alerts. Browser geolocation and notifications are subject to permissions, browser/device settings and operating-system limits. Native Android/iOS geofencing and reliable push notifications are a later phase.

## Project structure

```text
Smart-Civic-Fix/
├── frontend/
│   ├── index.html
│   ├── css/style.css
│   ├── js/app.js
│   └── assets/civic-city-bg.svg
├── backend/
│   ├── app/
│   │   ├── __init__.py       # Flask app factory, serving frontend and seeding demo data
│   │   ├── api.py             # Issues, maps, verification, notifications, settings, admin API
│   │   ├── auth.py            # Registration, login, logout and current-user endpoint
│   │   ├── extensions.py      # SQLAlchemy and Flask-Login instances
│   │   ├── models.py          # User, Issue, Verification, IssueUpdate, Notification
│   │   └── utils.py           # Image validation and distance calculations
│   ├── instance/              # SQLite database generated at runtime
│   └── uploads/               # Report images uploaded at runtime
├── docs/
├── requirements.txt
├── .env.example
├── run.py
└── README.md
```

## Main API endpoints

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `PATCH /api/auth/profile` and `POST /api/auth/change-password`
- `GET /api/health`, `GET /api/config/maps`
- `GET /api/summary`
- `GET /api/issues`, `POST /api/issues`, `GET /api/issues/<id>`
- `GET /api/saved-issues`, `POST /api/issues/<id>/save`, `DELETE /api/issues/<id>/save`
- `POST /api/issues/<id>/verify`, `POST /api/issues/<id>/updates`
- `PATCH /api/issues/<id>/status` (administrator only)
- `GET /api/leaderboard`
- `GET /api/notifications`, `POST /api/notifications/check`, `POST /api/notifications/read`
- `PATCH /api/settings`
- `GET /api/admin/overview` (administrator only)

## Database changes as the project grows

The first run creates the SQLite database automatically. When we later add or change database columns/tables, use Flask-Migrate so existing reports are preserved:

```powershell
# Run once when you first start using migrations
flask --app run db init

# Run after changing backend/app/models.py
flask --app run db migrate -m "Describe the schema change"
flask --app run db upgrade
```

Do not delete `backend/instance/smart_civic_fix.db` to apply a schema change; deleting it also deletes your locally saved accounts and reports. Review generated migration files before upgrading.

## Data and deployment notes

- SQLite is intentional for this first-week prototype: no separate database server needs to be installed. The model layer is structured so the database can be moved to PostgreSQL/PostGIS later.
- Nearby notifications and duplicate suggestions first narrow candidates with a latitude/longitude bounding box, then use Haversine distance for the exact radius check. For city-scale deployment, move these queries to PostgreSQL with PostGIS spatial indexes.
- Report images are stored locally in `backend/uploads` for this development build. Each image is limited to 5 MB and checked for a matching PNG/JPEG/WEBP file signature as well as its extension. A deployed service should use managed object storage, image scanning and upload quotas.
- Demo accounts and sample reports are seeded by default for local coursework. Set `SEED_DEMO_DATA=false` on any public deployment, set a strong `SECRET_KEY`, configure `COOKIE_SECURE=true` behind HTTPS, and use a production WSGI server. Also configure persistent object storage, migrations, CSRF protection, rate limiting, structured logging, backups and a security review. Do not expose the Flask debug server to the public internet.
- The app provides a community tracking prototype. It does not submit complaints to a government department or guarantee that an authority has received or acted on any report.

## Suggested first-run smoke test

1. Sign in as the demo citizen and open **Community feed**.
2. Open a sample report and inspect its status timeline and community-check totals.
3. Create a new report: add a title, category, description and landmark; click **Use my location** or click the map; then publish.
4. Sign out using the account control in the top bar. Create a second citizen account and verify the report as **Still here**.
5. Sign in as the demo admin, open **Authority desk**, and use **Details** to set a tracking status, responsible department and estimated resolution date.
6. Open **Settings**, choose a 100–500m radius and optional alert categories, then save.
7. For a nearby-alert test, create a report at your current GPS location under one account, sign out, sign in under a different account and enable location alerts while still near that point. The reporter's own account is excluded from receiving an alert for their own report.
8. Open Create account and test the live green password checklist; the submit button becomes active only after the name, email, five password rules and confirmation are valid. Test Show/Hide while text is already entered.
9. Open Settings to test profile editing and password change. While typing a password, press Caps Lock and confirm the visible hint appears.

The first account that registers or the demo citizen can be used to test reporting; use a second account to test independent community verification and nearby alerts.


## Google Maps setup

Google Maps is the preferred interactive map provider when configured. The app reads the browser-side key from `GOOGLE_MAPS_API_KEY` in `.env`, loads the Google Maps JavaScript API and uses Advanced Markers. Set `GOOGLE_MAPS_MAP_ID` to your own Map ID for a production deployment; `DEMO_MAP_ID` is provided for prototyping. The map type control lets users switch between roadmap and satellite views.

To configure it:

1. Create or select a project in Google Cloud Console.
2. Enable **Maps JavaScript API**.
3. Create a browser API key.
4. Restrict the key to the Maps JavaScript API and to your allowed website referrers (for local testing, include the appropriate `http://localhost:5000/*` and `http://127.0.0.1:5000/*` referrers; add your deployed domain later).
5. Copy `.env.example` to a new file named `.env` in the same folder as `run.py`. Put the key in `.env` as `GOOGLE_MAPS_API_KEY=...` and restart Flask. The app reads `.env` automatically.

Google Maps Platform requires an API key. A standard key requires a billing-enabled Google Cloud project; eligible personal Google accounts can also request a no-cost Maps Demo Key for prototyping, subject to daily limits and feature restrictions. Never use an unrestricted key: a browser map key is visible to visitors, so API restrictions and website referrer restrictions are essential. Start with the Demo Key route if you are only testing the college prototype and want to avoid enabling billing. See the official [Maps JavaScript API setup guide](https://developers.google.com/maps/documentation/javascript/get-api-key), [usage and billing guide](https://developers.google.com/maps/documentation/javascript/usage-and-billing), and [Advanced Markers guide](https://developers.google.com/maps/documentation/javascript/advanced-markers/start).

If the key is missing or the Google Maps script cannot load, the site uses OpenStreetMap/Leaflet so reporting and map workflows can still be demonstrated. The detail dialog includes a direct Google Maps directions link even when the embedded map provider is unavailable.

## Navigation and saved reports

The top breadcrumb is interactive. Click the current section name to open a page switcher, then select Overview, Explore map, Community feed, My reports, Saved reports, Notifications, leaderboard, insights, Settings or (for administrators) Authority desk. Users can save a report from its detail dialog, see it under Saved reports, remove it later, share a deep link and open directions in Google Maps.

The new `saved_issues` table is created automatically by the local `db.create_all()` startup step. Existing user, report and upload data is not deleted. For an established production database, introduce the table through a reviewed Flask-Migrate migration before rollout.
