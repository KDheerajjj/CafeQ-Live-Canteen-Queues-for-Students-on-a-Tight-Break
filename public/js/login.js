/**
 * login.js — CafeQ login page logic
 *
 * Student: identity stored in localStorage (no server, no Firebase Auth).
 *   Keys: cafeq.student.name, cafeq.student.usn, cafeq.student.email
 *
 * Admin: Firebase Auth email/password sign-in. After sign-in, admin.js checks
 *   the Firestore `admins/{uid}` document to confirm admin privileges.
 *
 * Validation mirrors the spec:
 *   USN  — /^1R[VZ]\d{2}[A-Z]{2,3}\d{3}$/i
 *   Email — must end in @rvce.edu.in
 */

"use strict";

import { getFirebase } from "./firebase-init.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const USN_RE = /^1R[VZ]\d{2}[A-Z]{2,3}\d{3}$/i;
const EMAIL_DOMAIN = "@rvce.edu.in";

const STUDENT_KEY = {
  name:  "cafeq.student.name",
  usn:   "cafeq.student.usn",
  email: "cafeq.student.email",
};
const ADMIN_SESSION_KEY = "cafeq.admin.authed"; // flag set after admin signs in

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

function validateUSN(usn) {
  return USN_RE.test(usn.trim());
}
function validateEmail(email) {
  const e = email.trim().toLowerCase();
  return e.endsWith(EMAIL_DOMAIN) && e.length > EMAIL_DOMAIN.length;
}

function setFieldError(inputEl, errEl, msg) {
  inputEl.classList.toggle("lf-has-error", !!msg);
  errEl.textContent = msg || "";
}
function clearFieldError(inputEl, errEl) {
  setFieldError(inputEl, errEl, "");
}

function showGlobal(el, msg) {
  el.textContent = msg;
  el.hidden = false;
}
function hideGlobal(el) {
  el.textContent = "";
  el.hidden = true;
}

function setLoading(btn, on) {
  btn.disabled = on;
  btn.classList.toggle("is-loading", on);
  btn.setAttribute("aria-busy", String(on));
}

/** Redirect to a page, keeping ?from= so back-links work. */
function navigate(path) {
  window.location.href = path;
}

// ---------------------------------------------------------------------------
// If already authed, bounce straight to the right destination
// ---------------------------------------------------------------------------
(function checkAlreadyLoggedIn() {
  // Student: localStorage has name + usn
  if (localStorage.getItem(STUDENT_KEY.usn) && localStorage.getItem(STUDENT_KEY.name)) {
    // Check the URL for a ?from= param (guards redirected there after sign-out)
    const from = new URLSearchParams(location.search).get("from");
    if (!from || from.startsWith("/login")) {
      navigate("./index.html");
    }
  }
})();

// ---------------------------------------------------------------------------
// Tab switching (keyboard-accessible)
// ---------------------------------------------------------------------------
(function initTabs() {
  const tabs = [
    { btn: $("tab-student"), panel: $("panel-student") },
    { btn: $("tab-admin"),   panel: $("panel-admin") },
  ];

  function activate(i) {
    tabs.forEach(({ btn, panel }, j) => {
      const active = i === j;
      btn.classList.toggle("login-tab--active", active);
      btn.setAttribute("aria-selected", String(active));
      btn.tabIndex = active ? 0 : -1;
      panel.hidden = !active;
      if (active) {
        // Re-trigger the panel-in animation
        panel.style.animation = "none";
        panel.offsetHeight; // force reflow
        panel.style.animation = "";
      }
    });
  }

  tabs.forEach(({ btn }, i) => {
    btn.addEventListener("click", () => activate(i));
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") { activate((i + 1) % 2); tabs[(i + 1) % 2].btn.focus(); }
      if (e.key === "ArrowLeft")  { activate((i + 1) % 2); tabs[(i + 1) % 2].btn.focus(); }
    });
  });

  // Auto-activate tab from ?tab= query param (e.g. admin.js redirects with ?tab=admin)
  const tabParam = new URLSearchParams(location.search).get("tab");
  if (tabParam === "admin") activate(1);
})();

// ---------------------------------------------------------------------------
// Password show/hide toggle
// ---------------------------------------------------------------------------
(function initPwToggle() {
  const btn      = $("toggle-pw");
  const input    = $("a-password");
  const eyeShow  = btn?.querySelector(".icon-eye");
  const eyeHide  = btn?.querySelector(".icon-eye-off");
  if (!btn || !input) return;

  btn.addEventListener("click", () => {
    const hidden = input.type === "password";
    input.type = hidden ? "text" : "password";
    eyeShow.style.display = hidden ? "none" : "";
    eyeHide.style.display = hidden ? "" : "none";
    btn.setAttribute("aria-label", hidden ? "Hide password" : "Show password");
    btn.setAttribute("aria-pressed", String(hidden));
    input.focus();
  });
})();

