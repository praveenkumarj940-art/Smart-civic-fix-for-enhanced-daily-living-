# Smart Civic Fix — QA notes

## Checks performed for this update

- `node --check frontend/js/app.js` — passed.
- `python -m compileall` for `backend/` and `run.py` — passed.
- HTML parser check — no duplicate element IDs; all five password inputs have matching Show/Hide controls.
- Browser interaction test with mocked API responses — passed for live registration password rules, typed-password visibility toggles, Caps Lock feedback, profile editing, change-password form validation, Leaflet-unavailable issue list, GPS-backed map fallback, manual coordinate validation, primary navigation and a 390px mobile viewport. No browser page errors or console errors were observed in that simulated run.

## Not verified here

The Flask dependencies were not installed in the build environment, so this was not a real Flask/database end-to-end run. On the development laptop, run `pip install -r requirements.txt`, start `py run.py`, open `http://127.0.0.1:5000`, and complete the smoke test in the README. Test with the existing local database only after making a backup.


## Google Maps and saved reports update

- `node --check frontend/js/app.js` — passed after map-provider and breadcrumb changes.
- `python -m compileall` for `backend/` and `run.py` — passed.
- HTML parser check — no duplicate IDs.
- Static source checks confirm the public map configuration endpoint, saved-report GET/POST/DELETE endpoints, detail map initialization, report sharing and page-menu event handlers are present.
- Google Maps runtime behaviour cannot be fully verified without a user-provided Maps JavaScript API key and browser referrer/billing configuration. Without a key, the app intentionally falls back to Leaflet/OpenStreetMap.
- A live Flask/database test was not completed in this environment because Python packages could not be downloaded (network/DNS unavailable). Complete the local smoke tests in the README after `pip install -r requirements.txt`.


## Map clipping and load-order follow-up

- `node --check frontend/js/app.js` — passed.
- `python -m compileall -q backend run.py` — passed.
- HTML parser check — 129 IDs, no duplicates.
- `tinycss2` stylesheet parse — no top-level CSS parse errors.
- Leaflet CSS is now a regular stylesheet and Leaflet's script uses `defer` before `app.js`, avoiding an async map-library initialization race.
- Map roots are constrained to isolated, clipped, zero-level stacking contexts; dialogs use an explicit higher z-index so an underlying Leaflet/Google map cannot paint over an open dialog.
- Real Google Maps rendering still requires a user-configured API key; without one, OpenStreetMap is the documented fallback.
