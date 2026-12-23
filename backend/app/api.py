from datetime import datetime, timezone, date
import json
import math
from flask import Blueprint, jsonify, request, current_app
from flask_login import current_user, login_required
from sqlalchemy import func, or_, text
from sqlalchemy.orm import joinedload, selectinload
from .extensions import db
from .models import User, Issue, Verification, IssueUpdate, Notification, SavedIssue
from .utils import haversine_m, parse_float, valid_coordinates, save_issue_image

bp = Blueprint("api", __name__, url_prefix="/api")

CATEGORIES = ["Roads & footpaths", "Waste & cleanliness", "Streetlights", "Water & drainage", "Public facilities", "Traffic & safety", "Parks & green spaces", "Other"]
STATUSES = ["open", "in_progress", "resolved", "needs_review"]
SEVERITIES = ["low", "medium", "high", "critical"]
ACTIVE_STATUSES = ["open", "in_progress", "needs_review"]


def nearby_issue_candidates(latitude, longitude, radius_m, category=None, exclude_user_id=None):
    """Use a cheap bounding box first, then Haversine for exact radius checks.

    This avoids loading every active report when checking a 100–500m area.
    The longitude conversion is protected near the poles; this project is
    intended for populated urban areas rather than polar coordinates.
    """
    latitude_delta = radius_m / 111_320.0
    cosine = max(0.15, abs(math.cos(math.radians(latitude))))
    longitude_delta = radius_m / (111_320.0 * cosine)
    query = Issue.query.filter(
        Issue.status.in_(ACTIVE_STATUSES),
        Issue.latitude.between(latitude - latitude_delta, latitude + latitude_delta),
        Issue.longitude.between(longitude - longitude_delta, longitude + longitude_delta),
    )
    if category:
        query = query.filter(Issue.category == category)
    if exclude_user_id is not None:
        query = query.filter(Issue.user_id != exclude_user_id)
    return query


def fail(message, status=400):
    return jsonify({"ok": False, "error": message}), status


def issue_payload(issue, distance=None):
    user_id = current_user.id if current_user.is_authenticated else None
    return issue.to_dict(current_user_id=user_id, distance_m=distance)


def issue_query():
    # Prevent N+1 database reads when serialising reporter, votes and update counts.
    return Issue.query.options(
        joinedload(Issue.reporter),
        selectinload(Issue.verifications),
        selectinload(Issue.updates),
    ).order_by(Issue.created_at.desc())


@bp.get("/health")
def health():
    # Also verify the configured database connection, not only the Flask process.
    db.session.execute(text("SELECT 1"))
    return jsonify({"ok": True, "service": "Smart Civic Fix API", "status": "healthy"})


@bp.get("/config/maps")
def public_map_config():
    """Expose only browser-side map configuration; the key must be referrer restricted."""
    return jsonify({
        "ok": True,
        "google_maps_enabled": bool(current_app.config.get("GOOGLE_MAPS_API_KEY")),
        "google_maps_api_key": current_app.config.get("GOOGLE_MAPS_API_KEY", ""),
        "google_maps_map_id": current_app.config.get("GOOGLE_MAPS_MAP_ID", "DEMO_MAP_ID"),
        "fallback_provider": "OpenStreetMap",
    })


@bp.get("/summary")
def summary():
    total = Issue.query.count()
    open_count = Issue.query.filter(Issue.status.in_(ACTIVE_STATUSES)).count()
    resolved = Issue.query.filter_by(status="resolved").count()
    verifications = Verification.query.count()
    people = User.query.count()
    mine = Issue.query.filter_by(user_id=current_user.id).count() if current_user.is_authenticated else 0
    return jsonify({
        "ok": True,
        "stats": {"total_issues": total, "active_issues": open_count, "resolved_issues": resolved,
                   "community_checks": verifications, "members": people, "my_reports": mine},
        "categories": CATEGORIES,
    })


