/**
 * CafeQ – Login Page JS
 * Handles: tab switching, client-side validation, form submission (fetch),
 *          password show/hide, loading states, inline error display.
 *
 * Zero dependencies. Vanilla ES2020.
 */

"use strict";

// ---------------------------------------------------------------------------
// USN & email validation (mirrors server-side rules)
// ---------------------------------------------------------------------------
const USN_RE = /^1R[VZ]\d{2}[A-Z]{2,3}\d{3}$/i;
const EMAIL_RE = /^[^@\s]+@rvce\.edu\.in$/i;

function validateUSN(usn) {
  return USN_RE.test(usn.trim());
}

function validateEmail(email) {
  return EMAIL_RE.test(email.trim());
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------
function qs(selector, root = document) {
  return root.querySelector(selector);
}

function setError(inputEl, errorEl, msg) {
  inputEl.classList.toggle("has-error", !!msg);
  errorEl.textContent = msg || "";
}

function clearErrors(form) {
  form.querySelectorAll(".field-input").forEach((el) => el.classList.remove("has-error"));
  form.querySelectorAll(".field-error").forEach((el) => (el.textContent = ""));
  const global = form.querySelector(".global-error");
  if (global) {
    global.hidden = true;
    global.textContent = "";
  }
}

function showGlobalError(form, msg) {
  const el = form.querySelector(".global-error");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
}

function setLoading(btn, loading) {
  btn.disabled = loading;
  btn.classList.toggle("is-loading", loading);
  btn.setAttribute("aria-busy", String(loading));
}

// ---------------------------------------------------------------------------
// Tab switching
// ---------------------------------------------------------------------------
(function initTabs() {
  const tabs = [
    { btn: qs("#tab-student"), panel: qs("#panel-student") },
    { btn: qs("#tab-admin"),   panel: qs("#panel-admin") },
  ];

  function activateTab(index) {
    tabs.forEach(({ btn, panel }, i) => {
      const active = i === index;
      btn.classList.toggle("tab-btn--active", active);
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
    btn.addEventListener("click", () => activateTab(i));

    // Arrow-key keyboard navigation for the tab list
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") { activateTab((i + 1) % tabs.length); tabs[(i + 1) % tabs.length].btn.focus(); }
      if (e.key === "ArrowLeft")  { activateTab((i - 1 + tabs.length) % tabs.length); tabs[(i - 1 + tabs.length) % tabs.length].btn.focus(); }
    });
  });
})();

// ---------------------------------------------------------------------------
// Password show / hide
// ---------------------------------------------------------------------------
(function initPasswordToggle() {
  const btn      = qs("#toggle-password");
  const input    = qs("#a-password");
  const iconShow = qs(".icon-eye",     btn);
  const iconHide = qs(".icon-eye-off", btn);

  if (!btn || !input) return;

  btn.addEventListener("click", () => {
    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";
    iconShow.style.display = isHidden ? "none" : "";
    iconHide.style.display = isHidden ? "" : "none";
    btn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
    btn.setAttribute("aria-pressed", String(isHidden));
    input.focus();
  });
})();

// ---------------------------------------------------------------------------
// Generic fetch-based form submission
// ---------------------------------------------------------------------------
async function submitForm({ form, endpoint, validate, btnId }) {
  const btn = qs(`#${btnId}`);
  clearErrors(form);

  // Client-side validation
  const errors = validate(form);
  if (Object.keys(errors).length) {
    Object.entries(errors).forEach(([field, msg]) => {
      const input = form.querySelector(`[name="${field}"]`);
      const error = form.querySelector(`#${input?.id}-err`);
      if (input && error) setError(input, error, msg);
    });
    // Focus the first errored field
    const firstErr = form.querySelector(".has-error");
    if (firstErr) firstErr.focus();
    return;
  }

  // Build payload
  const payload = {};
  new FormData(form).forEach((val, key) => { payload[key] = val.toString().trim(); });

  setLoading(btn, true);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      credentials: "same-origin",
    });

    let data;
    try {
      data = await res.json();
    } catch {
      showGlobalError(form, "Unexpected server response. Please try again.");
      return;
    }

    if (data.ok && data.redirect) {
      window.location.href = data.redirect;
      return; // keep button in loading state during navigation
    }

    if (data.errors) {
      let hasFieldError = false;
      Object.entries(data.errors).forEach(([field, msg]) => {
        if (field === "__global") return;
        const input = form.querySelector(`[name="${field}"]`);
        const error = form.querySelector(`#${input?.id}-err`);
        if (input && error) {
          setError(input, error, msg);
          hasFieldError = true;
        }
      });

      if (data.errors.__global) {
        showGlobalError(form, data.errors.__global);
      } else if (!hasFieldError) {
        showGlobalError(form, "Something went wrong. Please try again.");
      }
    }
  } catch (err) {
    console.error("Login request failed:", err);
    showGlobalError(form, "Network error — please check your connection.");
  } finally {
    setLoading(btn, false);
  }
}

// ---------------------------------------------------------------------------
// Student form
// ---------------------------------------------------------------------------
(function initStudentForm() {
  const form = qs("#form-student");
  if (!form) return;

  function validate(form) {
    const errors = {};
    const name  = form.querySelector("[name='full_name']").value.trim();
    const usn   = form.querySelector("[name='usn']").value.trim();
    const email = form.querySelector("[name='email']").value.trim();

    if (!name) {
      errors.full_name = "Full name is required.";
    } else if (name.length < 2) {
      errors.full_name = "Name must be at least 2 characters.";
    }

    if (!usn) {
      errors.usn = "USN is required.";
    } else if (!validateUSN(usn)) {
      errors.usn = "Invalid USN — e.g. 1RV25CS059, 1RV26EC012, 1RZ25CS001";
    }

    if (!email) {
      errors.email = "College email is required.";
    } else if (!validateEmail(email)) {
      errors.email = "Must end with @rvce.edu.in";
    }

    return errors;
  }

  // Live USN input: uppercase without jumping cursor
  const usnInput = form.querySelector("[name='usn']");
  usnInput.addEventListener("input", () => {
    const start = usnInput.selectionStart;
    const end = usnInput.selectionEnd;
    usnInput.value = usnInput.value.toUpperCase();
    if (start !== null && end !== null) {
      usnInput.setSelectionRange(start, end);
    }
  });

  // Live email domain enforcement hint
  const emailInput = form.querySelector("[name='email']");
  emailInput.addEventListener("blur", () => {
    if (emailInput.value && !validateEmail(emailInput.value)) {
      const errEl = qs("#s-email-err");
      setError(emailInput, errEl, "Must end with @rvce.edu.in");
    }
  });
  emailInput.addEventListener("input", () => {
    if (emailInput.classList.contains("has-error") && validateEmail(emailInput.value)) {
      const errEl = qs("#s-email-err");
      setError(emailInput, errEl, "");
    }
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    submitForm({
      form,
      endpoint: "/api/login/student",
      validate,
      btnId: "btn-student",
    });
  });
})();

// ---------------------------------------------------------------------------
// Admin form
// ---------------------------------------------------------------------------
(function initAdminForm() {
  const form = qs("#form-admin");
  if (!form) return;

  function validate(form) {
    const errors = {};
    const username = form.querySelector("[name='username']").value.trim();
    const password = form.querySelector("[name='password']").value;

    if (!username) errors.username = "Username is required.";
    if (!password) errors.password = "Password is required.";

    return errors;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    submitForm({
      form,
      endpoint: "/api/login/admin",
      validate,
      btnId: "btn-admin",
    });
  });
})();
