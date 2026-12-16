(() => {
  const BULB_COLORS = [
    { color: "#ff4d5a", glow: "rgba(255, 77, 90, 0.75)" },
    { color: "#ffd166", glow: "rgba(255, 209, 102, 0.75)" },
    { color: "#38bdf8", glow: "rgba(56, 189, 248, 0.75)" },
    { color: "#34d399", glow: "rgba(52, 211, 153, 0.75)" },
  ];

  let rafId = null;
  let flakes = [];

  function buildGarland(container) {
    if (!container) return;
    container.innerHTML = "";
    const count = 22;
    for (let i = 0; i < count; i++) {
      const bulb = document.createElement("span");
      const palette = BULB_COLORS[i % BULB_COLORS.length];
      bulb.className = "garland-bulb";
      bulb.style.setProperty("--bulb-color", palette.color);
      bulb.style.setProperty("--bulb-glow", palette.glow);
      bulb.style.setProperty("--bulb-delay", `${((i % 4) * 0.65).toFixed(2)}s`);
      bulb.style.setProperty("--bulb-drop", `${i % 2 === 0 ? 4 : 9}px`);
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
    canvas.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function createFlake(width, height, randomY = false) {
    const radius = 0.9 + Math.random() * 2.1;
    return {
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -10,
      r: radius,
      vy: 0.35 + radius * 0.28 + Math.random() * 0.25,
      vx: (Math.random() - 0.5) * 0.25,
      swayAmp: 0.25 + Math.random() * 0.45,
      swayPhase: Math.random() * Math.PI * 2,
      alpha: 0.16 + Math.random() * 0.36,
    };
  }

  function startSnow(canvas) {
    if (!canvas || rafId !== null) return;
    const ctx = canvas.getContext("2d");
    resizeCanvas(canvas);
    if (!flakes.length) {
      flakes = Array.from({ length: 48 }, () => createFlake(window.innerWidth, window.innerHeight, true));
    }

    const tick = () => {
      if (document.hidden) {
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

  function init() {
    document.body.classList.add("festive-on");
    const garland = document.getElementById("garland");
    const canvas = document.getElementById("snow-canvas");
    buildGarland(garland);
    startSnow(canvas);

    window.addEventListener("resize", () => {
      if (canvas) resizeCanvas(canvas);
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && canvas) startSnow(canvas);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