@bp.get("/issues")
def get_issues():
    query = issue_query()
    category = request.args.get("category", "all")
    status = request.args.get("status", "all")
    severity = request.args.get("severity", "all")
    search = (request.args.get("q") or "").strip()
    mine = request.args.get("mine") == "1"
    if category != "all":
        query = query.filter(Issue.category == category)
    if status != "all":
        query = query.filter(Issue.status == status)
    if severity != "all":
        query = query.filter(Issue.severity == severity)
    if search:
        like = f"%{search}%"
        query = query.filter(or_(Issue.title.ilike(like), Issue.description.ilike(like), Issue.address.ilike(like), Issue.category.ilike(like)))
    if mine:
        if not current_user.is_authenticated:
            return fail("Sign in to view your reports.", 401)
        query = query.filter(Issue.user_id == current_user.id)
    issues = query.limit(200).all()
    lat = parse_float(request.args.get("lat"))
    lon = parse_float(request.args.get("lng"))
    radius = parse_float(request.args.get("radius"))
    items = []
    for issue in issues:
        distance = haversine_m(lat, lon, issue.latitude, issue.longitude) if valid_coordinates(lat, lon) else None
        if distance is not None and radius is not None and distance > radius:
            continue
        items.append(issue_payload(issue, distance))
    if valid_coordinates(lat, lon):
        items.sort(key=lambda x: x["distance_m"] if x["distance_m"] is not None else 10**9)
    return jsonify({"ok": True, "issues": items, "count": len(items)})


@bp.post("/issues")
@login_required
def create_issue():
    data = request.form
    title = (data.get("title") or "").strip()
    category = (data.get("category") or "").strip()
    description = (data.get("description") or "").strip()
    address = (data.get("address") or "").strip()
    lat = parse_float(data.get("latitude"))
    lon = parse_float(data.get("longitude"))
    severity = (data.get("severity") or "medium").lower()
    responsible_department = (data.get("responsible_department") or "").strip()[:120] or None

    if len(title) < 5 or len(title) > 120:
        return fail("Title must contain 5–120 characters.")
    if category not in CATEGORIES:
        return fail("Choose a valid issue category.")
    if len(description) < 12 or len(description) > 2000:
        return fail("Description must contain 12–2000 characters.")
    if not address or len(address) > 220:
        return fail("Enter a location or nearby landmark (maximum 220 characters).")
    if not valid_coordinates(lat, lon):
        return fail("Choose a map location or use your current location before submitting.")
    if severity not in SEVERITIES:
        return fail("Choose a valid severity.")

    image = request.files.get("photo")
    try:
        filename = save_issue_image(image) if image and image.filename else None
    except ValueError as exc:
        return fail(str(exc))

    issue = Issue(user_id=current_user.id, title=title, category=category, description=description,
                  address=address, latitude=lat, longitude=lon, severity=severity, photo_filename=filename,
                  responsible_department=responsible_department)
    db.session.add(issue)
    db.session.flush()
    db.session.add(IssueUpdate(issue_id=issue.id, user_id=current_user.id, status="open", message="Issue reported to the community."))

    # Lightweight duplicate suggestion: same category within 150m and not resolved.
    possible_duplicates = []
    candidates = nearby_issue_candidates(lat, lon, 150, category=category).filter(Issue.id != issue.id).all()
    for other in candidates:
        distance = haversine_m(lat, lon, other.latitude, other.longitude)
        if distance <= 150:
            possible_duplicates.append({"id": other.id, "title": other.title, "distance_m": round(distance)})
    db.session.commit()
    return jsonify({"ok": True, "issue": issue_payload(issue), "possible_duplicates": possible_duplicates}), 201


@bp.get("/issues/<int:issue_id>")
def get_issue(issue_id):
    issue = db.session.get(Issue, issue_id)
    if not issue:
        return fail("Issue not found.", 404)
    payload = issue_payload(issue)
    payload["updates"] = [item.to_dict() for item in issue.updates]
    payload["is_saved"] = bool(current_user.is_authenticated and SavedIssue.query.filter_by(
        issue_id=issue.id, user_id=current_user.id
    ).first())
    return jsonify({"ok": True, "issue": payload})


@bp.get("/saved-issues")
@login_required
def get_saved_issues():
    saved_rows = SavedIssue.query.filter_by(user_id=current_user.id).order_by(SavedIssue.created_at.desc()).all()
    items = []
    for row in saved_rows:
        if row.issue:
            item = issue_payload(row.issue)
            item["is_saved"] = True
            items.append(item)
    return jsonify({"ok": True, "issues": items, "count": len(items)})


