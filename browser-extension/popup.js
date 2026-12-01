/**
 * CareerGroove Job Capture — v2 popup.
 *
 * Flow:
 * 1. User clicks extension button on any job page
 * 2. Capture page content → POST /api/capture
 * 3. If score >= 85: auto-import, show "Imported automatically"
 * 4. If score < 85: show review card with strengths/gaps, user clicks
 *    "Import anyway" → POST /api/capture/[id]/resolve?action=import
 *    or "Skip" → POST /api/capture/[id]/resolve?action=skip
 */

const DEFAULT_APP_URL = "https://careergroove.website";
const AUTO_IMPORT_THRESHOLD = 85;

const extensionApi = globalThis.browser || globalThis.chrome;
const usesPromiseApi = typeof globalThis.browser !== "undefined";

const elements = {
  status: document.querySelector("#status"),
  preview: document.querySelector("#preview"),
  review: document.querySelector("#review"),
  scoreCircle: document.querySelector("#score-circle"),
  scoreLabel: document.querySelector("#score-label"),
  bandLabel: document.querySelector("#band-label"),
  summary: document.querySelector("#summary"),
  strengths: document.querySelector("#strengths"),
  gaps: document.querySelector("#gaps"),
  improvements: document.querySelector("#improvements"),
  autoImported: document.querySelector("#auto-imported"),
  importBtn: document.querySelector("#import"),
  skipBtn: document.querySelector("#skip"),
  refresh: document.querySelector("#refresh"),
  title: document.querySelector("#title"),
  company: document.querySelector("#company"),
  location: document.querySelector("#location"),
  sourceUrl: document.querySelector("#source-url"),
  description: document.querySelector("#description"),
};

let captureId = null;

function toPromise(method, ...args) {
  if (usesPromiseApi) return method(...args);
  return new Promise((resolve, reject) => {
    try {
      method(...args, (result) => {
        const lastError = extensionApi.runtime.lastError;
        if (lastError) reject(new Error(lastError.message));
        else resolve(result);
      });
    } catch (error) {
      reject(error);
    }
  });
}

function storageArea(kind) {
  if (kind === "session") return extensionApi.storage.session || extensionApi.storage.local;
  return extensionApi.storage.sync || extensionApi.storage.local;
}

function setStatus(message, type = "") {
  elements.status.textContent = message;
  elements.status.className = `status ${type}`.trim();
}

function normalizeAppUrl(value) {
  const raw = String(value || DEFAULT_APP_URL).trim().replace(/\/+$/, "");
  try {
    return new URL(raw).origin;
  } catch {
    return DEFAULT_APP_URL;
  }
}

async function getAppUrl() {
  const area = storageArea("sync");
  const stored = await toPromise(area.get.bind(area), { appUrl: DEFAULT_APP_URL });
  const previousDefault = "http://localhost:3000";
  const appUrl = normalizeAppUrl(stored.appUrl);
  if (appUrl === previousDefault) {
    await toPromise(area.set.bind(area), { appUrl: DEFAULT_APP_URL });
    return normalizeAppUrl(DEFAULT_APP_URL);
  }
  return appUrl;
}

function setBandColor(circle, band) {
  const colors = {
    excellent: "#16a34a",
    strong: "#2563eb",
    partial: "#ca8a04",
    weak: "#dc2626",
    poor: "#991b1b",
  };
  circle.style.setProperty("--band-color", colors[band] || "#2563eb");
  circle.style.setProperty("--score", "0");
  // Animate the score circle
  requestAnimationFrame(() => {
    circle.style.setProperty("--score", "1");
  });
}

function renderScore(scoreData) {
  const { score, band, summary, reasons, gaps, improvements } = scoreData;
  elements.scoreCircle.style.setProperty("--band-color", getBandColor(band));
  elements.scoreCircle.setAttribute("data-score", score);
  elements.bandLabel.textContent = formatBand(band);
  elements.summary.textContent = summary;

  elements.strengths.innerHTML = (reasons || []).map((r) => `<li>${r}</li>`).join("");
  elements.gaps.innerHTML = (gaps || []).map((g) => `<li>${g}</li>`).join("");
  elements.improvements.innerHTML = (improvements || []).map((i) => `<li>${i}</li>`).join("");

  elements.review.classList.remove("hidden");
  elements.preview.classList.remove("hidden");
}

function getBandColor(band) {
  const colors = {
    excellent: "#16a34a",
    strong: "#2563eb",
    partial: "#ca8a04",
    weak: "#dc2626",
    poor: "#991b1b",
  };
  return colors[band] || "#2563eb";
}

function formatBand(band) {
  const labels = {
    excellent: "Excellent match — apply now",
    strong: "Strong match — worth your time",
    partial: "Partial match — a stretch, but doable",
    weak: "Weak match — be careful here",
    poor: "Poor match — likely a no",
  };
  return labels[band] || band;
}

async function getActiveTab() {
  const tabs = await toPromise(extensionApi.tabs.query.bind(extensionApi.tabs), {
    active: true,
    currentWindow: true,
  });
  return tabs?.[0];
}

