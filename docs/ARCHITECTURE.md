# Smart Civic Fix — architecture notes

## Design objective

Keep the browser interface, API routes, business rules and database models separate. The website is only one client. A future Android or iOS client can call the same `/api/...` endpoints without reimplementing report storage or verification rules.

## Layers

1. `frontend/` — HTML, CSS and browser JavaScript. It handles presentation, browser location permission, map rendering and API requests.
2. `backend/app/auth.py` — registration, sign-in, sign-out and session identity.
3. `backend/app/api.py` — HTTP endpoints and input validation. It should remain a thin layer: validate input, call model/service logic, return JSON.
4. `backend/app/models.py` — persistent entities and serialization helpers.
5. `backend/app/utils.py` — reusable operations such as distance calculation and image storage.
6. `backend/app/extensions.py` — shared Flask extensions.

## Main entities

- `User`: identity, role and nearby-alert preferences.
- `Issue`: civic report, GPS point, category, severity, status, suggested responsible department and estimated resolution date.
- `Verification`: one current community vote per user and issue.
- `IssueUpdate`: append-only progress and discussion timeline entries.
- `Notification`: one nearby alert per user and issue, preventing repeat alerts for the same report.
- `SavedIssue`: a private bookmark linking a user to a report they want to revisit.

## Nearby alert flow

1. The browser asks for permission and reads a device location while the page is open.
2. The browser sends latitude, longitude and the user's selected radius (100–500m) to `POST /api/notifications/check`.
3. The API first narrows active reports with a latitude/longitude bounding box, applies category preferences and then calculates great-circle distance with the Haversine formula.
4. New nearby issue notifications are saved for the signed-in user.
5. The browser refreshes the notification list and may show a browser notification when permission is granted.

The web prototype does not run after the tab is closed. Native Android/iOS geofencing and push messaging are separate later integrations.

## Extension rules

- Add a new feature as a separate route/service/model concern where practical.
- Keep shared business rules in backend functions, not duplicated in the website and mobile clients.
- Add model changes through Flask-Migrate and review the migration before applying it.
- Do not delete the SQLite database to apply code changes; migrate it to preserve user reports.
- Keep third-party integrations behind small service modules so a provider can be replaced without rewriting the core issue workflow.

## Current MVP boundaries

The prototype uses SQLite and in-process Haversine calculations to avoid a separate database server during coursework. For large-scale use, migrate to PostgreSQL/PostGIS with spatial indexes, object storage for photos, a production WSGI server, background workers, push messaging, rate limiting, CSRF protection, moderation controls and a security review.


## Client responsiveness and diagnostics

- The browser checks `GET /api/health` before loading the dashboard and displays backend connection status in the top bar. A failed network request includes guidance to run Flask and use the Flask-served origin instead of Live Server.
- Registration validation is mirrored on the backend: name and email format checks, a password of 8–128 characters with uppercase/lowercase/digit/symbol, and a matching confirmation field on the client. Password visibility controls are available on account password fields; Caps Lock feedback is shown while typing.
- Issue listing eagerly loads reporter, verification and update relationships to avoid common N+1 database queries. The community feed renders reports in batches of 20 and map markers are refreshed only while the corresponding map view is active.
- External browser scripts are deferred, hidden tabs skip periodic data refreshes, and normal feed refresh is every 120 seconds.


## Map provider adapter

The browser reads `/api/config/maps`. If `GOOGLE_MAPS_API_KEY` is configured, it loads Google Maps JavaScript API and Advanced Markers; otherwise, it uses Leaflet with OpenStreetMap tiles. Maps are created through shared map initialization/rendering helpers, while provider-specific marker operations stay behind the map provider branch. The issue detail dialog has a separate map instance, avoiding the previous background-map overlap. Browser API keys must be restricted by allowed HTTP referrers and enabled APIs.

## Saved report flow

- `POST /api/issues/<id>/save` creates a private bookmark for the signed-in user.
- `DELETE /api/issues/<id>/save` removes the bookmark.
- `GET /api/saved-issues` returns the signed-in user's saved reports.
- Report shares use a URL query parameter (`?issue=<id>`) so the receiving user can open that report directly.


## Map loading and modal layering

- Leaflet CSS is loaded as a regular stylesheet, and the Leaflet script is deferred before the app bundle so map initialization cannot race ahead of the provider library.
- Map canvases are isolated and clipped within their layout boxes. Modal backdrops are placed above page-level map stacking contexts, and issue details create a separate contained map instance.
