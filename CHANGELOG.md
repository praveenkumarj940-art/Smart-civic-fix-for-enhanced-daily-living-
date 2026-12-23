# Changelog

## Stability and account update

- Added accessible show/hide password controls to sign-in, registration, confirmation and account-security fields; toggling preserves text already typed.
- Added Caps Lock feedback while entering passwords and made registration respect the keep-me-signed-in choice.
- Fixed map-list rendering when the Leaflet library is unavailable, including when the browser has a current location.
- Fixed blank manual coordinates being interpreted as latitude/longitude zero.
- Hardened registration/profile input type checks, removed a duplicate model-field declaration and documented that email password recovery is not active until a mail service is configured.
- Added an environment switch to disable demo account and sample-report seeding for public deployments.
- Added a keep-me-signed-in checkbox for sign-in.
- Added authenticated profile-name editing and current-password-verified password changes.
- Added a live password checklist to the change-password form.
- External font, icon and map dependencies no longer block the app script from starting. Late-loading map/icon libraries initialise when available.
- Added an offline map fallback: nearby results remain browsable and users can pin a report using GPS or manually entered coordinates if Leaflet cannot load.
- Added automatic backend reconnection checks, API JSON error responses and improved offline placeholders.
- Reduced map redraw work by reusing Leaflet markers and throttled issue refreshes caused by GPS movement.
- Improved nearby and duplicate candidate queries with a bounding-box prefilter before exact Haversine calculations.
- Added image signature validation and corrected request-size allowance for multipart overhead while retaining the 5 MB per-image cap.

## Earlier MVP

- Added Flask APIs, SQLite persistence, registration/login, issue reporting, maps, community verification, issue timelines, notifications, leaderboard, insights and an authority desk.


## Google Maps and usability update

- Fixed modal/map stacking: Leaflet/Google map controls and marker panes now remain below dialogs; the issue detail dialog owns its own clipped, responsive location preview.
- Added optional Google Maps JavaScript API support using `GOOGLE_MAPS_API_KEY` and `GOOGLE_MAPS_MAP_ID`; OpenStreetMap/Leaflet is retained as a fallback.
- Added Google roadmap/satellite controls, advanced issue markers, report-location pins, in-dialog location previews and Google Maps directions links.
- Converted the top breadcrumb into a clickable page switcher, including admin-aware navigation.
- Added private saved reports with API endpoints and a dedicated Saved reports page; added report sharing and deep links.
- Increased the size and contrast of important report notes, detail descriptions, validation messages and status information.
- Added `python-dotenv` support for local `.env` configuration and ignored the file via `.gitignore`.


## Map stability follow-up

- Load Leaflet's stylesheet before map initialization and execute its script in document order before the app script, removing a timing race that could leave fallback maps uninitialized.
- Confine all map canvases to their own zero-level stacking contexts and place dialogs above page maps with an explicit high stacking layer; constrain issue-detail map width and overflow.
- Documented the `.env` creation step and the no-cost Google Maps Demo Key route for eligible prototype testing.
