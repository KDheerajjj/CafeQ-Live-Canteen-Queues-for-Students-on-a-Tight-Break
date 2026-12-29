"""
CafeQ – Flask Login Backend
Run:  python app.py
Requires: flask, python-dotenv, werkzeug
"""

import os
import sqlite3
import re
import time
import threading
from collections import defaultdict
from functools import wraps

from flask import (
    Flask,
    render_template,
    request,
    redirect,
    url_for,
    session,
    jsonify,
    g,
)
from werkzeug.security import check_password_hash
from dotenv import load_dotenv

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
load_dotenv()

app = Flask(__name__)
secret_key = os.environ.get("FLASK_SECRET_KEY", "").strip()
if not secret_key:
    raise RuntimeError("FLASK_SECRET_KEY is not set in environment or .env file.")
app.secret_key = secret_key

# Session cookie hardening
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    PERMANENT_SESSION_LIFETIME=7200,  # 2 hours in seconds
)

DATABASE = os.path.join(os.path.dirname(__file__), "cafeq.db")

# Admin credentials (never sent to client)
ADMIN_USERNAME = os.environ.get("ADMIN_USERNAME", "")
ADMIN_PASSWORD_HASH = os.environ.get("ADMIN_PASSWORD_HASH", "")

# ---------------------------------------------------------------------------
# In-memory rate limiter  {ip: {"count": int, "locked_until": float}}
# ---------------------------------------------------------------------------
_rate_data: dict = defaultdict(lambda: {"count": 0, "locked_until": 0.0})
_rate_lock = threading.Lock()
MAX_ATTEMPTS = 5
LOCKOUT_SECONDS = 300  # 5 minutes


def _ip() -> str:
    """Return the real client IP, respecting X-Forwarded-For if behind a proxy."""
    forwarded = request.headers.get("X-Forwarded-For", "")
    return forwarded.split(",")[0].strip() if forwarded else (request.remote_addr or "unknown")


def _check_rate_limit(ip: str) -> tuple[bool, int]:
    """
    Returns (is_locked, seconds_remaining).
    Call BEFORE processing the login attempt.
    """
    with _rate_lock:
        info = _rate_data[ip]
        now = time.time()
        if info["locked_until"] > now:
            return True, int(info["locked_until"] - now)
        return False, 0


def _record_failed_attempt(ip: str):
    with _rate_lock:
        info = _rate_data[ip]
        info["count"] += 1
        if info["count"] >= MAX_ATTEMPTS:
            info["locked_until"] = time.time() + LOCKOUT_SECONDS
            info["count"] = 0  # reset count so lockout works cleanly


def _reset_rate_limit(ip: str):
    with _rate_lock:
        _rate_data[ip] = {"count": 0, "locked_until": 0.0}


# ---------------------------------------------------------------------------
# Database helpers
# ---------------------------------------------------------------------------
def get_db() -> sqlite3.Connection:
    db = getattr(g, "_database", None)
    if db is None:
        db = g._database = sqlite3.connect(DATABASE)
        db.row_factory = sqlite3.Row
    return db


@app.teardown_appcontext
def close_db(exc=None):
    db = getattr(g, "_database", None)
    if db is not None:
        db.close()


