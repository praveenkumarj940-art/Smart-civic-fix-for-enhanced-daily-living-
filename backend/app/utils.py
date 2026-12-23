"""Small shared utilities for validation, file storage and geospatial distance."""

import math
import uuid
from datetime import datetime
from pathlib import Path

from flask import current_app
from werkzeug.utils import secure_filename

ALLOWED_IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "webp"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024


def allowed_image(filename):
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_IMAGE_EXTENSIONS


def _image_signature_matches(extension, header):
    extension = extension.lower()
    if extension == "png":
        return header.startswith(b"\x89PNG\r\n\x1a\n")
    if extension in {"jpg", "jpeg"}:
        return header.startswith(b"\xff\xd8\xff")
    if extension == "webp":
        return len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP"
    return False


def save_issue_image(file_storage):
    """Save a single allow-listed image using a random server-side filename."""
    if not file_storage or not file_storage.filename:
        return None
    original_name = secure_filename(file_storage.filename)
    if not original_name or not allowed_image(original_name):
        raise ValueError("Please upload a PNG, JPG, JPEG or WEBP image.")

    extension = original_name.rsplit(".", 1)[1].lower()
    stream = file_storage.stream
    stream.seek(0, 2)
    size = stream.tell()
    stream.seek(0)
    if size > MAX_IMAGE_BYTES:
        raise ValueError("Image must be 5 MB or smaller.")
    header = stream.read(12)
    stream.seek(0)
    if not _image_signature_matches(extension, header):
        raise ValueError("The selected file does not appear to be a valid image of that type.")

    filename = secure_filename(f"{uuid.uuid4().hex}.{extension}")
    destination = Path(current_app.config["UPLOAD_FOLDER"]) / filename
    file_storage.save(destination)
    return filename


def haversine_m(lat1, lon1, lat2, lon2):
    """Great-circle distance between two GPS points, in metres."""
    earth_radius_m = 6_371_000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlon / 2) ** 2
    return 2 * earth_radius_m * math.asin(math.sqrt(a))


def parse_float(value):
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def valid_coordinates(lat, lon):
    return lat is not None and lon is not None and -90 <= lat <= 90 and -180 <= lon <= 180


def time_ago(value):
    if not value:
        return "Recently"
    now = datetime.now(value.tzinfo) if value.tzinfo else datetime.utcnow()
    seconds = max(0, int((now - value).total_seconds()))
    if seconds < 60:
        return "Just now"
    if seconds < 3600:
        return f"{seconds // 60}m ago"
    if seconds < 86400:
        return f"{seconds // 3600}h ago"
    return f"{seconds // 86400}d ago"
