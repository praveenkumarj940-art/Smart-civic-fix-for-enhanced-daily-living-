import os
from pathlib import Path
from flask import Flask, jsonify, send_from_directory, request, current_app
from flask_wtf.csrf import CSRFError, generate_csrf
from werkzeug.exceptions import HTTPException
from flask_login import current_user
from .extensions import db, login_manager, migrate, limiter, csrf
from .models import User, Issue, IssueUpdate


def create_app():
    project_root = Path(__file__).resolve().parents[2]
    # Load local development settings from .env when python-dotenv is installed.
    # Process environment variables always take precedence over the file.
    try:
        from dotenv import load_dotenv
        load_dotenv(project_root / ".env", override=False)
    except ImportError:
        pass
    frontend_dir = project_root / "frontend"
    uploads_dir = project_root / "backend" / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    instance_dir = project_root / "backend" / "instance"
    instance_dir.mkdir(parents=True, exist_ok=True)

    app = Flask(__name__)
    secret_key = os.getenv("SECRET_KEY", "").strip()

    if not secret_key:
        raise RuntimeError(
            "SECRET_KEY is missing. Configure it in your .env file."
        )
    database_url = os.getenv("DATABASE_URL", f"sqlite:///{(instance_dir / 'smart_civic_fix.db').as_posix()}")
    engine_options = {"pool_pre_ping": True}
    if database_url.startswith("sqlite:"):
        engine_options["connect_args"] = {"timeout": 20, "check_same_thread": False}
    app.config.update(
        SECRET_KEY=secret_key,
        GOOGLE_MAPS_API_KEY=os.getenv("GOOGLE_MAPS_API_KEY", "").strip(),
        GOOGLE_MAPS_MAP_ID=os.getenv("GOOGLE_MAPS_MAP_ID", "DEMO_MAP_ID").strip() or "DEMO_MAP_ID",
        SQLALCHEMY_DATABASE_URI=database_url,
        SQLALCHEMY_ENGINE_OPTIONS=engine_options,
        SQLALCHEMY_TRACK_MODIFICATIONS=False,
        MAX_CONTENT_LENGTH=(5 * 1024 * 1024) + (256 * 1024),  # file limit + multipart form overhead
        UPLOAD_FOLDER=uploads_dir,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.getenv("COOKIE_SECURE", "false").lower() == "true",
        REMEMBER_COOKIE_HTTPONLY=True,
        REMEMBER_COOKIE_SAMESITE="Lax",
        REMEMBER_COOKIE_SECURE=os.getenv(
            "COOKIE_SECURE", "false"
            ).lower() == "true",
        RATELIMIT_STORAGE_URI=os.getenv(
            "RATELIMIT_STORAGE_URI", "memory://"
        ),
        RATELIMIT_HEADERS_ENABLED=True,
    )

    db.init_app(app)
    login_manager.init_app(app)
    migrate.init_app(app, db)
    limiter.init_app(app)
    csrf.init_app(app)
    login_manager.login_view = None

    from .auth import bp as auth_bp
    from .api import bp as api_bp
    app.register_blueprint(auth_bp)
    app.register_blueprint(api_bp)
    @app.get("/api/csrf-token")
    def get_csrf_token():
        return jsonify({
            "ok": True,
            "csrfToken": generate_csrf()
       })

    @login_manager.user_loader
    def load_user(user_id):
        return db.session.get(User, int(user_id))

    @login_manager.unauthorized_handler
    def unauthorized():
        if request.path.startswith("/api/"):
            return jsonify({"ok": False, "error": "Please sign in to use this feature."}), 401
        return send_from_directory(frontend_dir, "index.html")

    @app.get("/")
    def index():
        return send_from_directory(frontend_dir, "index.html")

    @app.get("/css/<path:filename>")
    def frontend_css(filename):
        return send_from_directory(frontend_dir / "css", filename)

    @app.get("/js/<path:filename>")
    def frontend_js(filename):
        return send_from_directory(frontend_dir / "js", filename)

    @app.get("/assets/<path:filename>")
    def frontend_assets(filename):
        return send_from_directory(frontend_dir / "assets", filename)

    @app.get("/uploads/<path:filename>")
    def uploaded_file(filename):
        return send_from_directory(uploads_dir, filename)

    @app.errorhandler(413)
    def too_large(_error):
        return jsonify({"ok": False, "error": "The upload is too large. Keep each image at or below 5 MB."}), 413
    @app.errorhandler(CSRFError)
    def handle_csrf_error(error):
        if request.path.startswith("/api/"):
            return jsonify({
                "ok": False,
                "error": "Security token missing or expired. Refresh the page and try again."
                }), 400

        return "Security token missing or expired.", 400
    @app.errorhandler(HTTPException)
    def handle_http_exception(error):
        if request.path.startswith("/api/"):
            return jsonify({"ok": False, "error": error.description}), error.code
        return error

    @app.errorhandler(Exception)
    def handle_unexpected_exception(error):
        db.session.rollback()
        app.logger.exception("Unhandled application error: %s", error)
        if request.path.startswith("/api/"):
            return jsonify({"ok": False, "error": "An unexpected server error occurred. Check the Flask terminal for details, then retry."}), 500
        return "An unexpected server error occurred.", 500

    @app.errorhandler(404)
    def not_found(_error):
        if request.path.startswith('/api/'):
            return jsonify({"ok": False, "error": "Resource not found."}), 404
        return send_from_directory(frontend_dir, "index.html")

    with app.app_context():
        db.create_all()
        seed_demo_data()

    return app