def init_db():
    """Create tables if they don't exist."""
    with app.app_context():
        db = get_db()
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS students (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT    NOT NULL,
                usn       TEXT    NOT NULL UNIQUE,
                email     TEXT    NOT NULL UNIQUE,
                created_at REAL   NOT NULL DEFAULT (strftime('%s','now'))
            )
            """
        )
        db.commit()


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------
USN_PATTERN = re.compile(r"^1R[VZ]\d{2}[A-Z]{2,3}\d{3}$", re.IGNORECASE)
EMAIL_PATTERN = re.compile(r"^[^@\s]+@rvce\.edu\.in$", re.IGNORECASE)


def validate_usn(usn: str) -> bool:
    return bool(USN_PATTERN.match(usn.strip()))


def validate_email(email: str) -> bool:
    return bool(EMAIL_PATTERN.match(email.strip()))


# ---------------------------------------------------------------------------
# Auth decorators
# ---------------------------------------------------------------------------
def student_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if session.get("role") != "student":
            return redirect(url_for("login"))
        return f(*args, **kwargs)
    return decorated


def admin_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if session.get("role") != "admin":
            return redirect(url_for("login"))
        return f(*args, **kwargs)
    return decorated


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@app.route("/")
def index():
    return redirect(url_for("login"))


@app.route("/login", methods=["GET"])
def login():
    # If already logged in, bounce to the right dashboard
    role = session.get("role")
    if role == "student":
        return redirect(url_for("student_dashboard"))
    if role == "admin":
        return redirect(url_for("admin_dashboard"))
    return render_template("login.html")


# ------------------------------------------------------------------
# Student login (POST /api/login/student)
# ------------------------------------------------------------------
@app.route("/api/login/student", methods=["POST"])
def api_login_student():
    raw = request.get_json(silent=True)
    data = raw if isinstance(raw, dict) else {}
    full_name = str(data.get("full_name") or "").strip()
    usn = str(data.get("usn") or "").strip().upper()
    email = str(data.get("email") or "").strip().lower()

    errors = {}

    if not full_name:
        errors["full_name"] = "Full name is required."
    elif len(full_name) < 2:
        errors["full_name"] = "Name must be at least 2 characters."

    if not usn:
        errors["usn"] = "USN is required."
    elif not validate_usn(usn):
        errors["usn"] = "Invalid USN — e.g. 1RV25CS059, 1RV26EC012, 1RZ25CS001."

    if not email:
        errors["email"] = "College email is required."
    elif not validate_email(email):
        errors["email"] = "Email must end with @rvce.edu.in."

    if errors:
        return jsonify({"ok": False, "errors": errors}), 400

    db = get_db()
    student = db.execute(
        "SELECT * FROM students WHERE usn = ?", (usn,)
    ).fetchone()

    if student is None:
        # First login — create record
        try:
            db.execute(
                "INSERT INTO students (full_name, usn, email) VALUES (?, ?, ?)",
                (full_name, usn, email),
            )
            db.commit()
        except sqlite3.IntegrityError:
            return jsonify({
                "ok": False,
                "errors": {"email": "This email is already registered to another USN."}
            }), 400
        display_name = full_name
    else:
        # Returning student — verify email matches (soft check)
        if student["email"] != email:
            return jsonify({
                "ok": False,
                "errors": {"email": "Email does not match our records for this USN."}
            }), 400
        display_name = student["full_name"]

    session.permanent = True
    session["role"] = "student"
    session["usn"] = usn
    session["name"] = display_name

    return jsonify({"ok": True, "redirect": url_for("student_dashboard")})


# ------------------------------------------------------------------
# Admin login (POST /api/login/admin)
# ------------------------------------------------------------------
@app.route("/api/login/admin", methods=["POST"])
def api_login_admin():
    ip = _ip()
    locked, remaining = _check_rate_limit(ip)
    if locked:
        return jsonify({
            "ok": False,
            "errors": {"__global": f"Too many failed attempts. Try again in {remaining} seconds."}
        }), 429

    raw = request.get_json(silent=True)
    data = raw if isinstance(raw, dict) else {}
    username = str(data.get("username") or "").strip()
    password = data.get("password")
    if not isinstance(password, str):
        password = ""

    # Always run check_password_hash to prevent timing-based enumeration
    username_ok = username == ADMIN_USERNAME and bool(ADMIN_USERNAME)
    try:
        hash_ok = check_password_hash(ADMIN_PASSWORD_HASH, password) if ADMIN_PASSWORD_HASH else False
    except (ValueError, TypeError):
        hash_ok = False

    if not (username_ok and hash_ok):
        _record_failed_attempt(ip)
        _, remaining = _check_rate_limit(ip)
        msg = "Invalid credentials."
        if remaining:
            msg = f"Too many failed attempts. Try again in {remaining} seconds."
        return jsonify({"ok": False, "errors": {"__global": msg}}), 401

    # Success
    _reset_rate_limit(ip)
    session.permanent = True
    session["role"] = "admin"
    session["admin"] = True

    return jsonify({"ok": True, "redirect": url_for("admin_dashboard")})


# ------------------------------------------------------------------
# Protected pages (placeholder)
# ------------------------------------------------------------------
@app.route("/student")
@student_required
def student_dashboard():
    name = session.get("name", "Student")
    return render_template("student.html", name=name)


@app.route("/admin")
@admin_required
def admin_dashboard():
    return render_template("admin.html")


# ------------------------------------------------------------------
# Logout
# ------------------------------------------------------------------
@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login"))


# ---------------------------------------------------------------------------
# Boot
# ---------------------------------------------------------------------------
init_db()

if __name__ == "__main__":
    app.run(debug=True, port=5000)