@bp.post("/issues/<int:issue_id>/save")
@login_required
def save_issue(issue_id):
    issue = db.session.get(Issue, issue_id)
    if not issue:
        return fail("Report not found.", 404)
    saved = SavedIssue.query.filter_by(issue_id=issue.id, user_id=current_user.id).first()
    if not saved:
        db.session.add(SavedIssue(issue_id=issue.id, user_id=current_user.id))
        db.session.commit()
    return jsonify({"ok": True, "saved": True, "message": "Report saved to your list."})


@bp.delete("/issues/<int:issue_id>/save")
@login_required
def unsave_issue(issue_id):
    saved = SavedIssue.query.filter_by(issue_id=issue_id, user_id=current_user.id).first()
    if saved:
        db.session.delete(saved)
        db.session.commit()
    return jsonify({"ok": True, "saved": False, "message": "Report removed from your saved list."})


@bp.post("/issues/<int:issue_id>/verify")
@login_required
def verify_issue(issue_id):
    issue = db.session.get(Issue, issue_id)
    if not issue:
        return fail("Issue not found.", 404)
    data = request.get_json(silent=True) or {}
    vote = data.get("vote")
    if vote not in {"exists", "fixed", "incorrect"}:
        return fail("Choose a valid community response.")
    if issue.user_id == current_user.id:
        return fail("You cannot verify your own report. Ask another community member to check it.", 403)
    verification = Verification.query.filter_by(issue_id=issue.id, user_id=current_user.id).first()
    if verification:
        verification.vote = vote
        verification.created_at = datetime.now(timezone.utc)
    else:
        db.session.add(Verification(issue_id=issue.id, user_id=current_user.id, vote=vote))
    db.session.flush()
    # If a resolved issue is independently flagged as still existing by two people,
    # reopen it for review rather than silently keeping a possibly incorrect status.
    exists_votes = Verification.query.filter_by(issue_id=issue.id, vote="exists").count()
    if issue.status == "resolved" and exists_votes >= 2:
        issue.status = "needs_review"
        issue.updated_at = datetime.now(timezone.utc)
        db.session.add(IssueUpdate(issue_id=issue.id, user_id=current_user.id, status="needs_review",
                                   message="Community verification indicates the issue may still exist. Reopened for review."))
    db.session.commit()
    return jsonify({"ok": True, "issue": issue_payload(issue), "message": "Your community check has been recorded."})


@bp.post("/issues/<int:issue_id>/updates")
@login_required
def add_issue_update(issue_id):
    issue = db.session.get(Issue, issue_id)
    if not issue:
        return fail("Issue not found.", 404)
    data = request.get_json(silent=True) or {}
    message = (data.get("message") or "").strip()
    if len(message) < 4 or len(message) > 500:
        return fail("Update must contain 4–500 characters.")
    db.session.add(IssueUpdate(issue_id=issue.id, user_id=current_user.id, status=issue.status, message=message))
    db.session.commit()
    return jsonify({"ok": True, "updates": [item.to_dict() for item in issue.updates]})


@bp.patch("/issues/<int:issue_id>/status")
@login_required
def update_issue_status(issue_id):
    if getattr(current_user, "role", "citizen") != "admin":
        return fail("Only an administrator can change the official tracking status.", 403)
    issue = db.session.get(Issue, issue_id)
    if not issue:
        return fail("Issue not found.", 404)
    data = request.get_json(silent=True) or {}
    new_status = data.get("status")
    message = (data.get("message") or "").strip()
    responsible_department = (data.get("responsible_department") or "").strip()
    expected_date_text = (data.get("estimated_resolution_date") or "").strip()
    if new_status not in STATUSES:
        return fail("Choose a valid status.")
    if len(responsible_department) > 120:
        return fail("Responsible department must be 120 characters or fewer.")
    expected_date = None
    if expected_date_text:
        try:
            expected_date = date.fromisoformat(expected_date_text)
        except ValueError:
            return fail("Enter a valid estimated resolution date.")
    issue.status = new_status
    if responsible_department:
        issue.responsible_department = responsible_department
    if "estimated_resolution_date" in data:
        issue.estimated_resolution_date = expected_date
    issue.updated_at = datetime.now(timezone.utc)
    default_messages = {
        "open": "The report is open for review.",
        "in_progress": "Work on this issue has been marked as in progress.",
        "resolved": "This issue has been marked as resolved. Community members can still flag it if the problem remains.",
        "needs_review": "This issue needs another review.",
    }
    db.session.add(IssueUpdate(issue_id=issue.id, user_id=current_user.id, status=new_status, message=message or default_messages[new_status]))
    db.session.commit()
    return jsonify({"ok": True, "issue": issue_payload(issue)})


