const api = window.evilcore;

let state = {
  connected: false,
  connecting: false,
  connectedAt: null,
  servers: [],
  selectedServer: null,
  selectedServerId: null,
  profiles: [],
  activeProfileId: null,
  traffic: { up: 0, down: 0, upTotal: 0, downTotal: 0 },
  pings: {},
  userInfo: null,
  hasBinary: false,
  hasTunBinary: false,
  isAdmin: false,
  tunMode: false,
  subUrl: "",
  subUpdatedAt: null,
  hideSubUrl: false,
  autoUpdateSub: true,
  autoTest: true,
  showUrl: false,
  bypassRu: true,
  bypassPresets: [],
  bypassDomains: [],
  bypassIps: [],
  bypassApps: [],
  dnsPrimary: "1.1.1.1",
  dnsSecondary: "8.8.8.8",
  ipv6: false,
  systemProxy: true,
};

let timerInterval = null;
let presetCatalog = [];
const MAX_LOG_LINES = 500;
const logLines = [];

const PRESET_GROUP_ORDER = ["Банки", "Госуслуги", "Магазины", "Сервисы"];

function $(id) {
  return document.getElementById(id);
}

function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 ГБ";
  const gb = bytes / (1024 * 1024 * 1024);
  return `${gb.toFixed(1)} ГБ`;
}

