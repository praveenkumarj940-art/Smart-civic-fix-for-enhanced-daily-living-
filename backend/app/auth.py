"""Authentication and account-management API routes."""

import re

from flask import Blueprint, jsonify, request
from flask_login import current_user, login_user, logout_user, login_required
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError

from .extensions import db, limiter
from .models import User

bp = Blueprint("auth", __name__, url_prefix="/api/auth")

EMAIL_PATTERN = re.compile(
    r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@"
    r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$"
)


def error(message, status=400):
    return jsonify({"ok": False, "error": message}), status


def validate_password(password):
    """Return a user-facing error for a password that fails the app policy."""
    if not isinstance(password, str) or not 8 <= len(password) <= 128:
        return "Password must contain 8–128 characters."
    if not re.search(r"[A-Z]", password):
        return "Password must include at least one uppercase letter."
    if not re.search(r"[a-z]", password):
        return "Password must include at least one lowercase letter."
    if not re.search(r"[0-9]", password):
        return "Password must include at least one number."
    if not re.search(r"[^A-Za-z0-9]", password):
        return "Password must include at least one special character."
    return None


@bp.post("/register")
@limiter.limit("5 per hour")
def register():
    data = request.get_json(silent=True) or {}
    name_value = data.get("name")
    email_value = data.get("email")
    name = name_value.strip() if isinstance(name_value, str) else ""
    email = email_value.strip().lower() if isinstance(email_value, str) else ""
    password = data.get("password") or ""

    if len(name) < 2 or len(name) > 80:
        return error("Name must contain 2–80 characters.")
    if len(email) > 160 or not EMAIL_PATTERN.fullmatch(email):
        return error("Enter a valid email address.")
    password_error = validate_password(password)
    if password_error:
        return error(password_error)
    if User.query.filter(func.lower(User.email) == email).first():
        return error("An account with this email already exists.", 409)

    user = User(name=name, email=email)
    user.set_password(password)
    db.session.add(user)
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        return error("An account with this email already exists.", 409)

    remember = data.get("remember", True)
    if not isinstance(remember, bool):
        remember = True
    login_user(user, remember=remember)
    return jsonify({"ok": True, "user": user.to_dict()}), 201


@bp.post("/login")
@limiter.limit("5 per minute")
def login():
    data = request.get_json(silent=True) or {}
    email_value = data.get("email")
    email = email_value.strip().lower() if isinstance(email_value, str) else ""
    password = data.get("password") or ""
    if not isinstance(password, str) or not password or len(password) > 128:
        return error("Email or password is incorrect.", 401)

    user = User.query.filter(func.lower(User.email) == email).first()
    if not user or not user.check_password(password):
        return error("Email or password is incorrect.", 401)

    remember = data.get("remember", True)
    if not isinstance(remember, bool):
        remember = True
    login_user(user, remember=remember)
    return jsonify({"ok": True, "user": user.to_dict()})


@bp.patch("/profile")
@limiter.limit("10 per hour")
@login_required
def update_profile():
    data = request.get_json(silent=True) or {}
    name_value = data.get("name")
    name = name_value.strip() if isinstance(name_value, str) else ""
    if len(name) < 2 or len(name) > 80:
        return error("Display name must contain 2–80 characters.")
    current_user.name = name
    db.session.commit()
    return jsonify({"ok": True, "user": current_user.to_dict()})


@bp.post("/change-password")
@login_required
@limiter.limit("5 per hour")
def change_password():
    data = request.get_json(silent=True) or {}
    current_password = data.get("current_password") or ""
    new_password = data.get("new_password") or ""

    if not isinstance(current_password, str) or not current_password:
        return error("Enter your current password.")
    if not current_user.check_password(current_password):
        return error("Your current password is incorrect.", 403)
    password_error = validate_password(new_password)
    if password_error:
        return error(password_error)
    if current_user.check_password(new_password):
        return error("Choose a new password that is different from your current password.")

    current_user.set_password(new_password)
    db.session.commit()
    return jsonify({"ok": True, "message": "Password updated successfully."})


@bp.post("/logout")
@login_required
def logout():
    logout_user()
    return jsonify({"ok": True})


@bp.get("/me")
def me():
    if not current_user.is_authenticated:
        return jsonify({"authenticated": False, "user": None})
    return jsonify({"authenticated": True, "user": current_user.to_dict()})
