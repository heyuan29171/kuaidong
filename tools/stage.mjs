import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const scripts = ["song", "audio", "training", "game", "leaderboard", "editor", "main"].map(n => "js/" + n + ".js");
const avatars = ["idle", "excite", "happy", "sad"].map(n => "img/lycaon-" + n + ".svg");
const icons = ["img/kd-192.png", "img/kd-512.png"];
const shell = ["index.html", "manifest.webmanifest", "css/style.css", ...scripts, ...avatars, ...icons];
const assets = [...shell, "sw.js", ".nojekyll"];
const directories = ["js", "css", "img"];

function requireValid(ok, message) {
  if (!ok) throw new Error(message);
}

function sameFiles(actual, expected, label) {
  const want = new Set(expected);
  requireValid(actual.length === want.size && actual.every(f => want.delete(f)),
    label + " does not match the release list or cache version");
}

// Parse only the current literal list and its two map expansions. Do not run
// application or worker code during packaging. An unfamiliar format fails closed.
function workerURLs(source) {
  const version = source.match(/\bconst\s+cacheName\s*=\s*prefix\s*\+\s*"(\d+)"\s*;/)?.[1];
  const body = source.match(/\bconst\s+files\s*=\s*\[([\s\S]*?)\]\s*\.map\(\s*path\s*=>\s*new URL\(path,\s*self\.registration\.scope\)\.href\s*\)/)?.[1];
  requireValid(version && body, "Unsupported sw.js cache declaration");
  const expanded = body.replace(
    /\.\.\.(\[[^\]]+\])\.map\(name\s*=>\s*"([^"]+)"\s*\+\s*name\s*\+\s*"([^"]+)"\)/g,
    (_, items, start, end) => JSON.parse(items).map(item => JSON.stringify(start + item + end)).join(",")
  );
  const urls = JSON.parse("[" + expanded.replace(/,\s*$/, "") + "]");
  const expected = shell.map(f => /\.(css|js)$/.test(f) ? f + "?v=" + version : f);
  sameFiles(urls, expected, "sw.js");
  requireValid(urls[0] === "index.html", "sw.js must use index.html as its navigation fallback");
  return expected;
}