@bp.get("/leaderboard")
def leaderboard():
    rows = db.session.query(User.id, User.name, func.count(Issue.id).label("reports")).outerjoin(Issue, Issue.user_id == User.id).group_by(User.id).order_by(func.count(Issue.id).desc(), User.name.asc()).limit(10).all()
    return jsonify({"ok": True, "leaders": [{"id": r.id, "name": r.name, "reports": r.reports, "badge": "Community Champion" if r.reports >= 5 else "Active Citizen" if r.reports >= 2 else "New Contributor"} for r in rows]})


@bp.get("/notifications")
@login_required
def notifications():
    items = Notification.query.filter_by(user_id=current_user.id).order_by(Notification.created_at.desc()).limit(40).all()
    return jsonify({"ok": True, "notifications": [item.to_dict() for item in items], "unread": sum(1 for item in items if not item.is_read)})


@bp.post("/notifications/check")
@login_required
def check_nearby_notifications():
    lat = parse_float(request.args.get("lat"))
    lon = parse_float(request.args.get("lng"))
    radius = parse_float(request.args.get("radius")) or current_user.notification_radius
    if not valid_coordinates(lat, lon):
        return fail("A valid device location is required.")
    radius = max(100, min(500, int(radius)))
    preferred_categories = json.loads(current_user.notification_categories or "[]")
    # Query a bounding box around the user, then use Haversine for exact distance.
    candidates = nearby_issue_candidates(lat, lon, radius, exclude_user_id=current_user.id).all()
    if preferred_categories:
        candidates = [item for item in candidates if item.category in preferred_categories]
    created = []
    for issue in candidates:
        distance = haversine_m(lat, lon, issue.latitude, issue.longitude)
        if distance <= radius:
            existing = Notification.query.filter_by(user_id=current_user.id, issue_id=issue.id).first()
            if existing:
                continue
            note = Notification(user_id=current_user.id, issue_id=issue.id,
                                title="Civic issue nearby",
                                message=f"{issue.title} is about {round(distance)} m from your current location.")
            db.session.add(note)
            created.append({"issue_id": issue.id, "title": note.title, "message": note.message, "issue_title": issue.title})
    db.session.commit()
    return jsonify({"ok": True, "new_notifications": created, "checked_radius_m": radius})


@bp.post("/notifications/read")
@login_required
def mark_notifications_read():
    data = request.get_json(silent=True) or {}
    notification_id = data.get("id")
    query = Notification.query.filter_by(user_id=current_user.id)
    if notification_id:
        query = query.filter_by(id=notification_id)
    for note in query.all():
        note.is_read = True
    db.session.commit()
    return jsonify({"ok": True})


@bp.patch("/settings")
@login_required
def update_settings():
    data = request.get_json(silent=True) or {}
    radius = data.get("notification_radius", current_user.notification_radius)
    try:
        radius = int(radius)
    except (ValueError, TypeError):
        return fail("Notification radius must be a number.")
    if radius not in {100, 200, 300, 400, 500}:
        return fail("Choose 100, 200, 300, 400 or 500 metres.")
    categories = data.get("notification_categories", json.loads(current_user.notification_categories or "[]"))
    if not isinstance(categories, list) or any(category not in CATEGORIES for category in categories):
        return fail("Choose valid issue categories for your alerts.")
    current_user.notification_radius = radius
    current_user.notification_categories = json.dumps(list(dict.fromkeys(categories)))
    db.session.commit()
    return jsonify({"ok": True, "user": current_user.to_dict()})


@bp.get("/admin/overview")
@login_required
def admin_overview():
    if current_user.role != "admin":
        return fail("Administrator access required.", 403)
    status_counts = {status: Issue.query.filter_by(status=status).count() for status in STATUSES}
    recent = issue_query().limit(20).all()
    return jsonify({"ok": True, "status_counts": status_counts, "recent_issues": [issue_payload(i) for i in recent]})
