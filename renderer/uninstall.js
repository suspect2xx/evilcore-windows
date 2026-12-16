const api = window.evilcoreUninstall;

const $ = (id) => document.getElementById(id);

function showError(message) {
  const el = $("u-error");
  if (!message) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = message;
  el.classList.remove("hidden");
}

async function init() {
  $("btn-close").addEventListener("click", () => api.close());
  $("btn-cancel").addEventListener("click", () => api.close());

  $("btn-remove").addEventListener("click", async () => {
    showError("");
    $("btn-remove").disabled = true;
    $("view-confirm").classList.remove("active");
    $("view-wait").classList.add("active");

    try {
      const res = await api.run({ removeData: $("opt-remove-data").checked });
      if (!res.ok) throw new Error(res.message || "Не удалось удалить приложение.");
    } catch (err) {
      $("view-wait").classList.remove("active");
      $("view-confirm").classList.add("active");
      $("btn-remove").disabled = false;
      showError(err?.message || String(err));
    }
  });

  try {
    const info = await api.info();
    $("u-path").textContent = info.dir;
    $("u-path").title = info.dir;
  } catch {
    // ignore
  }
}

init();
