// Downloads original brand icons for bypass presets and stores them in
// assets/presets/<id>.<ext> together with an icons.json manifest.
//
// Sources (in order): Yandex favicon proxy, icon.horse, Google favicons,
// DuckDuckGo icons. Only the first valid image >= 48px is used.
//
// Usage: node scripts/fetch-preset-icons.js

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { presetCatalog } = require("../electron/presets.js");

const OUT_DIR = path.join(__dirname, "..", "assets", "presets");
const MANIFEST = path.join(OUT_DIR, "icons.json");
const MIN_SIZE = 48;

function imageInfo(buf) {
  if (buf.length > 24 && buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") {
    return { ext: "png", w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) {
        off++;
        continue;
      }
      const marker = buf[off + 1];
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        off += 2;
        continue;
      }
      const len = buf.readUInt16BE(off + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { ext: "jpg", w: buf.readUInt16BE(off + 7), h: buf.readUInt16BE(off + 5) };
      }
      off += 2 + len;
    }
  }
  if (buf.length > 6 && buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) {
    return { ext: "ico", w: buf[6] || 256, h: buf[7] || 256 };
  }
  if (buf.length > 10 && buf.toString("ascii", 0, 4) === "GIF8") {
    return { ext: "gif", w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  }
  return null;
}

async function grab(url) {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) EvilCore/1.0" },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const info = imageInfo(buf);
    if (!info || info.w < MIN_SIZE || info.h < MIN_SIZE) return null;
    return { buf, ...info, bytes: buf.length };
  } catch {
    return null;
  }
}

function sources(domain) {
  return [
    `https://favicon.yandex.net/favicon/v2/${domain}?size=120`,
    `https://icon.horse/icon/${domain}`,
    `https://www.google.com/s2/favicons?domain=${domain}&sz=256`,
    `https://icons.duckduckgo.com/ip3/${domain}.ico`,
  ];
}

async function downloadWithFallback(domain) {
  for (const url of sources(domain)) {
    const img = await grab(url);
    if (img) return img;
  }
  return null;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const catalog = presetCatalog();
  const manifest = {};
  const hashes = new Map();
  const failed = [];

  for (const preset of catalog) {
    const domain = preset.domains && preset.domains[0];
    if (!domain) {
      failed.push({ id: preset.id, reason: "no domain" });
      continue;
    }

    process.stdout.write(`${preset.id.padEnd(13)} ${domain.padEnd(22)} `);
    const img = await downloadWithFallback(domain);
    if (!img) {
      console.log("FAILED");
      failed.push({ id: preset.id, domain, reason: "no valid image" });
      continue;
    }

    const filename = `${preset.id}.${img.ext}`;
    const filePath = path.join(OUT_DIR, filename);
    fs.writeFileSync(filePath, img.buf);
    manifest[preset.id] = filename;

    const hash = crypto.createHash("sha1").update(img.buf).digest("hex");
    if (!hashes.has(hash)) hashes.set(hash, []);
    hashes.get(hash).push(preset.id);

    console.log(`${img.ext} ${img.w}x${img.h} ${img.bytes}b -> ${filename}`);
  }

  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);

  const duplicates = [...hashes.entries()].filter(([, ids]) => ids.length > 1);
  if (duplicates.length) {
    console.log("\nSuspicious identical icons (possible placeholders):");
    for (const [hash, ids] of duplicates) console.log(`  ${hash.slice(0, 10)}: ${ids.join(", ")}`);
  }
  if (failed.length) {
    console.log("\nFailed:");
    for (const f of failed) console.log(`  ${f.id} (${f.domain || "-"}): ${f.reason}`);
  }

  console.log(`\nDone: ${Object.keys(manifest).length}/${catalog.length} icons in assets/presets/`);
}

main();
