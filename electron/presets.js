// Built-in bypass presets: services that usually break behind a VPN
// (banks, government portals, local marketplaces, etc).
// Each preset is just a named group of domains routed directly.

const BYPASS_PRESETS = [
  // ----- Банки -----------------------------------------------------
  {
    id: "sberbank",
    name: "Сбербанк",
    short: "С",
    color: "#21A038",
    fg: "#ffffff",
    group: "Банки",
    domains: [
      "sberbank.ru",
      "sber.ru",
      "sberbank.com",
      "sbrf.ru",
      "online.sberbank.ru",
      "id.sber.ru",
      "sberbankins.ru",
    ],
  },
  {
    id: "tbank",
    name: "Т-Банк",
    short: "Т",
    color: "#FFDD2D",
    fg: "#161616",
    group: "Банки",
    domains: ["tbank.ru", "tinkoff.ru", "tinkoff.com", "tcsbank.ru"],
  },
  {
    id: "vtb",
    name: "ВТБ",
    short: "ВТБ",
    color: "#0A2896",
    fg: "#ffffff",
    group: "Банки",
    domains: ["vtb.ru", "vtb24.ru", "vtb.com"],
  },
  {
    id: "alfabank",
    name: "Альфа-Банк",
    short: "А",
    color: "#EF3124",
    fg: "#ffffff",
    group: "Банки",
    domains: ["alfabank.ru", "alfa.ru", "alfabank.com"],
  },
  {
    id: "gazprombank",
    name: "Газпромбанк",
    short: "Г",
    color: "#00539F",
    fg: "#ffffff",
    group: "Банки",
    domains: ["gazprombank.ru", "gpb.ru"],
  },
  {
    id: "raiffeisen",
    name: "Райффайзен",
    short: "Р",
    color: "#FFED00",
    fg: "#161616",
    group: "Банки",
    domains: ["raiffeisen.ru"],
  },
  {
    id: "sovcombank",
    name: "Совкомбанк",
    short: "С",
    color: "#00A651",
    fg: "#ffffff",
    group: "Банки",
    domains: ["sovcombank.ru", "sovcom.ru"],
  },
  {
    id: "rshb",
    name: "Россельхозбанк",
    short: "Р",
    color: "#007A33",
    fg: "#ffffff",
    group: "Банки",
    domains: ["rshb.ru", "rshb.com"],
  },
  {
    id: "psb",
    name: "ПСБ",
    short: "П",
    color: "#0079C2",
    fg: "#ffffff",
    group: "Банки",
    domains: ["psbank.ru", "psb.ru"],
  },
  {
    id: "mtsbank",
    name: "МТС Банк",
    short: "М",
    color: "#E30611",
    fg: "#ffffff",
    group: "Банки",
    domains: ["mtsbank.ru"],
  },
  {
    id: "otkritie",
    name: "Открытие",
    short: "О",
    color: "#00A3E0",
    fg: "#ffffff",
    group: "Банки",
    domains: ["open.ru", "otkritie.ru"],
  },

  // ----- Госуслуги -------------------------------------------------
  {
    id: "gosuslugi",
    name: "Госуслуги",
    short: "Г",
    color: "#0D4CD3",
    fg: "#ffffff",
    group: "Госуслуги",
    domains: ["gosuslugi.ru", "esia.gosuslugi.ru"],
  },
  {
    id: "nalog",
    name: "Налоги",
    short: "Н",
    color: "#1F5FA8",
    fg: "#ffffff",
    group: "Госуслуги",
    domains: ["nalog.gov.ru", "nalog.ru"],
  },
  {
    id: "mos",
    name: "Мос.ру",
    short: "М",
    color: "#E5352B",
    fg: "#ffffff",
    group: "Госуслуги",
    domains: ["mos.ru"],
  },
  {
    id: "sfr",
    name: "Соцфонд",
    short: "С",
    color: "#0E5A9C",
    fg: "#ffffff",
    group: "Госуслуги",
    domains: ["sfr.gov.ru", "pfr.gov.ru"],
  },

  // ----- Магазины --------------------------------------------------
  {
    id: "ozon",
    name: "Ozon",
    short: "O",
    color: "#005BFF",
    fg: "#ffffff",
    group: "Магазины",
    domains: ["ozon.ru", "ozon.com"],
  },
  {
    id: "wildberries",
    name: "Wildberries",
    short: "W",
    color: "#CB11AB",
    fg: "#ffffff",
    group: "Магазины",
    domains: ["wildberries.ru", "wb.ru"],
  },
  {
    id: "avito",
    name: "Авито",
    short: "А",
    color: "#FF6163",
    fg: "#ffffff",
    group: "Магазины",
    domains: ["avito.ru"],
  },
  {
    id: "dns",
    name: "DNS",
    short: "D",
    color: "#FFB800",
    fg: "#161616",
    group: "Магазины",
    domains: ["dns-shop.ru"],
  },
  {
    id: "mvideo",
    name: "М.Видео",
    short: "М",
    color: "#E31E24",
    fg: "#ffffff",
    group: "Магазины",
    domains: ["mvideo.ru"],
  },
  {
    id: "sbermarket",
    name: "СберМаркет",
    short: "С",
    color: "#21A038",
    fg: "#ffffff",
    group: "Магазины",
    domains: ["sbermarket.ru"],
  },

  // ----- Сервисы ---------------------------------------------------
  {
    id: "yandex",
    name: "Яндекс",
    short: "Я",
    color: "#FC3F1D",
    fg: "#ffffff",
    group: "Сервисы",
    domains: [
      "yandex.ru",
      "yandex.com",
      "ya.ru",
      "yandex.net",
      "yastatic.net",
      "yandexcloud.net",
    ],
  },
  {
    id: "vk",
    name: "VK",
    short: "VK",
    color: "#0077FF",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["vk.com", "vk.ru", "vk.me", "userapi.com", "vk-cdn.net"],
  },
  {
    id: "ok",
    name: "Одноклассники",
    short: "О",
    color: "#EE8208",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["ok.ru", "odnoklassniki.ru"],
  },
  {
    id: "mail",
    name: "Mail.ru",
    short: "@",
    color: "#005FF9",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["mail.ru", "imgsmail.ru", "mycdn.me"],
  },
  {
    id: "rutube",
    name: "Rutube",
    short: "R",
    color: "#EA1A22",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["rutube.ru"],
  },
  {
    id: "kaspersky",
    name: "Kaspersky",
    short: "K",
    color: "#00A88E",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["kaspersky.ru", "kaspersky.com", "kaspersky-labs.com"],
  },
  {
    id: "2gis",
    name: "2ГИС",
    short: "2",
    color: "#00B956",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["2gis.ru", "2gis.com"],
  },
  {
    id: "mts",
    name: "МТС",
    short: "М",
    color: "#E30611",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["mts.ru"],
  },
  {
    id: "beeline",
    name: "Билайн",
    short: "Б",
    color: "#FFCC00",
    fg: "#161616",
    group: "Сервисы",
    domains: ["beeline.ru", "beeline.com"],
  },
  {
    id: "megafon",
    name: "МегаФон",
    short: "М",
    color: "#00B956",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["megafon.ru"],
  },
  {
    id: "tele2",
    name: "Т2",
    short: "Т2",
    color: "#FDD835",
    fg: "#161616",
    group: "Сервисы",
    domains: ["tele2.ru", "t2.ru"],
  },
  {
    id: "cdek",
    name: "СДЭК",
    short: "С",
    color: "#00B33C",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["cdek.ru"],
  },
  {
    id: "pochta",
    name: "Почта России",
    short: "П",
    color: "#0055A5",
    fg: "#ffffff",
    group: "Сервисы",
    domains: ["pochta.ru", "russianpost.ru"],
  },
];

const PRESET_IDS = new Set(BYPASS_PRESETS.map((preset) => preset.id));

function presetCatalog() {
  return BYPASS_PRESETS.map((preset) => ({
    id: preset.id,
    name: preset.name,
    short: preset.short,
    color: preset.color,
    fg: preset.fg,
    group: preset.group,
    domains: [...preset.domains],
  }));
}

function sanitizePresetIds(ids) {
  const list = Array.isArray(ids) ? ids : [];
  const out = [];
  for (const raw of list) {
    const id = String(raw || "").trim();
    if (PRESET_IDS.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

function presetDomains(ids) {
  const wanted = new Set(sanitizePresetIds(ids));
  const out = [];
  for (const preset of BYPASS_PRESETS) {
    if (!wanted.has(preset.id)) continue;
    for (const domain of preset.domains) {
      if (!out.includes(domain)) out.push(domain);
    }
  }
  return out;
}

module.exports = {
  presetCatalog,
  sanitizePresetIds,
  presetDomains,
};
