(function () {
  document.documentElement.classList.add("js-ready");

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

  // 1. OS-aware installer dock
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

  async function copyTextWithFeedback(text) {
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
    copyBtn.addEventListener("click", function () {
      const text = COMMANDS[activeTarget] || "";
      if (text) copyTextWithFeedback(text);
    });
  }

  // 2. Theme toggle + resolved theme detection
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

  // 3. Ambient dual-theme particle field (Antigravity orbital in Light, Tern stardust in Dark)
  const canvas = document.getElementById("ambient-canvas");
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const colorSchemeQuery = window.matchMedia("(prefers-color-scheme: dark)");

  if (canvas && canvas.getContext) {
    const ctx = canvas.getContext("2d");

    function readTokenPalette() {
      const cs = getComputedStyle(document.documentElement);
      return [
        cs.getPropertyValue("--particle-1").trim() || "currentColor",
        cs.getPropertyValue("--particle-2").trim() || "currentColor",
        cs.getPropertyValue("--particle-3").trim() || "currentColor",
        cs.getPropertyValue("--particle-4").trim() || "currentColor",
        cs.getPropertyValue("--particle-5").trim() || "currentColor",
      ];
    }

    let palette = readTokenPalette();
    let vw = 0;
    let vh = 0;
    let pointerX = 0.5;
    let pointerY = 0.35;
    let smoothX = 0.5;
    let smoothY = 0.35;
    let rafId = 0;

    function seeded(i, salt) {
      const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
      return x - Math.floor(x);
    }

    const lightParticles = Array.from({ length: 190 }, function (_, i) {
      return {
        angle: (i / 190) * Math.PI * 2 + seeded(i, 1) * 0.14,
        radiusFactor: 0.32 + seeded(i, 2) * 0.56,
        speed: (seeded(i, 3) > 0.5 ? 1 : -1) * (0.00018 + seeded(i, 4) * 0.00035),
        len: 4 + seeded(i, 5) * 9,
        alpha: 0.25 + seeded(i, 6) * 0.52,
        slot: i % 5,
      };
    });

    const darkParticles = Array.from({ length: 420 }, function (_, i) {
      const band = i < 290;
      const sx = band ? seeded(i, 11) * 0.78 : seeded(i, 12);
      const sy = band ? 0.26 + sx * 0.72 + seeded(i, 13) * 0.48 : seeded(i, 14);
      return {
        x: sx,
        y: Math.min(1.04, sy),
        vx: 0.00004 + seeded(i, 15) * 0.00012,
        vy: -(0.00005 + seeded(i, 16) * 0.00014),
        size: band ? 1.3 + seeded(i, 17) * 2.1 : 1.0 + seeded(i, 18) * 1.4,
        alpha: band ? 0.32 + seeded(i, 19) * 0.55 : 0.14 + seeded(i, 20) * 0.35,
        slot: band ? i % 3 : 3,
      };
    });

    function resizeCanvas() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      vw = window.innerWidth;
      vh = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(vw * dpr));
      canvas.height = Math.max(1, Math.floor(vh * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawFrame(now, animate) {
      ctx.clearRect(0, 0, vw, vh);
      smoothX += (pointerX - smoothX) * 0.06;
      smoothY += (pointerY - smoothY) * 0.06;

      const theme = resolvedTheme();
      const t = now || 0;

      if (theme === "light") {
        const cx = vw * (0.5 + (smoothX - 0.5) * 0.06);
        const cy = vh * (0.42 + (smoothY - 0.5) * 0.05);
        const scale = Math.max(vw, vh) * 0.68;

        ctx.lineCap = "round";
        for (let i = 0; i < lightParticles.length; i += 1) {
          const p = lightParticles[i];
          const a = p.angle + (animate ? t * p.speed : 0);
          const dist = p.radiusFactor * scale;
          const x = cx + Math.cos(a) * dist;
          const y = cy + Math.sin(a) * dist * 0.86;
          if (x < -24 || x > vw + 24 || y < -24 || y > vh + 24) continue;
          const tangent = a + Math.PI / 2;
          const dx = Math.cos(tangent) * p.len * 0.5;
          const dy = Math.sin(tangent) * p.len * 0.5;

          ctx.globalAlpha = p.alpha;
          ctx.strokeStyle = palette[p.slot];
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x - dx, y - dy);
          ctx.lineTo(x + dx, y + dy);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      } else {
        const offsetX = (smoothX - 0.5) * 18;
        const offsetY = (smoothY - 0.5) * 14;
        for (let i = 0; i < darkParticles.length; i += 1) {
          const p = darkParticles[i];
          if (animate) {
            p.x = (p.x + p.vx + 1.05) % 1.05;
            p.y = p.y + p.vy;
            if (p.y < -0.05) p.y = 1.04;
          }
          const x = p.x * vw - offsetX;
          const y = p.y * vh - offsetY;
          ctx.globalAlpha = p.alpha;
          ctx.fillStyle = palette[p.slot];
          ctx.fillRect(x, y, p.size, p.size);
        }
        ctx.globalAlpha = 1;
      }
    }

    function loop(now) {
      if (reducedMotionQuery.matches || document.hidden) {
        drawFrame(now, false);
        rafId = 0;
        return;
      }
      drawFrame(now, true);
      rafId = window.requestAnimationFrame(loop);
    }

    function restartCanvas() {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = 0;
      if (reducedMotionQuery.matches) {
        drawFrame(0, false);
      } else {
        rafId = window.requestAnimationFrame(loop);
      }
    }

    resizeCanvas();
    restartCanvas();

    window.addEventListener("resize", function () {
      resizeCanvas();
      drawFrame(performance.now(), false);
    });

    window.addEventListener("pointermove", function (ev) {
      if (vw > 0 && vh > 0) {
        pointerX = ev.clientX / vw;
        pointerY = ev.clientY / vh;
      }
    }, { passive: true });

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && !reducedMotionQuery.matches && !rafId) {
        rafId = window.requestAnimationFrame(loop);
      }
    });

    if (colorSchemeQuery.addEventListener) {
      colorSchemeQuery.addEventListener("change", function () {
        syncThemeButton();
        palette = readTokenPalette();
        drawFrame(performance.now(), false);
      });
    }

    if (themeToggle) {
      themeToggle.addEventListener("click", function () {
        const next = resolvedTheme() === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        try {
          localStorage.setItem("agy-tern-theme", next);
        } catch (err) {}
        syncThemeButton();
        palette = readTokenPalette();
        drawFrame(performance.now(), false);
      });
    }
  } else if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      const next = resolvedTheme() === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem("agy-tern-theme", next);
      } catch (err) {}
      syncThemeButton();
    });
  }

  // 4. Showcase mode switcher (3 Screenshots + Live Dock Glide Demo) + Lightbox
  const stageTabs = Array.from(document.querySelectorAll("[data-shot]"));
  const stageMedia = document.getElementById("stage-media");
  const demoStage = document.getElementById("demo-stage");
  const showcaseImg = document.getElementById("showcase-img");
  const showcaseCaption = document.getElementById("showcase-caption");
  const lightbox = document.getElementById("lightbox");
  const lightboxImg = document.getElementById("lightbox-img");
  const lightboxTitle = document.getElementById("lightbox-title");
  const closeLightboxBtn = document.getElementById("close-lightbox");

  let activeShotKey = "conversation";
  let lastTriggerEl = null;

  function selectStage(key) {
    for (const btn of stageTabs) {
      btn.setAttribute("aria-pressed", btn.dataset.shot === key ? "true" : "false");
    }

    if (key === "demo") {
      if (stageMedia) stageMedia.hidden = true;
      if (demoStage) demoStage.hidden = false;
      return;
    }

    const shot = SHOTS[key];
    if (!shot) return;
    activeShotKey = key;
    if (demoStage) demoStage.hidden = true;
    if (stageMedia) stageMedia.hidden = false;
    if (showcaseImg) {
      showcaseImg.src = shot.src;
      showcaseImg.alt = shot.alt;
    }
    if (showcaseCaption) {
      showcaseCaption.textContent = shot.caption;
    }
  }

  for (const btn of stageTabs) {
    btn.addEventListener("click", function () {
      selectStage(btn.dataset.shot);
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

  // Interactive Live Dock Glide Simulation
  const demoForm = document.getElementById("demo-form");
  const demoInput = document.getElementById("demo-input");
  const demoStream = document.getElementById("demo-stream");
  const demoReset = document.getElementById("demo-reset");
  const demoChips = Array.from(document.querySelectorAll(".demo-suggest-chip"));

  function appendDemoLine(text, cls) {
    if (!demoStream) return;
    const div = document.createElement("div");
    div.className = `demo-msg ${cls}`;
    div.textContent = text;
    demoStream.appendChild(div);
  }

  function triggerDockRun(promptText) {
    if (!demoStage || !demoStream) return;
    const prompt = (promptText || "").trim();
    if (!prompt) return;
    demoStage.dataset.dock = "floor";
    demoStream.textContent = "";
    appendDemoLine(`> ${prompt}`, "demo-msg-user");
    appendDemoLine("ACP session/prompt -> spawning verified agy tool pipeline", "demo-msg-tool");
    appendDemoLine("Updated workspace state (+14 / -2) · 267/267 tests passing", "demo-msg-diff");
    if (demoInput) demoInput.value = "";
  }

  if (demoForm) {
    demoForm.addEventListener("submit", function (event) {
      event.preventDefault();
      triggerDockRun(demoInput ? demoInput.value : "");
    });
  }

  for (const chip of demoChips) {
    chip.addEventListener("click", function () {
      triggerDockRun(chip.dataset.prompt || chip.textContent);
    });
  }

  if (demoReset && demoStage && demoStream) {
    demoReset.addEventListener("click", function () {
      demoStage.dataset.dock = "center";
      demoStream.textContent = "";
      if (demoInput) demoInput.value = "";
    });
  }

  // 5. Scroll choreography & Chapter Rail
  const reveals = Array.from(document.querySelectorAll(".reveal"));
  if ("IntersectionObserver" in window && !reducedMotionQuery.matches) {
    const observer = new IntersectionObserver(
      function (entries) {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -5% 0px" }
    );
    for (const el of reveals) {
      observer.observe(el);
    }
  } else {
    for (const el of reveals) {
      el.classList.add("is-visible");
    }
  }

  const chapters = Array.from(document.querySelectorAll("[data-chapter]"));
  const railLinks = Array.from(document.querySelectorAll("[data-rail]"));
  if ("IntersectionObserver" in window && chapters.length && railLinks.length) {
    const railObserver = new IntersectionObserver(
      function (entries) {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = entry.target.getAttribute("data-chapter");
          for (const link of railLinks) {
            if (link.dataset.rail === id) {
              link.setAttribute("aria-current", "location");
            } else {
              link.removeAttribute("aria-current");
            }
          }
        }
      },
      { threshold: 0.35 }
    );
    for (const sec of chapters) {
      railObserver.observe(sec);
    }
  }

  // 6. Non-blocking GitHub release tag hydration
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
