(function () {
  const COMMANDS = {
    unix: "curl -fsSL https://agy-tern.oktaavsm.xyz/install.sh | bash",
    windows: "irm https://agy-tern.oktaavsm.xyz/install.ps1 | iex",
    update: "agy-tern update",
  };

  const SHOTS = {
    conversation: {
      src: "assets/preview-conversation.png",
      alt: "agy-tern conversation transcript with clickable tasks, inline diffs, and centered rounded composer",
      caption: "Live ACP conversation with clickable task tracking and inline diffs.",
    },
    ready: {
      src: "assets/preview-ready.png",
      alt: "Centered startup composer and clickable usage control bar in Tern",
      caption: "Centered startup composer with model, effort, mode, and quota controls.",
    },
    followup: {
      src: "assets/preview-followup-modal.png",
      alt: "Interactive ACP follow-up question modal rendered over Tern surface",
      caption: "Schema-validated ACP follow-up modals and explicit server-ID permissions.",
    },
  };

  function detectClientOs() {
    const platformHint =
      (navigator.userAgentData && navigator.userAgentData.platform) ||
      navigator.platform ||
      "";
    const ua = navigator.userAgent || "";
    const combined = `${platformHint} ${ua}`.toLowerCase();

    if (combined.includes("win")) {
      return { tab: "windows", label: "Windows 11" };
    }
    if (combined.includes("mac") || combined.includes("darwin")) {
      return { tab: "unix", label: "macOS" };
    }
    if (combined.includes("linux") || combined.includes("x11")) {
      return { tab: "unix", label: "Linux" };
    }
    return { tab: "unix", label: "macOS / Linux" };
  }

  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const commandPanel = document.getElementById("panel-command");
  const commandEl = document.getElementById("install-command");
  const detectedEl = document.querySelector("[data-detected-os]");
  const copyBtn = document.getElementById("copy-command");
  const copyLabel = document.getElementById("copy-label");
  const copyStatus = document.getElementById("copy-status");

  let activeTarget = "unix";
  let copyTimer = null;

  function setInstallerTab(target, moveFocus) {
    if (!Object.prototype.hasOwnProperty.call(COMMANDS, target)) return;
    activeTarget = target;
    for (const tab of tabs) {
      const selected = tab.dataset.target === target;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      tab.tabIndex = selected ? 0 : -1;
      if (selected && commandPanel) {
        commandPanel.setAttribute("aria-labelledby", tab.id);
      }
      if (selected && moveFocus) {
        tab.focus();
      }
    }
    if (commandEl) {
      commandEl.textContent = COMMANDS[target];
    }
    if (copyBtn) {
      copyBtn.dataset.copied = "false";
    }
    if (copyLabel) {
      copyLabel.textContent = "Copy";
    }
  }

  const detected = detectClientOs();
  if (detectedEl) {
    detectedEl.textContent = `Detected: ${detected.label}`;
  }
  setInstallerTab(detected.tab, false);

  for (const tab of tabs) {
    tab.addEventListener("click", function () {
      setInstallerTab(tab.dataset.target, false);
    });

    tab.addEventListener("keydown", function (event) {
      const index = tabs.indexOf(tab);
      if (index === -1) return;
      let nextIndex = null;
      if (event.key === "ArrowRight") {
        nextIndex = (index + 1) % tabs.length;
      } else if (event.key === "ArrowLeft") {
        nextIndex = (index - 1 + tabs.length) % tabs.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = tabs.length - 1;
      }
      if (nextIndex !== null) {
        event.preventDefault();
        setInstallerTab(tabs[nextIndex].dataset.target, true);
      }
    });
  }

  async function copyActiveCommand() {
    const text = COMMANDS[activeTarget] || "";
    if (!text) return;
    let ok = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch (err) {
        ok = false;
      }
    }
    if (!ok) {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        ok = document.execCommand("copy");
      } catch (err) {
        ok = false;
      }
      document.body.removeChild(area);
    }

    if (copyBtn && copyLabel) {
      copyBtn.dataset.copied = ok ? "true" : "false";
      copyLabel.textContent = ok ? "Copied" : "Copy failed";
    }
    if (copyStatus) {
      copyStatus.textContent = ok
        ? `Copied command: ${text}`
        : "Clipboard unavailable; copy manually.";
    }
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(function () {
      if (copyBtn) copyBtn.dataset.copied = "false";
      if (copyLabel) copyLabel.textContent = "Copy";
    }, 2000);
  }

  if (copyBtn) {
    copyBtn.addEventListener("click", copyActiveCommand);
  }

  // Theme toggle
  const themeToggle = document.getElementById("theme-toggle");
  const themeLabel = document.getElementById("theme-label");

  function resolvedTheme() {
    const explicit = document.documentElement.dataset.theme;
    if (explicit === "dark" || explicit === "light") return explicit;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  function syncThemeButton() {
    if (!themeToggle) return;
    const active = resolvedTheme();
    const next = active === "dark" ? "light" : "dark";
    themeToggle.setAttribute("aria-pressed", active === "dark" ? "true" : "false");
    themeToggle.setAttribute("aria-label", `Switch to ${next} theme`);
    if (themeLabel) {
      themeLabel.textContent = active === "dark" ? "Dark" : "Light";
    }
  }

  syncThemeButton();

  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      const next = resolvedTheme() === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem("agy-tern-theme", next);
      } catch (err) {}
      syncThemeButton();
    });
  }

  // Screenshot switcher + accessible modal lightbox
  const shotBtns = Array.from(document.querySelectorAll("[data-shot]"));
  const showcaseImg = document.getElementById("showcase-img");
  const showcaseCaption = document.getElementById("showcase-caption");
  const lightbox = document.getElementById("lightbox");
  const lightboxImg = document.getElementById("lightbox-img");
  const lightboxTitle = document.getElementById("lightbox-title");
  const closeLightboxBtn = document.getElementById("close-lightbox");
  let activeShotKey = "conversation";
  let lastTriggerEl = null;

  function selectShot(key) {
    const shot = SHOTS[key];
    if (!shot) return;
    activeShotKey = key;
    if (showcaseImg) {
      showcaseImg.src = shot.src;
      showcaseImg.alt = shot.alt;
    }
    if (showcaseCaption) {
      showcaseCaption.textContent = shot.caption;
    }
    for (const btn of shotBtns) {
      btn.setAttribute("aria-pressed", btn.dataset.shot === key ? "true" : "false");
    }
  }

  for (const btn of shotBtns) {
    btn.addEventListener("click", function () {
      selectShot(btn.dataset.shot);
    });
  }

  function openLightbox(triggerEl) {
    if (!lightbox || typeof lightbox.showModal !== "function") return;
    const shot = SHOTS[activeShotKey] || SHOTS.conversation;
    lastTriggerEl = triggerEl || null;
    if (lightboxImg) {
      lightboxImg.src = shot.src;
      lightboxImg.alt = shot.alt;
    }
    if (lightboxTitle) {
      lightboxTitle.textContent = shot.caption;
    }
    lightbox.showModal();
  }

  const openTrigger = document.getElementById("open-lightbox");
  const openBtn = document.getElementById("open-lightbox-btn");
  if (openTrigger) openTrigger.addEventListener("click", function () { openLightbox(openTrigger); });
  if (openBtn) openBtn.addEventListener("click", function () { openLightbox(openBtn); });

  if (closeLightboxBtn && lightbox) {
    closeLightboxBtn.addEventListener("click", function () {
      lightbox.close();
    });
  }
  if (lightbox) {
    lightbox.addEventListener("click", function (event) {
      if (event.target === lightbox) {
        lightbox.close();
      }
    });
    lightbox.addEventListener("close", function () {
      if (lastTriggerEl && typeof lastTriggerEl.focus === "function") {
        lastTriggerEl.focus();
      }
    });
  }

  // Non-blocking release version & star count hydration from GitHub public API
  if (window.fetch) {
    window
      .fetch("https://api.github.com/repos/oktavsm/agy-tern/releases/latest", {
        headers: { Accept: "application/vnd.github+json" },
      })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .then(function (release) {
        if (!release || !release.tag_name) return;
        const els = document.querySelectorAll("[data-release-tag]");
        for (const el of els) {
          el.textContent = String(release.tag_name);
        }
      })
      .catch(function () {});
  }
})();