function fmtBytesShort(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return `${Math.round(value)} Б`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} КБ`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} МБ`;
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} ГБ`;
}

function fmtRate(bytes) {
  return `${fmtBytesShort(bytes)}/с`;
}

function fmtDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(sec / 3600)).padStart(2, "0");
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function fmtUpdatedAt(ts) {
  if (!ts) return "Ещё не обновлялась";
  const d = new Date(ts);
  const date = d.toLocaleDateString("ru-RU");
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `Обновлено ${date} в ${time}`;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function showError(msg) {
  const el = $("home-error");
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

function showSubError(msg) {
  for (const id of ["sub-error", "home-error"]) {
    const el = $(id);
    if (!el) continue;
    if (!msg) {
      el.classList.add("hidden");
      el.textContent = "";
    } else {
      el.textContent = msg;
      el.classList.remove("hidden");
    }
  }
}

function showDnsError(msg) {
  const el = $("dns-error");
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

function showBypassError(msg) {
  const el = $("bypass-error");
  if (!el) return;
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

function pickSelectedServer() {
  const byId =
    state.selectedServerId && state.servers.find((srv) => srv.id === state.selectedServerId);
  if (byId) return byId;
  const current =
    state.selectedServer && state.servers.find((srv) => srv.id === state.selectedServer.id);
  if (current) return current;
  return state.servers[0] || null;
}

function rememberSelection() {
  if (!state.selectedServer) return;
  state.selectedServerId = state.selectedServer.id;
  api.setSelectedServer(state.selectedServer.id).catch(() => {});
}

function selectServer(srv) {
  state.selectedServer = srv;
  rememberSelection();
  renderActiveServer();
  renderServers();
}

function switchView(viewName) {
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewName);
  });
  document.querySelectorAll(".view").forEach((v) => {
    v.classList.toggle("active", v.id === `view-${viewName}`);
  });
}

function renderSidebarSub() {
  const statusEl = $("side-sub-status");
  const metaEl = $("side-sub-meta");
  if (!state.servers.length) {
    statusEl.textContent = "Не подключена";
    metaEl.textContent = "Добавьте ссылку в настройках";
    return;
  }
  statusEl.textContent = `Активна · ${state.servers.length} узл.`;
  if (state.userInfo) {
    const used = (state.userInfo.upload || 0) + (state.userInfo.download || 0);
    const total = state.userInfo.total ? fmtBytes(state.userInfo.total) : "∞";
    const exp = state.userInfo.expire
      ? new Date(state.userInfo.expire * 1000).toLocaleDateString("ru-RU")
      : "—";
    metaEl.textContent = `${fmtBytes(used)} / ${total} · до ${exp}`;
  } else {
    metaEl.textContent = "VLESS + Reality";
  }
}

function applySubInput() {
  const input = $("sub-input");
  if (!input) return;
  input.value = state.subUrl || "";
  const masked = state.hideSubUrl && !state.showUrl;
  input.type = masked ? "password" : "text";
  const toggle = $("btn-toggle-url");
  if (toggle) {
    toggle.classList.toggle("hidden", !state.hideSubUrl);
    toggle.textContent = masked ? "Показать" : "Скрыть";
  }
}

function renderSubUpdated() {
  const el = $("sub-updated");
  if (el) el.textContent = fmtUpdatedAt(state.subUpdatedAt);
}

function renderActiveServer() {
  const nameEl = $("active-srv-name");
  const metaEl = $("active-srv-meta");
  const pingEl = $("active-srv-ping");
  if (!state.selectedServer) {
    nameEl.textContent = "Сервер не выбран";
    metaEl.textContent = "Нажмите, чтобы выбрать сервер";
    pingEl.textContent = "—";
    return;
  }
  const srv = state.selectedServer;
  nameEl.textContent = srv.name;
  metaEl.textContent = `${srv.host}:${srv.port} · ${String(srv.network || "tcp").toUpperCase()}`;
  const p = state.pings[srv.id];
  pingEl.textContent =
    p === undefined ? "—" : p === "loading" ? "..." : p === null ? "таймаут" : `${p} ms`;
}

function renderServers() {
  const container = $("servers-list");
  container.innerHTML = "";
  if (!state.servers.length) {
    container.innerHTML = `<div class="empty-box">Список серверов пуст. Вставьте ссылку подписки в настройках.</div>`;
    return;
  }

  for (const srv of state.servers) {
    const isSel = state.selectedServer && state.selectedServer.id === srv.id;
    const ping = state.pings[srv.id];
    const pingText =
      ping === undefined ? "—" : ping === "loading" ? "..." : ping === null ? "таймаут" : `${ping} ms`;

    const el = document.createElement("div");
    el.className = `srv-row ${isSel ? "selected" : ""}`;
    el.innerHTML = `
      <div class="srv-left">
        <span class="srv-check"></span>
        <div>
          <div class="row-main">${escapeHtml(srv.name)}</div>
          <div class="row-sub">${escapeHtml(srv.host)}:${srv.port}</div>
        </div>
      </div>
      <div class="srv-right">
        <span class="proto-tag">${escapeHtml(srv.network)}</span>
        <span class="ping-pill">${pingText}</span>
      </div>
    `;
    el.addEventListener("click", () => {
      selectServer(srv);
      if (state.connected) {
        connectSelected();
      } else {
        switchView("home");
      }
    });
    container.appendChild(el);
  }
}

function renderDiagnostics(result) {
  const box = $("home-diag");
  if (!box) return;
  if (!result) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  const ok = Boolean(result.ok);
  box.classList.toggle("ok", ok);
  box.classList.toggle("fail", !ok);
  $("diag-title").textContent = ok ? "Узел доступен" : "Проверка не пройдена";
  $("diag-summary").textContent = result.message || "";

  const list = $("diag-stages");
  list.innerHTML = "";
  for (const st of result.stages || []) {
    const li = document.createElement("li");
    const cls = st.skipped ? "skip" : st.warning ? "warn" : st.ok ? "ok" : "fail";
    li.className = `diag-stage ${cls}`;
    const ms = st.ok && !st.skipped && st.ms ? `${st.ms} мс` : "";
    li.innerHTML = `
      <span class="diag-dot"></span>
      <span class="diag-name">${escapeHtml(st.label || "")}</span>
      <span class="diag-ms">${ms}</span>
      <span class="diag-msg">${escapeHtml(st.message || "")}</span>
    `;
    list.appendChild(li);
  }
}

function updateConnectionUI() {
  const home = $("view-home");
  const statusText = $("status-text");
  const subText = $("conn-subtext");
  const powerBtn = $("power-btn");
  const powerLabel = $("power-label");

  home?.classList.toggle("connected", state.connected);
  home?.classList.toggle("connecting", state.connecting);
  powerBtn?.classList.toggle("connected", state.connected);

  if (state.connecting) {
    statusText.textContent = "ПОДКЛЮЧЕНИЕ";
    subText.textContent = "Устанавливаем соединение…";
    powerLabel.textContent = "ПОДКЛЮЧИТЬ";
  } else if (state.connected) {
    statusText.textContent = "ЗАЩИЩЕНО";
    subText.textContent = "Нажмите, чтобы разорвать соединение";
    powerLabel.textContent = "ОТКЛЮЧИТЬ";
  } else {
    statusText.textContent = "НЕ ПОДКЛЮЧЕНО";
    subText.textContent = "Нажмите, чтобы установить соединение";
    powerLabel.textContent = "ПОДКЛЮЧИТЬ";
  }

  clearInterval(timerInterval);
  if (state.connected && state.connectedAt) {
    const tick = () => {
      $("conn-timer").textContent = fmtDuration(Date.now() - state.connectedAt);
    };
    tick();
    timerInterval = setInterval(tick, 1000);
  } else {
    $("conn-timer").textContent = "00:00:00";
  }

  updateTrafficUI();
}

function updateTrafficUI() {
  const box = $("home-traffic");
  if (!box) return;
  box.classList.toggle("hidden", !(state.connected && !state.connecting));

  const traffic = state.traffic || {};
  $("traffic-down").textContent = fmtRate(traffic.down || 0);
  $("traffic-up").textContent = fmtRate(traffic.up || 0);
  const total = (traffic.upTotal || 0) + (traffic.downTotal || 0);
  $("traffic-total").textContent = `за сеанс ${fmtBytesShort(total)}`;
}

async function runPingAll() {
  if (!state.servers.length) return [];
  const pingBtn = $("btn-ping-all");
  if (pingBtn) {
    pingBtn.disabled = true;
    pingBtn.textContent = "Проверка...";
  }
  for (const s of state.servers) {
    state.pings[s.id] = "loading";
  }
  renderActiveServer();
  renderServers();

  try {
    const res = await api.pingServers(state.servers);
    let okCount = 0;
    for (const item of res) {
      state.pings[item.id] = item.ping;
      if (typeof item.ping === "number") okCount += 1;
    }
    appendLog(`[EvilCore] Пинг завершён: доступно ${okCount} из ${res.length} узлов.`);
    renderActiveServer();
    renderServers();
    return res;
  } catch (err) {
    for (const s of state.servers) {
      state.pings[s.id] = null;
    }
    renderActiveServer();
    renderServers();
    appendLog(`[EvilCore] Ошибка проверки пинга: ${err?.message || err}`);
    return [];
  } finally {
    if (pingBtn) {
      pingBtn.disabled = false;
      pingBtn.textContent = "Проверить пинг";
    }
  }
}

async function testSelected() {
  if (!state.selectedServer) {
    showError("Сначала выберите или загрузите узел.");
    return null;
  }
  const btn = $("btn-test-server");
  const label = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Проверка...";
  }
  try {
    const res = await api.testServer(state.selectedServer);
    renderDiagnostics(res);
    appendLog(
      `[EvilCore] Проверка «${state.selectedServer.name}»: ${res.ok ? "OK" : "ошибка"} — ${res.message}`
    );
    return res;
  } catch (err) {
    const res = { ok: false, message: err?.message || String(err), stages: [] };
    renderDiagnostics(res);
    appendLog(`[EvilCore] Ошибка проверки узла: ${res.message}`);
    return res;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = label || "Проверить узел";
    }
  }
}

async function testTunnelSelected() {
  if (!state.selectedServer) {
    showError("Сначала выберите или загрузите узел.");
    return null;
  }
  const btn = $("btn-test-tunnel");
  const label = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Проверка...";
  }
  try {
    const res = await api.testTunnel(state.selectedServer);
    renderDiagnostics({
      ok: Boolean(res.ok),
      message: res.message || "",
      stages: [
        {
          id: "tunnel",
          label: "Туннель",
          ok: Boolean(res.ok),
          ms: res.latency || 0,
          message: res.message || "",
        },
      ],
    });
    appendLog(
      `[EvilCore] Тест туннеля «${state.selectedServer.name}»: ${res.ok ? "OK" : "ошибка"} — ${
        res.message
      }`
    );
    return res;
  } catch (err) {
    const message = err?.message || String(err);
    renderDiagnostics({
      ok: false,
      message,
      stages: [{ id: "tunnel", label: "Туннель", ok: false, ms: 0, message }],
    });
    appendLog(`[EvilCore] Ошибка теста туннеля: ${message}`);
    return { ok: false, message };
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = label || "Проверить туннель";
    }
  }
}

async function autoBest() {
  const btn = $("btn-home-auto");
  const label = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Пинг...";
  }
  try {
    const res = await runPingAll();
    const alive = res.filter((x) => typeof x.ping === "number").sort((a, b) => a.ping - b.ping);
    if (!alive.length) {
      showError("Ни один сервер не ответил на пинг.");
      return;
    }
    const best = state.servers.find((s) => s.id === alive[0].id);
    if (best) {
      state.selectedServer = best;
      rememberSelection();
      renderActiveServer();
      renderServers();
      switchView("home");
      if (!state.connected) await connectSelected();
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = label || "Автовыбор";
    }
  }
}

async function connectSelected() {
  showError("");
  if (!state.selectedServer) {
    if (state.servers.length > 0) {
      state.selectedServer = state.servers[0];
      rememberSelection();
      renderActiveServer();
      renderServers();
    } else {
      showError("Сначала загрузите ссылку подписки.");
      return;
    }
  }
  try {
    state.connecting = true;
    updateConnectionUI();

    if (state.autoTest) {
      const test = await api.testServer(state.selectedServer);
      renderDiagnostics(test);
      if (!test.ok) {
        state.connecting = false;
        state.connected = false;
        updateConnectionUI();
        showError(test.message || "Проверка узла не пройдена.");
        appendLog(`[EvilCore] Подключение отменено: ${test.message}`);
        return;
      }
    }

    await api.connect(state.selectedServer);
  } catch (err) {
    state.connecting = false;
    state.connected = false;
    updateConnectionUI();
    showError(err?.message || String(err));
  }
}

function appendLog(line) {
  logLines.push(String(line));
  if (logLines.length > MAX_LOG_LINES) {
    logLines.splice(0, logLines.length - MAX_LOG_LINES);
  }
  const box = $("log-box");
  box.textContent = logLines.join("\n");
  box.scrollTop = box.scrollHeight;
}

function updateTunUI() {
  const adminRow = $("tun-admin-row");
  const sysproxyRow = $("sysproxy-row");
  if (adminRow) {
    adminRow.classList.toggle("hidden", !(state.tunMode && !state.isAdmin));
  }
  if (sysproxyRow) {
    sysproxyRow.classList.toggle("hidden", state.tunMode);
  }
}

function applyProfileState(data, { updateConnection = true, pingAfter = false } = {}) {
  if (!data) return;
  if (Array.isArray(data.profiles)) state.profiles = data.profiles;
  if (data.activeProfileId !== undefined) state.activeProfileId = data.activeProfileId;
  if (data.selectedServerId !== undefined) state.selectedServerId = data.selectedServerId;
  state.servers = data.servers || [];
  state.userInfo = data.userInfo || null;
  if (data.subUrl !== undefined) state.subUrl = data.subUrl || "";
  if (data.subUpdatedAt !== undefined) state.subUpdatedAt = data.subUpdatedAt || null;

  if (state.connected) {
    // The tunnel keeps running on the old node until the user reconnects.
    state.selectedServer = data.activeServer || state.selectedServer || pickSelectedServer();
  } else {
    state.selectedServer = pickSelectedServer();
    rememberSelection();
  }

  renderProfiles();
  applySubInput();
  renderSubUpdated();
  renderSidebarSub();
  renderActiveServer();
  renderServers();
  if (updateConnection) updateConnectionUI();
  if (pingAfter) runPingAll();
}

function applyProfileSnapshot(snap) {
  applyProfileState(snap, { updateConnection: true, pingAfter: false });
}

function applySubscriptionResult(res) {
  applyProfileState(res, { updateConnection: false, pingAfter: true });
}

async function runSubscriptionLoad(loader, { silent = false } = {}) {
  if (!silent) showSubError("");
  const buttons = [
    { el: $("btn-refresh-sub"), idle: "Обновить" },
    { el: $("btn-servers-refresh"), idle: "Обновить подписку" },
  ];
  for (const b of buttons) {
    if (b.el) {
      b.el.disabled = true;
      b.el.textContent = "Обновление...";
    }
  }
  try {
    const res = await loader();
    applySubscriptionResult(res);
  } catch (err) {
    const msg = err?.message || String(err);
    if (silent) {
      appendLog(`[EvilCore] Автообновление подписки не удалось: ${msg}`);
    } else {
      showSubError(msg);
    }
  } finally {
    for (const b of buttons) {
      if (b.el) {
        b.el.disabled = false;
        b.el.textContent = b.idle;
      }
    }
  }
}

async function fetchSubUrl(url) {
  const clean = String(url || "").trim();
  if (!clean) {
    showSubError("Введите ссылку подписки.");
    return;
  }
  await runSubscriptionLoad(() => api.fetchSub(clean));
}

async function refreshSubscription({ silent = false } = {}) {
  if (!state.subUrl) {
    if (!silent) showSubError("Сначала сохраните ссылку подписки.");
    return;
  }
  await runSubscriptionLoad(() => api.refreshSub(), { silent });
}

async function saveSubUrl() {
  const url = $("sub-input").value.trim();
  if (!url) {
    showSubError("Введите ссылку подписки.");
    return false;
  }
  showSubError("");
  try {
    const res = await api.saveSubUrl(url);
    applyProfileSnapshot(res);
    appendLog(
      `[EvilCore] Ссылка подписки сохранена${res.encrypted ? " (зашифрована на диске)" : ""}.`
    );
    return true;
  } catch (err) {
    showSubError(err?.message || String(err));
    return false;
  }
}

function fillSettings(st) {
  $("chk-hide-url").checked = Boolean(st.hideSubUrl);
  $("chk-auto-update-sub").checked = st.autoUpdateSub !== false;
  $("chk-auto-test").checked = st.autoTest !== false;
  $("chk-ipv6").checked = Boolean(st.ipv6);
  $("inp-dns1").value = st.dnsPrimary || "";
  $("inp-dns2").value = st.dnsSecondary || "";
  state.bypassPresets = st.bypassPresets || [];
  $("ta-bypass-domains").value = (st.bypassDomains || []).join("\n");
  $("ta-bypass-ips").value = (st.bypassIps || []).join("\n");
  $("ta-bypass-apps").value = (st.bypassApps || []).join("\n");
}

function renderProfiles() {
  const select = $("profile-select");
  const nameInput = $("profile-name");
  if (!select) return;

  select.innerHTML = "";
  for (const profile of state.profiles) {
    const option = document.createElement("option");
    option.value = profile.id;
    const count = Array.isArray(profile.servers) ? profile.servers.length : 0;
    option.textContent = count ? `${profile.name} · ${count} узл.` : profile.name;
    select.appendChild(option);
  }
  if (state.activeProfileId) select.value = state.activeProfileId;

  if (nameInput) {
    const active = state.profiles.find((profile) => profile.id === state.activeProfileId);
    nameInput.value = active ? active.name : "";
    nameInput.disabled = !active;
  }
  const removeBtn = $("btn-profile-remove");
  if (removeBtn) removeBtn.disabled = !state.activeProfileId;
}

function updatePresetCount() {
  const el = $("preset-count");
  if (!el) return;
  const count = state.bypassPresets.length;
  el.textContent = count ? `Выбрано: ${count}` : "Не выбрано";
}

function renderPresets() {
  const container = $("preset-section");
  if (!container) return;
  container.innerHTML = "";

  const groups = new Map();
  for (const preset of presetCatalog) {
    if (!preset || !preset.group) continue;
    if (!groups.has(preset.group)) groups.set(preset.group, []);
    groups.get(preset.group).push(preset);
  }

  const extraGroups = [...groups.keys()].filter((g) => !PRESET_GROUP_ORDER.includes(g));
  const order = [...PRESET_GROUP_ORDER.filter((g) => groups.has(g)), ...extraGroups];

  for (const groupName of order) {
    const groupEl = document.createElement("div");
    groupEl.className = "preset-group";

    const titleEl = document.createElement("div");
    titleEl.className = "preset-group-title";
    titleEl.textContent = groupName;
    groupEl.appendChild(titleEl);

    const gridEl = document.createElement("div");
    gridEl.className = "preset-grid";

    for (const preset of groups.get(groupName)) {
      const selected = state.bypassPresets.includes(preset.id);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `preset-chip${selected ? " active" : ""}`;
      btn.dataset.id = preset.id;
      btn.title = Array.isArray(preset.domains) ? preset.domains.join(", ") : preset.name;

      const logo = document.createElement("span");
      logo.className = "preset-logo";

      const makeFallback = () => {
        logo.classList.add("fallback");
        logo.style.background = preset.color || "#333";
        logo.style.color = preset.fg || "#fff";
        logo.textContent = preset.short || (preset.name || "?").slice(0, 1);
      };

      if (preset.icon) {
        const img = document.createElement("img");
        img.src = `../assets/${preset.icon}`;
        img.alt = "";
        img.loading = "lazy";
        img.draggable = false;
        img.addEventListener("error", () => {
          img.remove();
          makeFallback();
        });
        logo.appendChild(img);
      } else {
        makeFallback();
      }

      const nameEl = document.createElement("span");
      nameEl.className = "preset-name";
      nameEl.textContent = preset.name;

      const markEl = document.createElement("span");
      markEl.className = "preset-mark";
      markEl.textContent = "✓";

      btn.append(logo, nameEl, markEl);
      btn.addEventListener("click", () => togglePreset(preset.id, btn));
      gridEl.appendChild(btn);
    }

    groupEl.appendChild(gridEl);
    container.appendChild(groupEl);
  }

  updatePresetCount();
}

async function togglePreset(id, btn) {
  const index = state.bypassPresets.indexOf(id);
  const selected = index < 0;
  if (selected) state.bypassPresets.push(id);
  else state.bypassPresets.splice(index, 1);
  if (btn) btn.classList.toggle("active", selected);
  updatePresetCount();
  await persistBypass();
}

async function persistBypass() {
  showBypassError("");
  try {
    const res = await api.saveBypass({
      presets: state.bypassPresets,
      domains: $("ta-bypass-domains").value,
      ips: $("ta-bypass-ips").value,
      apps: $("ta-bypass-apps").value,
    });
    state.bypassPresets = res.bypassPresets || [];
    state.bypassDomains = res.bypassDomains || [];
    state.bypassIps = res.bypassIps || [];
    state.bypassApps = res.bypassApps || [];
    $("ta-bypass-ips").value = state.bypassIps.join("\n");
    if (res.ignoredIps > 0) {
      showBypassError(`Пропущено некорректных IP/CIDR: ${res.ignoredIps}.`);
    }
    appendLog(
      `[EvilCore] Bypass: сервисов ${state.bypassPresets.length}, доменов ${state.bypassDomains.length}, IP ${state.bypassIps.length}, приложений ${state.bypassApps.length}.`
    );
    return res;
  } catch (err) {
    showBypassError(err?.message || String(err));
    return null;
  }
}

async function loadAbout() {
  try {
    const info = await api.getAppInfo();
    $("about-version").textContent = `v${info.version}`;
    $("about-app-version").textContent = `v${info.version}`;
    $("about-engine").textContent = `Electron ${info.electron} · Chromium ${info.chrome}`;
    $("about-platform").textContent = info.platform;
  } catch {
    // ignore
  }
}

async function init() {
  $("btn-min").addEventListener("click", () => api.winMinimize());
  $("btn-tray").addEventListener("click", () => api.winHide());
  $("btn-close").addEventListener("click", () => api.winClose());

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  $("btn-goto-servers").addEventListener("click", () => switchView("servers"));
  $("btn-clear-logs").addEventListener("click", () => {
    logLines.length = 0;
    appendLog("[EvilCore] Журнал очищен.");
  });
  $("btn-open-tg").addEventListener("click", () => api.openExternal("https://t.me/evilcorevpn"));
  $("btn-about-tg").addEventListener("click", () => api.openExternal("https://t.me/evilcorevpn"));

  $("chk-sysproxy").addEventListener("change", (e) => api.setSystemProxyEnabled(e.target.checked));
  $("chk-bypass-ru").addEventListener("change", (e) => {
    state.bypassRu = e.target.checked;
    api.setRoutingMode(e.target.checked);
  });
  $("chk-autostart").addEventListener("change", (e) => api.setAutoStart(e.target.checked));
  $("chk-tun").addEventListener("change", async (e) => {
    state.tunMode = e.target.checked;
    await api.setTunMode(state.tunMode);
    updateTunUI();
    if (state.connected) {
      await api.disconnect();
      await connectSelected();
    }
  });
  $("btn-relaunch-admin").addEventListener("click", () => api.relaunchAdmin());

  $("btn-save-sub").addEventListener("click", () => saveSubUrl());
  $("btn-refresh-sub").addEventListener("click", () => refreshSubscription());
  $("btn-servers-refresh").addEventListener("click", () => refreshSubscription());
  $("btn-toggle-url").addEventListener("click", () => {
    const current = $("sub-input").value;
    state.showUrl = !state.showUrl;
    applySubInput();
    $("sub-input").value = current;
  });

  $("btn-test-server").addEventListener("click", () => testSelected());
  $("btn-test-tunnel").addEventListener("click", () => testTunnelSelected());

  $("profile-select").addEventListener("change", async (e) => {
    try {
      applyProfileSnapshot(await api.profileSelect(e.target.value));
    } catch (err) {
      showSubError(err?.message || String(err));
    }
  });
  $("btn-profile-add").addEventListener("click", async () => {
    try {
      applyProfileSnapshot(await api.profileAdd({}));
    } catch (err) {
      showSubError(err?.message || String(err));
    }
  });
  $("btn-profile-remove").addEventListener("click", async () => {
    if (!state.activeProfileId) return;
    try {
      applyProfileSnapshot(await api.profileRemove(state.activeProfileId));
    } catch (err) {
      showSubError(err?.message || String(err));
    }
  });
  const profileNameInput = $("profile-name");
  const saveProfileName = async () => {
    if (!state.activeProfileId) return;
    const name = profileNameInput.value.trim();
    if (!name) {
      renderProfiles();
      return;
    }
    try {
      applyProfileSnapshot(await api.profileRename({ id: state.activeProfileId, name }));
    } catch (err) {
      showSubError(err?.message || String(err));
    }
  };
  profileNameInput.addEventListener("change", saveProfileName);
  profileNameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.target.blur();
  });

  $("btn-save-bypass").addEventListener("click", () => persistBypass());

  $("btn-save-dns").addEventListener("click", async () => {
    showDnsError("");
    try {
      const res = await api.saveNetwork({
        dnsPrimary: $("inp-dns1").value.trim(),
        dnsSecondary: $("inp-dns2").value.trim(),
        ipv6: $("chk-ipv6").checked,
      });
      if (!res.ok) {
        showDnsError(res.message);
        return;
      }
      state.dnsPrimary = res.dnsPrimary;
      state.dnsSecondary = res.dnsSecondary;
      state.ipv6 = res.ipv6;
      $("inp-dns1").value = res.dnsPrimary;
      $("inp-dns2").value = res.dnsSecondary;
      appendLog(
        `[EvilCore] DNS: ${res.dnsPrimary}${res.dnsSecondary ? ` / ${res.dnsSecondary}` : ""} · IPv6 ${
          res.ipv6 ? "включён" : "выключен"
        }`
      );
    } catch (err) {
      showDnsError(err?.message || String(err));
    }
  });

  $("chk-hide-url").addEventListener("change", async (e) => {
    state.hideSubUrl = await api.setHideSubUrl(e.target.checked);
    state.showUrl = false;
    applySubInput();
  });
  $("chk-auto-update-sub").addEventListener("change", async (e) => {
    state.autoUpdateSub = await api.setAutoUpdateSub(e.target.checked);
  });
  $("chk-auto-test").addEventListener("change", async (e) => {
    state.autoTest = await api.setAutoTest(e.target.checked);
  });

  $("power-btn").addEventListener("click", async () => {
    if (state.connected || state.connecting) {
      await api.disconnect();
    } else {
      await connectSelected();
    }
  });

  $("btn-ping-all").addEventListener("click", () => runPingAll());
  $("btn-auto-best").addEventListener("click", () => autoBest());
  $("btn-home-auto").addEventListener("click", () => autoBest());
  $("btn-home-servers").addEventListener("click", () => switchView("servers"));

  api.onStatus((st) => {
    state.connected = st.connected;
    state.connecting = st.connecting;
    state.connectedAt = st.connectedAt;
    if (st.activeServer) {
      state.selectedServer = st.activeServer;
      state.selectedServerId = st.activeServer.id;
      renderActiveServer();
      renderServers();
    }
    if (!st.connected) {
      state.traffic = { up: 0, down: 0, upTotal: 0, downTotal: 0 };
    }
    updateConnectionUI();
  });

  api.onLog((line) => appendLog(line));
  api.onTraffic((traffic) => {
    state.traffic = traffic || { up: 0, down: 0, upTotal: 0, downTotal: 0 };
    updateTrafficUI();
  });
  api.onDeepLink(async (url) => {
    appendLog(`[EvilCore] Получена подписка по ссылке evilcore://`);
    switchView("home");
    state.showUrl = true;
    try {
      applyProfileSnapshot(await api.profileAdd({ url }));
      applySubInput();
      await fetchSubUrl(url);
    } catch (err) {
      showSubError(err?.message || String(err));
    }
  });

  const [initSt, catalog] = await Promise.all([
    api.getState(),
    api.getBypassPresets().catch(() => []),
  ]);
  presetCatalog = Array.isArray(catalog) ? catalog : [];

  state.connected = initSt.connected;
  state.connecting = initSt.connecting;
  state.connectedAt = initSt.connectedAt;
  state.servers = initSt.servers || [];
  state.userInfo = initSt.userInfo || null;
  state.profiles = Array.isArray(initSt.profiles) ? initSt.profiles : [];
  state.activeProfileId = initSt.activeProfileId || null;
  state.selectedServerId = initSt.selectedServerId || null;
  state.hasBinary = Boolean(initSt.hasBinary);
  state.hasTunBinary = Boolean(initSt.hasTunBinary);
  state.isAdmin = Boolean(initSt.isAdmin);
  state.tunMode = Boolean(initSt.tunMode);
  state.subUrl = initSt.subUrl || "";
  state.subUpdatedAt = initSt.subUpdatedAt || null;
  state.hideSubUrl = Boolean(initSt.hideSubUrl);
  state.autoUpdateSub = initSt.autoUpdateSub !== false;
  state.autoTest = initSt.autoTest !== false;
  state.bypassRu = initSt.bypassRu !== false;
  state.bypassPresets = initSt.bypassPresets || [];
  state.bypassDomains = initSt.bypassDomains || [];
  state.bypassIps = initSt.bypassIps || [];
  state.bypassApps = initSt.bypassApps || [];
  state.dnsPrimary = initSt.dnsPrimary || "1.1.1.1";
  state.dnsSecondary = initSt.dnsSecondary || "";
  state.ipv6 = Boolean(initSt.ipv6);
  state.selectedServer =
    state.servers.find((srv) => srv.id === state.selectedServerId) ||
    initSt.activeServer ||
    state.servers[0] ||
    null;
  if (state.selectedServer) {
    state.selectedServerId = state.selectedServer.id;
    rememberSelection();
  }

  $("chk-sysproxy").checked = initSt.systemProxy !== false;
  $("chk-bypass-ru").checked = initSt.bypassRu !== false;
  $("chk-autostart").checked = Boolean(initSt.autoStart);
  $("chk-tun").checked = state.tunMode;
  fillSettings(state);
  renderProfiles();
  renderPresets();
  applySubInput();
  renderSubUpdated();

  const coreBadge = $("core-badge");
  const coreText = $("core-text");
  const ready = state.hasBinary && state.hasTunBinary;
  coreBadge.classList.toggle("ready", ready);
  coreText.textContent = ready
    ? state.isAdmin
      ? "Ядра готовы (Admin)"
      : "Xray + sing-box готовы"
    : "Проверьте папку bin/";

  updateTunUI();
  loadAbout();

  renderActiveServer();
  renderSidebarSub();
  renderServers();
  updateConnectionUI();
  if (state.autoUpdateSub && state.subUrl) {
    refreshSubscription({ silent: true });
  } else if (state.servers.length) {
    runPingAll();
  }

  setInterval(() => {
    if (state.autoUpdateSub && state.subUrl) {
      refreshSubscription({ silent: true });
    }
  }, 6 * 60 * 60 * 1000);

  const splash = $("splash");
  if (splash) {
    setTimeout(() => splash.classList.add("done"), 950);
  }
}

init();
