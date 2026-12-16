# EvilCore Desktop

Десктопный VPN-клиент для Windows с поддержкой протоколов **VLESS + Reality / TLS** на базе **Electron**, **Xray-core** и **sing-box**.

---

## Возможности

- **Два режима работы:**
  - **Системный прокси (`Xray-core`)** — локальные SOCKS5 (`127.0.0.1:10808`) и HTTP (`127.0.0.1:10809`) прокси с автоматической настройкой системного прокси Windows.
  - **TUN-режим (`sing-box` + `wintun.dll`)** — системный виртуальный сетевой интерфейс для маршрутизации всего трафика (включая игры и приложения, игнорирующие системный прокси).
- **Профили и подписки:** импорт по `https://` ссылке или `evilcore://add/...`, поддержка plain/base64 `vless://` и Xray JSON, автоподхват `subscription-userinfo` (лимит трафика и срок действия).
- **Умный обход (Bypass):**
  - Встроенные пресеты для российских банков, Госуслуг, маркетплейсов и сервисов (`electron/presets.js`).
  - Пользовательские списки доменов, IP/CIDR и процессов (в TUN-режиме).
  - Переключатель прямого маршрута для `.ru` / `.su` / `.рф`.
- **Диагностика узлов:** массовый TCP-пинг (с ограничением конкурентности), пошаговая проверка `DNS → TCP → TLS` и реальный сквозной тест туннеля (`testTunnel`).
- **Мониторинг трафика:** скорость и суммарный трафик за сессию в реальном времени (через Xray Stats API или sing-box Clash API).

---

## Почему это НЕ вирус (прозрачность и безопасность)

Самописные VPN-клиенты на Electron без дорогостоящей EV-подписи кода (Code Signing Certificate) часто вызывают предупреждения **Windows SmartScreen** или эвристик антивирусов. Ниже — полный разбор того, что именно делает код и зачем ему системные права:

1. **Использование `reg.exe` и `powershell.exe`:**
   - **Системный прокси** (`electron/win32.js`): при подключении в режиме прокси программа прописывает `ProxyEnable`, `ProxyServer` (`127.0.0.1:10809`) и `ProxyOverride` в ветку текущего пользователя `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` и вызывает Win32 `InternetSetOption` (`wininet.dll`), чтобы браузеры сразу увидели прокси. При отключении или выходе из программы `ProxyEnable` сбрасывается в `0`.
   - **Автозапуск и ярлыки** (`installer/main.js`, `electron/uninstall.js`): запись в `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (только если включена галочка автозапуска), регистрация в `HKCU\...\Uninstall\EvilCore` и создание `.lnk` ярлыков.
   - **Удаление** (`electron/uninstall.js`): запущенный `.exe` в Windows блокирует собственную папку, поэтому деинсталлятор запускает фоновый PowerShell-скрипт с задержкой 4 секунды для удаления папки программы после закрытия процесса.

2. **Права администратора в TUN-режиме:**
   - Для создания виртуального сетевого адаптера (`wintun.dll`) и перенаправления системного трафика ядро `sing-box` требует прав администратора. При обычном запуске в режиме системного прокси права администратора **не требуются** (`requestedExecutionLevel: asInvoker`).

3. **Хранение данных:**
   - Ссылки подписок и список серверов сохраняются локально в `evilcore-state.json` в папке `userData` и шифруются встроенным в Electron механизмом `safeStorage` (Windows DPAPI).
   - Программа **не собирает телеметрию**, не отправляет данные третьим лицам и обращается по сети только к:
     - указанному вами URL подписки;
     - выбранному VPN-серверу;
     - `www.gstatic.com` / `cp.cloudflare.com` (только при явном нажатии кнопки «Проверить туннель»).

4. **Изоляция Electron:**
   - Во всех окнах включены `contextIsolation: true`, `nodeIntegration: false`, строгий `Content-Security-Policy` и `contextBridge`.
   - Ссылки из интерфейса (`app:open-external`) открываются только для протоколов `http:` и `https:`.

5. **Открытые ядра:**
   - В качестве транспортных ядер используются официальные бинарники [Xray-core](https://github.com/XTLS/Xray-core) и [sing-box](https://github.com/SagerNet/sing-box), которые при сборке из исходников скачиваются напрямую с GitHub Releases скриптом `scripts/fetch-cores.ps1`.

---

## Структура проекта

```text
├── electron/
│   ├── main.js              # Точка входа Electron, окна, трей, IPC-хэндлеры
│   ├── preload.js           # Безопасный contextBridge API для рендерера
│   ├── vpn.js               # Фасад для модулей VPN-подсистемы
│   ├── subscription.js      # Загрузка и парсинг подписок (vless://, Xray JSON)
│   ├── configs.js           # Генераторы конфигов Xray и sing-box
│   ├── diagnostics.js       # TCP-пинг, DNS/TCP/TLS-диагностика, тест туннеля
│   ├── core-runner.js       # Управление дочерним процессом ядра и статистикой
│   ├── state.js             # Состояние, профили, шифрование safeStorage
│   ├── traffic.js           # Мониторинг трафика (Xray Stats / Clash API)
│   ├── presets.js           # Встроенные пресеты обхода (банки, сервисы и т.д.)
│   ├── win32.js             # Работа с реестром, прокси, правами администратора
│   └── uninstall.js         # Логика встроенного деинсталлятора (--uninstall)
├── renderer/                # UI (HTML / CSS / Vanilla JS)
├── installer/               # Кастомный установщик на базе Electron + 7za
├── scripts/
│   ├── fetch-cores.ps1      # Загрузка xray.exe, sing-box.exe и wintun.dll
│   ├── build.js             # Полная сборка приложения и установщика
│   └── afterPack.js         # Обновление метаданных и иконки .exe через rcedit
└── tests/
    └── core.test.js         # Юнит-тесты парсера, конфигов и валидаторов
```

---

## Сборка и запуск из исходников

Требования: **Windows 10/11 (x64)**, **Node.js 18+**.

```powershell
# 1. Установить зависимости
npm install

# 2. Скачать ядра (xray.exe, sing-box.exe, wintun.dll) в папку bin/
powershell -ExecutionPolicy Bypass -File scripts/fetch-cores.ps1

# 3. Запустить тесты
npm test

# 4. Запустить в режиме разработки
npm start

# 5. Собрать установщик (dist/EvilCore-Setup-<version>.exe)
npm run build
```
