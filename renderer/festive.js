(() => {
  const STORAGE_KEY = "evilcore:festive";
  const BULB_COLORS = [
    { color: "#ff4d5a", glow: "rgba(255, 77, 90, 0.75)" },
    { color: "#ffd166", glow: "rgba(255, 209, 102, 0.75)" },
    { color: "#38bdf8", glow: "rgba(56, 189, 248, 0.75)" },
    { color: "#34d399", glow: "rgba(52, 211, 153, 0.75)" },
  ];

  let enabled = localStorage.getItem(STORAGE_KEY) !== "off";
  let rafId = null;
  let flakes = [];

  function buildGarland(container) {
    if (!container) return;
    container.innerHTML = "";
    const count = 26;
    for (let i = 0; i < count; i++) {
      const bulb = document.createElement("span");
      const palette = BULB_COLORS[i % BULB_COLORS.length];
      const phase = (i % 4) * 0.65;
      const drop = i % 2 === 0 ? 4 : 9;
      bulb.className = "garland-bulb";
      bulb.style.setProperty("--bulb-color", palette.color);
      bulb.style.setProperty("--bulb-glow", palette.glow);
      bulb.style.setProperty("--bulb-delay", `${phase.toFixed(2)}s`);
      bulb.style.setProperty("--bulb-drop", `${drop}px`);
      container.appendChild(bulb);
    }
  }

  function resizeCanvas(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function createFlake(width, height, randomY = false) {
    const radius = 0.9 + Math.random() * 2.2;
    return {
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -10,
      r: radius,
      vy: 0.35 + radius * 0.28 + Math.random() * 0.25,
      vx: (Math.random() - 0.5) * 0.25,
      swayAmp: 0.25 + Math.random() * 0.45,
      swayPhase: Math.random() * Math.PI * 2,
      alpha: 0.16 + Math.random() * 0.38,
    };
  }

  function initFlakes(width, height) {
    const count = 58;
    flakes = Array.from({ length: count }, () => createFlake(width, height, true));
  }

  function startSnow(canvas) {
    if (!canvas || rafId !== null) return;
    const ctx = canvas.getContext("2d");
    resizeCanvas(canvas);
    if (!flakes.length) initFlakes(window.innerWidth, window.innerHeight);

    const tick = () => {
      if (!enabled || document.hidden) {
        rafId = null;
        return;
      }
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.swayPhase += 0.015;
        f.x += f.vx + Math.sin(f.swayPhase) * f.swayAmp;
        f.y += f.vy;

        if (f.y > h + 10) {
          flakes[i] = createFlake(w, h, false);
          continue;
        }
        if (f.x > w + 10) f.x = -10;
        else if (f.x < -10) f.x = w + 10;

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(226, 240, 255, ${f.alpha.toFixed(3)})`;
        ctx.fill();
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  }

  function stopSnow(canvas) {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  function applyState(canvas, toggleBtn) {
    document.body.classList.toggle("festive-on", enabled);
    if (toggleBtn) {
      toggleBtn.classList.toggle("active", enabled);
      toggleBtn.title = enabled ? "Выключить новогоднее оформление" : "Включить новогоднее оформление";
    }
    if (enabled && !document.hidden) {
      startSnow(canvas);
    } else {
      stopSnow(canvas);
    }
  }

  function init() {
    const garland = document.getElementById("garland");
    const canvas = document.getElementById("snow-canvas");
    const toggleBtn = document.getElementById("btn-festive");

    buildGarland(garland);
    applyState(canvas, toggleBtn);

    window.addEventListener("resize", () => {
      if (canvas && enabled) resizeCanvas(canvas);
    });

    document.addEventListener("visibilitychange", () => {
      if (!canvas) return;
      if (document.hidden) stopSnow(canvas);
      else if (enabled) startSnow(canvas);
    });

    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        enabled = !enabled;
        localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
        applyState(canvas, toggleBtn);
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
