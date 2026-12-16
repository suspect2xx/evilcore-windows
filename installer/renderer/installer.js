const api = window.evilcoreSetup;

const $ = (id) => document.getElementById(id);

let info = null;
let busy = false;

function showView(name) {
  document.querySelectorAll(".view").forEach((v) => {
    v.classList.toggle("active", v.id === `view-${name}`);
  });
}

function showError(message) {
  const el = $("setup-error");
  if (!message) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = message;
  el.classList.remove("hidden");
}

function appendLog(line) {
  const box = $("progress-log");
  box.textContent += (box.textContent ? "\n" : "") + line;
  box.scrollTop = box.scrollHeight;
}

function setProgress(percent, stage) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  $("progress-fill").style.width = `${value}%`;
  $("progress-percent").textContent = `${value}%`;
  if (stage) $("progress-stage").textContent = stage;
}

async function loadInfo() {
  info = await api.getInfo();
  $("install-path").value = info.defaultDir;
  $("app-version").textContent = `v${info.version}`;
  $("setup-size").textContent = `Размер: ${info.sizeText}`;

  if (info.installed) {
    $("install-title").textContent = "Обновление EvilCore";
    $("btn-install").textContent = "Обновить";
  }
}

async function install() {
  if (busy) return;
  showError("");

  const dir = $("install-path").value.trim();
  if (!dir) {
    showError("Укажите папку установки.");
    return;
  }

  busy = true;
  $("btn-install").disabled = true;

  $("progress-log").textContent = "";
  setProgress(0, "Подготовка…");
  showView("progress");

  try {
    const res = await api.install({
      dir,
      desktopShortcut: $("opt-desktop").checked,
      autoStart: $("opt-autostart").checked,
      launchAfter: $("opt-launch").checked,
    });

    $("done-title").textContent = res.updated ? "EvilCore обновлён" : "EvilCore установлен";
    $("done-sub").textContent = res.updated
      ? "Новая версия установлена поверх предыдущей."
      : "Приложение готово к работе.";
    $("done-path").textContent = res.dir;
    $("btn-run").classList.toggle("hidden", Boolean($("opt-launch").checked));
    showView("done");
  } catch (err) {
    showView("setup");
    showError(err?.message || String(err));
  } finally {
    busy = false;
    $("btn-install").disabled = false;
  }
}

async function init() {
  $("btn-min").addEventListener("click", () => api.minimize());
  $("btn-close").addEventListener("click", () => api.close());

  $("btn-browse").addEventListener("click", async () => {
    const picked = await api.browse();
    if (picked) $("install-path").value = picked;
  });

  $("btn-install").addEventListener("click", install);
  $("btn-finish").addEventListener("click", () => api.close());
  $("btn-run").addEventListener("click", async () => {
    const res = await api.launch();
    if (res.ok) {
      $("btn-run").textContent = "EvilCore запущен";
      $("btn-run").disabled = true;
    } else {
      showError(res.message || "Не удалось запустить EvilCore.");
      showView("setup");
    }
  });

  api.onProgress(({ percent, stage }) => {
    setProgress(percent, stage);
    if (stage && !stage.startsWith("Распаковка файлов… ")) {
      appendLog(stage);
    }
  });

  $("install-path").addEventListener("keydown", (e) => {
    if (e.key === "Enter") install();
  });

  try {
    await loadInfo();
  } catch (err) {
    showError(err?.message || String(err));
  }
}

init();