async function injectContentScript(tabId) {
  if (extensionApi.scripting?.executeScript) {
    await toPromise(extensionApi.scripting.executeScript.bind(extensionApi.scripting), {
      target: { tabId },
      files: ["content-script.js"],
    });
    return;
  }
  if (extensionApi.tabs.executeScript) {
    await toPromise(extensionApi.tabs.executeScript.bind(extensionApi.tabs), {
      tabId,
      file: "content-script.js",
    });
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function sendCaptureMessage(tabId) {
  await injectContentScript(tabId).catch(() => undefined);
  return withTimeout(
    toPromise(extensionApi.tabs.sendMessage.bind(extensionApi.tabs), tabId, {
      type: "CAREER_GROOVE_CAPTURE_JOB",
    }),
    8000,
    "The page did not respond. Reload the job tab, then capture again.",
  );
}

async function captureCurrentPage() {
  setStatus("Reading the page...");
  elements.refresh.disabled = true;
  elements.importBtn.disabled = true;
  elements.skipBtn.disabled = true;

  const tab = await getActiveTab();
  if (!tab?.id || !/^https?:\/\//.test(tab.url || "")) {
    throw new Error("Open a public job post page before capturing.");
  }

  const response = await sendCaptureMessage(tab.id);
  if (!response?.ok || !response.capture?.description) {
    throw new Error(response?.error || "This page did not expose enough job text.");
  }

  const capture = response.capture;
  capture.sourceUrl = capture.sourceUrl || tab.url;
  return capture;
}

async function sendToCaptureApi(appUrl, capture) {
  setStatus("Scoring against your profile...");
  const response = await fetch(`${appUrl}/api/capture`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: capture.title,
      company: capture.company,
      location: capture.location,
      description: capture.description,
      sourceUrl: capture.sourceUrl,
      source: "extension",
    }),
  });

  if (response.status === 401) {
    throw new Error("Sign in to CareerGroove, then run capture again.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "CareerGroove could not score this posting.");
  return data;
}

function fillPreview(capture) {
  elements.title.value = capture.title || "";
  elements.company.value = capture.company || "";
  elements.location.value = capture.location || "";
  elements.sourceUrl.value = capture.sourceUrl || "";
  elements.description.value = capture.description?.slice(0, 10000) || "";
  elements.preview.classList.remove("hidden");
}

async function resolveCapture(appUrl, action) {
  const button = action === "import" ? elements.importBtn : elements.skipBtn;
  button.disabled = true;
  button.textContent = action === "import" ? "Importing..." : "Skipping...";

  try {
    const response = await fetch(`${appUrl}/api/capture/${captureId}/resolve`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });

    if (response.status === 401) {
      throw new Error("Session expired. Sign in to CareerGroove and try again.");
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || `Could not ${action} capture.`);

    if (action === "import") {
      setStatus("Imported. Open Tracker Studio to continue.", "success");
      elements.importBtn.classList.add("hidden");
      elements.skipBtn.classList.add("hidden");
      elements.autoImported.classList.remove("hidden");
    } else {
      setStatus("Skipped. This posting will not be offered again.", "success");
      elements.importBtn.classList.add("hidden");
      elements.skipBtn.classList.add("hidden");
      elements.autoImported.textContent = "Skipped";
      elements.autoImported.classList.remove("hidden");
    }
  } catch (error) {
    button.disabled = false;
    button.textContent = action === "import" ? "Import anyway" : "Skip & add to skip list";
    throw error;
  }
}

async function refresh() {
  try {
    elements.importBtn.classList.add("hidden");
    elements.skipBtn.classList.add("hidden");
    elements.autoImported.classList.add("hidden");
    elements.review.classList.add("hidden");
    elements.preview.classList.add("hidden");
    elements.refresh.disabled = false;

    const capture = await captureCurrentPage();
    const appUrl = await getAppUrl();
    const result = await sendToCaptureApi(appUrl, capture);

    captureId = result.captureId;
    fillPreview(capture);
    renderScore({
      score: result.score,
      band: result.band,
      summary: result.summary,
      reasons: result.reasons,
      gaps: result.gaps,
      improvements: result.improvements,
    });

    if (result.autoImported) {
      elements.autoImported.classList.remove("hidden");
      setStatus("Imported automatically — score was ≥ 85.", "success");
    } else {
      elements.importBtn.classList.remove("hidden");
      elements.skipBtn.classList.remove("hidden");
      setStatus("Review the match below. Decide to import or skip.", "info");
    }
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Capture failed.", "error");
  } finally {
    elements.refresh.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  elements.refresh.addEventListener("click", () => void refresh());
  elements.importBtn.addEventListener("click", async () => {
    try {
      const appUrl = await getAppUrl();
      await resolveCapture(appUrl, "import");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Import failed.", "error");
    }
  });
  elements.skipBtn.addEventListener("click", async () => {
    try {
      const appUrl = await getAppUrl();
      await resolveCapture(appUrl, "skip");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Skip failed.", "error");
    }
  });
  await refresh();
});