function validate(files) {
  const text = name => files.get(name).toString("utf8");
  // Never include the matched value in CI output. Only the file name is useful here.
  for (const name of assets) {
    if (name.endsWith(".png")) continue;
    const src = text(name);
    const personal = /(?:^|[{\s,])["']?(?:playerId|adminKey|authToken|privateKey)["']?\s*:\s*["'][^"']+["']/i;
    const privateFile = /(?:data:audio\/|-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|[A-Za-z]:[\\/]Users[\\/]|\/Users\/[^/]+\/)/i;
    requireValid(!personal.test(src) && !privateFile.test(src),
      "Possible private data in " + name);
  }
  const expected = workerURLs(text("sw.js"));
  const allowed = new Set([...expected, "sw.js"]);
  const base = "https://stage.invalid/game/";
  function check(raw, from = "index.html") {
    const ref = raw.trim();
    if (ref.startsWith("#")) return;
    const url = new URL(ref, base + from);
    url.hash = "";
    const name = url.href.slice(base.length);
    requireValid(ref && !/^(?:[a-z]+:|[\\/])/i.test(ref) && url.href.startsWith(base) && allowed.has(name),
      "Unlisted resource or stale version in " + from);
    return name;
  }

  const pageScripts = [], pageLinks = [];
  function markup(source, name) {
    const tags = source.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<([\w:-]+)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/g);
    for (const [tag, type] of tags) {
      const kind = type.toLowerCase();
      requireValid(kind !== "base", "Unexpected base URL in " + name);
      for (const [, attr, double, single, bare] of tag.matchAll(/\s(src|href|xlink:href|poster|data|srcset|imagesrcset|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
        const value = double ?? single ?? bare;
        if (kind === "a" && attr.toLowerCase() === "href" && /^https?:\/\//i.test(value)) continue;
        if (/srcset/i.test(attr)) {
          for (const item of value.split(",")) check(item.trim().split(/\s+/)[0], name);
        } else {
          const ref = check(value, name);
          if (name === "index.html" && kind === "script" && attr.toLowerCase() === "src") pageScripts.push(ref);
          if (name === "index.html" && kind === "link" && attr.toLowerCase() === "href" && !icons.includes(ref)) pageLinks.push(ref);
        }
      }
    }
  }

  for (const name of ["index.html", ...avatars]) markup(text(name), name);
  sameFiles(pageScripts, expected.filter(f => f.startsWith("js/")), "index.html scripts");
  sameFiles(pageLinks, expected.filter(f => f.startsWith("css/") || f === "manifest.webmanifest"), "index.html links");
  for (const name of ["index.html", "css/style.css", ...avatars]) {
    const css = text(name).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, ref] of css.matchAll(/(?:\burl\s*\(\s*|@import\s+)["']?([^"'\s)]+)/gi)) check(ref, name);
  }

  const manifest = JSON.parse(text("manifest.webmanifest"));
  requireValid(manifest.start_url === "./" && manifest.scope === "./", "Invalid manifest scope");
  sameFiles(manifest.icons.map(icon => icon.src), icons, "Manifest icons");
  JSON.stringify(manifest, (key, value) => {
    if (["src", "url"].includes(key)) check(value);
    return value;
  });

  for (const name of [...scripts, "sw.js"]) {
    let js = text(name);
    new Script(js, { filename: name }); // Syntax only.
    // Resolve the existing local avatar preloader, including its dynamic names.
    if (name === "js/game.js") {
      const names = js.match(/(\[\s*"lycaon-[^\]]+\])\.forEach\(\(n\)/)?.[1];
      if (names) {
        sameFiles(JSON.parse(names).map(n => "img/" + n + ".svg"), avatars, "Avatar preloader");
        js = js.replace('im.src = "img/" + n + ".svg";', "");
      }
    }
    // Only resource-loading expressions and paths. File picker names, download
    // names and the opt-in ranking client are not static game dependencies.
    const loads = /(?:\.(?:src|href|poster)\s*=|\.setAttribute\(\s*["'](?:src|href|poster)["']\s*,|(?:\bfetch|\bimport|\bimportScripts|\bnew\s+(?:URL|Audio|Worker|SharedWorker|Request)|serviceWorker\.register)\s*\()\s*["'\x60]([^"'\x60]+)["'\x60]/g;
    for (const [, ref] of js.matchAll(loads)) check(ref);
    if (name !== "sw.js") {
      for (const [, ref] of js.matchAll(/["'\x60]((?:\.\/)?(?:img|css|js)\/[^"'\x60\s]+)["'\x60]/g)) check(ref);
    }
  }
  requireValid(/serviceWorker\.register\(["']\.\/sw\.js["']\)/.test(text("js/main.js")), "Missing sw.js registration");
}

export function stage(destination, source = root) {
  const out = resolve(destination);
  requireValid(!lstatSync(out, { throwIfNoEntry: false }), "Destination already exists");
  for (let dir = dirname(out); ; dir = dirname(dir)) {
    const info = lstatSync(dir, { throwIfNoEntry: false });
    requireValid(!info || info.isDirectory(), "Invalid or linked destination parent");
    if (dirname(dir) === dir) break;
  }

  requireValid(lstatSync(source).isDirectory(), "Invalid or linked source");
  for (const dir of directories) {
    const path = join(source, dir);
    requireValid(lstatSync(path).isDirectory(), "Invalid or linked asset directory: " + dir);
    requireValid(!readdirSync(path, { withFileTypes: true }).some(entry => entry.isSymbolicLink()),
      "Symbolic link in " + dir);
  }
  const files = new Map();
  for (const name of assets) {
    const path = join(source, name);
    const info = lstatSync(path);
    requireValid(info.isFile() && info.nlink === 1, "Not a regular unlinked file: " + name);
    const bytes = readFileSync(path);
    requireValid(name === ".nojekyll" ? bytes.length === 0 : bytes.length > 0, "Invalid size: " + name);
    files.set(name, bytes);
  }
  validate(files);
  // All checks use exactly the bytes that will ship. Never merge into old output.
  mkdirSync(dirname(out), { recursive: true });
  mkdirSync(out);
  for (const dir of directories) mkdirSync(join(out, dir));
  for (const [name, bytes] of files) writeFileSync(join(out, name), bytes, { flag: "wx" });
  return files.size;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    requireValid(process.argv.length === 3 && process.argv[2].trim(), "Usage: node tools/stage.mjs <new-directory>");
    console.log("Staged " + stage(process.argv[2]) + " files.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