// ---------------------------------------------------------------------------
// Student form
// ---------------------------------------------------------------------------
(function initStudentForm() {
  const form      = $("form-student");
  const nameInput = $("s-name");   const nameErr  = $("s-name-err");
  const usnInput  = $("s-usn");    const usnErr   = $("s-usn-err");
  const emailInput= $("s-email");  const emailErr = $("s-email-err");
  const globalErr = $("s-global-err");
  const btn       = $("btn-student");

  // Auto-uppercase USN as user types
  usnInput.addEventListener("input", () => {
    usnInput.value = usnInput.value.toUpperCase();
    if (usnInput.classList.contains("lf-has-error") && validateUSN(usnInput.value)) {
      clearFieldError(usnInput, usnErr);
    }
  });

  // Live email domain hint on blur
  emailInput.addEventListener("blur", () => {
    if (emailInput.value && !validateEmail(emailInput.value)) {
      setFieldError(emailInput, emailErr, "Must end with @rvce.edu.in");
    }
  });
  emailInput.addEventListener("input", () => {
    if (emailInput.classList.contains("lf-has-error") && validateEmail(emailInput.value)) {
      clearFieldError(emailInput, emailErr);
    }
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    hideGlobal(globalErr);

    const name  = nameInput.value.trim();
    const usn   = usnInput.value.trim().toUpperCase();
    const email = emailInput.value.trim().toLowerCase();

    // Client-side validation
    let valid = true;
    if (!name || name.length < 2) {
      setFieldError(nameInput, nameErr, name ? "Name must be at least 2 characters." : "Full name is required.");
      valid = false;
    } else { clearFieldError(nameInput, nameErr); }

    if (!usn) {
      setFieldError(usnInput, usnErr, "USN is required.");
      valid = false;
    } else if (!validateUSN(usn)) {
      setFieldError(usnInput, usnErr, "Invalid USN — e.g. 1RV25CS059, 1RV26EC012, 1RZ25CS001");
      valid = false;
    } else { clearFieldError(usnInput, usnErr); }

    if (!email) {
      setFieldError(emailInput, emailErr, "College email is required.");
      valid = false;
    } else if (!validateEmail(email)) {
      setFieldError(emailInput, emailErr, "Must end with @rvce.edu.in");
      valid = false;
    } else { clearFieldError(emailInput, emailErr); }

    if (!valid) {
      // Focus the first errored field
      form.querySelector(".lf-has-error")?.focus();
      return;
    }

    // Check for USN conflict: if a different USN is already stored, warn + allow override
    const storedUsn = localStorage.getItem(STUDENT_KEY.usn);
    if (storedUsn && storedUsn !== usn) {
      // Different USN on same device — clear old data and proceed
      Object.values(STUDENT_KEY).forEach((k) => localStorage.removeItem(k));
    }

    setLoading(btn, true);
    try {
      // Store in localStorage (no server call needed for student identity)
      localStorage.setItem(STUDENT_KEY.name,  name);
      localStorage.setItem(STUDENT_KEY.usn,   usn);
      localStorage.setItem(STUDENT_KEY.email, email);
      navigate("./index.html");
    } catch (err) {
      showGlobal(globalErr, "Could not save your details. Try clearing site storage.");
      setLoading(btn, false);
    }
  });
})();

// ---------------------------------------------------------------------------
// Admin form — Firebase Auth email/password
// ---------------------------------------------------------------------------
(function initAdminForm() {
  const form       = $("form-admin");
  const emailInput = $("a-email");    const emailErr  = $("a-email-err");
  const pwInput    = $("a-password"); const pwErr     = $("a-password-err");
  const globalErr  = $("a-global-err");
  const btn        = $("btn-admin");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideGlobal(globalErr);

    const email = emailInput.value.trim();
    const pw    = pwInput.value;

    // Basic client-side presence checks only (email format, non-empty pw)
    let valid = true;
    if (!email) {
      setFieldError(emailInput, emailErr, "Email is required.");
      valid = false;
    } else { clearFieldError(emailInput, emailErr); }

    if (!pw) {
      setFieldError(pwInput, pwErr, "Password is required.");
      valid = false;
    } else { clearFieldError(pwInput, pwErr); }

    if (!valid) { form.querySelector(".lf-has-error")?.focus(); return; }

    setLoading(btn, true);

    try {
      const { auth, authMod } = await getFirebase();
      await authMod.signInWithEmailAndPassword(auth, email, pw);
      // Admin check (admins/{uid} document) is performed in admin.js.
      // We just navigate there; admin.js will redirect back to /login if not authorised.
      navigate("./admin.html");
    } catch (err) {
      // Map Firebase error codes to user-friendly messages
      const code = err.code || "";
      let msg;
      if (
        code === "auth/user-not-found" ||
        code === "auth/wrong-password" ||
        code === "auth/invalid-credential" ||
        code === "auth/invalid-email"
      ) {
        // Generic message — don't reveal which field was wrong
        msg = "Invalid credentials.";
      } else if (code === "auth/too-many-requests") {
        msg = "Too many failed attempts. Please wait a few minutes and try again.";
      } else if (code === "auth/network-request-failed") {
        msg = "Network error — check your connection.";
      } else {
        msg = "Sign-in failed. Please try again.";
      }
      showGlobal(globalErr, msg);
      setLoading(btn, false);
    }
  });
})();