def seed_demo_data():
    """Create local demo accounts and sample reports when explicitly enabled."""
    enabled = os.getenv("SEED_DEMO_DATA", "false").strip().lower() in {"1", "true", "yes", "on"}
    if not enabled:
        current_app.logger.info("Demo data seeding is disabled.")
        return

    from .models import User, Issue, IssueUpdate
    citizen_email = os.getenv("DEMO_CITIZEN_EMAIL")
    citizen_password = os.getenv("DEMO_CITIZEN_PASSWORD")
    admin_email = os.getenv("DEMO_ADMIN_EMAIL")
    admin_password = os.getenv("DEMO_ADMIN_PASSWORD")

    if not all([citizen_email, citizen_password, admin_email, admin_password]):
        current_app.logger.warning(
            "Demo seeding skipped: demo credentials are not configured."
       )
        return

    citizen = User.query.filter_by(email=citizen_email.lower()).first()
    if not citizen:
        citizen = User(name="Demo Citizen", email=citizen_email.lower())
        citizen.set_password(citizen_password)
        db.session.add(citizen)
        db.session.flush()
    admin = User.query.filter_by(email=admin_email.lower()).first()
    if not admin:
        admin = User(name="Civic Moderator", email=admin_email.lower(), role="admin")
        admin.set_password(admin_password)
        db.session.add(admin)
        db.session.flush()

    if Issue.query.count() == 0:
        samples = [
            ("Pothole near junction", "Roads & footpaths", "A sample report showing how road damage appears in the community feed. Please treat this as illustrative demo data.", "Demo location · Bengaluru", 12.9718, 77.5946, "high", "open"),
            ("Waste collection needed", "Waste & cleanliness", "Illustrative report for a waste collection point that needs attention from the local community.", "Demo location · Central Bengaluru", 12.9730, 77.5970, "medium", "in_progress"),
            ("Streetlight not working", "Streetlights", "Sample report used to demonstrate community verification and issue status tracking.", "Demo location · Bengaluru", 12.9698, 77.5924, "medium", "open"),
            ("Waterlogging after rain", "Water & drainage", "A demonstration issue showing how a critical local concern can be shared with nearby users.", "Demo location · Bengaluru", 12.9740, 77.5918, "critical", "needs_review"),
        ]
        for title, category, description, address, lat, lon, severity, status in samples:
            issue = Issue(user_id=citizen.id, title=title, category=category, description=description,
                          address=address, latitude=lat, longitude=lon, severity=severity, status=status, is_demo=True)
            db.session.add(issue)
            db.session.flush()
            db.session.add(IssueUpdate(issue_id=issue.id, user_id=citizen.id, status=status,
                                       message="Illustrative sample report. This is demo data, not a live civic complaint."))
    db.session.commit()
