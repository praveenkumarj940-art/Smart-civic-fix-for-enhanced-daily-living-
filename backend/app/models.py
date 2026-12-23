from datetime import datetime, timezone
import json
from flask_login import UserMixin
from werkzeug.security import generate_password_hash, check_password_hash
from sqlalchemy import UniqueConstraint
from .extensions import db


def utcnow():
    return datetime.now(timezone.utc)


class User(UserMixin, db.Model):
    __tablename__ = "users"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(80), nullable=False)
    email = db.Column(db.String(160), unique=True, nullable=False, index=True)
    password_hash = db.Column(db.String(255), nullable=False)
    role = db.Column(db.String(20), nullable=False, default="citizen")
    notification_radius = db.Column(db.Integer, nullable=False, default=300)
    notification_categories = db.Column(db.Text, nullable=False, default="[]")
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)

    issues = db.relationship("Issue", backref="reporter", lazy=True)
    verifications = db.relationship("Verification", backref="voter", lazy=True)

    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        return check_password_hash(self.password_hash, password)

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "email": self.email,
            "role": self.role,
            "notification_radius": self.notification_radius,
            "notification_categories": json.loads(self.notification_categories or "[]"),
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class Issue(db.Model):
    __tablename__ = "issues"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    title = db.Column(db.String(120), nullable=False)
    category = db.Column(db.String(40), nullable=False, index=True)
    description = db.Column(db.Text, nullable=False)
    address = db.Column(db.String(220), nullable=False)
    latitude = db.Column(db.Float, nullable=False)
    longitude = db.Column(db.Float, nullable=False)
    severity = db.Column(db.String(20), nullable=False, default="medium")
    status = db.Column(db.String(24), nullable=False, default="open", index=True)
    photo_filename = db.Column(db.String(255))
    responsible_department = db.Column(db.String(120))
    estimated_resolution_date = db.Column(db.Date, nullable=True)
    is_demo = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    updated_at = db.Column(db.DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    verifications = db.relationship("Verification", backref="issue", cascade="all, delete-orphan", lazy=True)
    updates = db.relationship("IssueUpdate", backref="issue", cascade="all, delete-orphan", lazy=True, order_by="IssueUpdate.created_at.desc()")
    saves = db.relationship("SavedIssue", back_populates="issue", cascade="all, delete-orphan", lazy=True)

    def vote_counts(self):
        counts = {"exists": 0, "fixed": 0, "incorrect": 0}
        for item in self.verifications:
            if item.vote in counts:
                counts[item.vote] += 1
        return counts

    def to_dict(self, current_user_id=None, distance_m=None):
        votes = self.vote_counts()
        my_vote = None
        if current_user_id:
            my_vote = next((v.vote for v in self.verifications if v.user_id == current_user_id), None)
        return {
            "id": self.id,
            "title": self.title,
            "category": self.category,
            "description": self.description,
            "address": self.address,
            "latitude": self.latitude,
            "longitude": self.longitude,
            "severity": self.severity,
            "status": self.status,
            "photo_url": f"/uploads/{self.photo_filename}" if self.photo_filename else None,
            "responsible_department": self.responsible_department,
            "estimated_resolution_date": self.estimated_resolution_date.isoformat() if self.estimated_resolution_date else None,
            "is_demo": self.is_demo,
            "reporter": self.reporter.name if self.reporter else "Community member",
            "reporter_id": self.user_id,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
            "votes": votes,
            "my_vote": my_vote,
            "distance_m": round(distance_m) if distance_m is not None else None,
            "updates_count": len(self.updates),
        }


class Verification(db.Model):
    __tablename__ = "verifications"
    __table_args__ = (UniqueConstraint("issue_id", "user_id", name="uq_issue_user_verification"),)

    id = db.Column(db.Integer, primary_key=True)
    issue_id = db.Column(db.Integer, db.ForeignKey("issues.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    vote = db.Column(db.String(20), nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)


class IssueUpdate(db.Model):
    __tablename__ = "issue_updates"

    id = db.Column(db.Integer, primary_key=True)
    issue_id = db.Column(db.Integer, db.ForeignKey("issues.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    status = db.Column(db.String(24), nullable=False)
    message = db.Column(db.String(500), nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)
    author = db.relationship("User", foreign_keys=[user_id], lazy="joined")

    @property
    def author_name(self):
        return self.author.name if self.author else "Smart Civic Fix"

    def to_dict(self):
        return {
            "id": self.id,
            "status": self.status,
            "message": self.message,
            "author": self.author_name,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class SavedIssue(db.Model):
    """A user's private bookmark for a community report."""
    __tablename__ = "saved_issues"
    __table_args__ = (UniqueConstraint("issue_id", "user_id", name="uq_saved_issue_user"),)

    id = db.Column(db.Integer, primary_key=True)
    issue_id = db.Column(db.Integer, db.ForeignKey("issues.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)
    issue = db.relationship("Issue", back_populates="saves", lazy="joined")
    user = db.relationship("User", lazy="joined")


class Notification(db.Model):
    __tablename__ = "notifications"
    __table_args__ = (UniqueConstraint("user_id", "issue_id", name="uq_user_issue_notification"),)

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    issue_id = db.Column(db.Integer, db.ForeignKey("issues.id", ondelete="CASCADE"), nullable=False, index=True)
    title = db.Column(db.String(120), nullable=False)
    message = db.Column(db.String(300), nullable=False)
    is_read = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)
    issue = db.relationship("Issue", foreign_keys=[issue_id], lazy="joined")

    def to_dict(self):
        issue = self.issue
        return {
            "id": self.id,
            "issue_id": self.issue_id,
            "title": self.title,
            "message": self.message,
            "is_read": self.is_read,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "issue_title": issue.title if issue else "Nearby civic issue",
        }
