const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join, dirname, resolve, basename } = require("node:path");
const { spawnSync } = require("node:child_process");

const repo = resolve(__dirname, "..");
const script = join(repo, "tools", "stage.mjs");
const stage = import("../tools/stage.mjs");
const expected = [
  ".nojekyll", "index.html", "manifest.webmanifest", "sw.js", "css/style.css",
  "js/audio.js", "js/editor.js", "js/game.js", "js/leaderboard.js", "js/main.js", "js/song.js", "js/training.js",
  "img/kd-192.png", "img/kd-512.png", "img/lycaon-excite.svg", "img/lycaon-happy.svg",
  "img/lycaon-idle.svg", "img/lycaon-sad.svg",
].sort();

function sandbox(t) {
  const parent = fs.realpathSync(tmpdir());
  const dir = fs.mkdtempSync(join(parent, "kd-stage-test-"));
  t.after(() => {
    assert.equal(dirname(fs.realpathSync(dir)), parent);
    assert.ok(basename(dir).startsWith("kd-stage-test-"));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

async function fixture(t, omit = "") {
  const dir = sandbox(t);
  const src = join(dir, "example");
  const dest = join(dir, "output");
  const write = (name, bytes) => {
    const target = join(src, name);
    fs.mkdirSync(dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
  };
  for (const name of expected) {
    if (!omit || !name.startsWith(omit)) write(name, fs.readFileSync(join(repo, name)));
  }
  const pack = (await stage).stage;
  return { dir, src, dest, write, run: () => pack(dest, src) };
}

function verify(dest, source) {
  const paths = fs.readdirSync(dest, { recursive: true }).map(f => f.replaceAll("\\", "/")).sort();
  assert.deepEqual(paths, [...expected, "img", "css", "js"].sort());
  for (const file of expected) {
    const output = join(dest, file);
    assert.ok(fs.lstatSync(output).isFile());
    assert.deepEqual(fs.readFileSync(output), fs.readFileSync(join(source, file)));
  }
}

test("the Pages command also runs from another directory and never merges old output", t => {
  const dir = sandbox(t);
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: "utf8" });
  const result = run("public");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /18 files/);
  verify(join(dir, "public"), repo);
  assert.notEqual(run().status, 0);
  assert.notEqual(run("public").status, 0);
  verify(join(dir, "public"), repo);
  const workflow = fs.readFileSync(join(repo, ".github/workflows/static.yml"), "utf8");
  assert.match(workflow, /run:\s*node tools\/stage\.mjs public\s/);
  assert.doesNotMatch(workflow, /\bcp\s+-r/);
});

test("saved games, ranking history, media, logs and unrelated assets never ship", async t => {
  const { src, dest, write, run } = await fixture(t);
  for (const extra of [
    "cundang/kuaidong-save.json", "server/data/history.json", "img/private.wav",
    "img/cache/upload.mp3", "js/ranking-history.json", "css/session.log", "js/editor.js.map",
    "manifest.json", "icons/other.png", "css/extra.css", ".env", "README.md",
  ]) write(extra, "test-only");
  assert.equal(run(), 18);
  verify(dest, src);
});

test("missing resources and a nonempty .nojekyll stop before output creation", async t => {
  const h = await fixture(t, "js/editor.js");
  assert.throws(h.run, /editor\.js/);
  assert.ok(!fs.existsSync(h.dest));
  h.write("js/editor.js", fs.readFileSync(join(repo, "js/editor.js")));
  h.write(".nojekyll", "unexpected bytes");
  assert.throws(h.run, /nojekyll/);
  assert.ok(!fs.existsSync(h.dest));
});

test("linked asset directories, unlisted links and linked output parents are refused", async t => {
  const h = await fixture(t, "img/");
  const other = join(h.dir, "other");
  fs.mkdirSync(other);
  const link = (src, dest) => fs.symlinkSync(src, dest, process.platform === "win32" ? "junction" : "dir");
  try { link(other, join(h.src, "img")); }
  catch (error) {
    if (process.platform !== "win32" || error.code !== "EPERM") throw error;
    return t.skip("Windows sandbox prohibits creating directory links");
  }
  assert.throws(h.run, /linked asset directory/);
  assert.ok(!fs.existsSync(h.dest));
  const nested = await fixture(t);
  link(other, join(nested.src, "js", "extra"));
  assert.throws(nested.run, /Symbolic link/);
  const alias = join(h.dir, "alias");
  link(other, alias);
  const { stage: pack } = await stage;
  assert.throws(() => pack(join(alias, "test")), /linked destination/);
  assert.deepEqual(fs.readdirSync(other), []);
});

test("an allowed filename must not share a file with unrelated data", async t => {
  const h = await fixture(t, "img/kd-512.png");
  h.write("demo.bin", "example");
  try { fs.linkSync(join(h.src, "demo.bin"), join(h.src, "img/kd-512.png")); }
  catch (error) {
    if (process.platform !== "win32" || error.code !== "EPERM") throw error;
    return t.skip("Windows sandbox prohibits creating hard links");
  }
  assert.throws(h.run, /unlinked file/);
  assert.ok(!fs.existsSync(h.dest));
});

async function checkMutations(t, mutations, expectedError = /Unlisted|cache|release list|manifest|preloader|registration/i) {
  const { run, write, dest } = await fixture(t);
  for (const [name, change] of mutations) {
    const original = fs.readFileSync(join(repo, name), "utf8");
    const edited = change(original);
    assert.notEqual(edited, original, "fixture did not change: " + name);
    write(name, edited);
    assert.throws(run, expectedError, name);
    assert.ok(!fs.existsSync(dest));
    write(name, original);
  }
  assert.equal(run(), 18);
}

test("index, cache name, precache paths and app versions must agree", async t => {
  await checkMutations(t, [
    ["index.html", s => s.replace(/style\.css\?v=\d+/, "style.css?v=999999")],
    ["index.html", s => s.replace(/game\.js\?v=\d+/, "game.js?v=999999")],
    ["index.html", s => s.replace(/<script src="js\/training\.js[^>]*><\/script>/, "")],
    ["index.html", s => s.replace('<script src="js/training.js', '<link href="js/training.js')],
    ["sw.js", s => s.replace(/cacheName = prefix \+ "\d+"/, 'cacheName = prefix + "999999"')],
    ["sw.js", s => s.replace(/style\.css\?v=\d+/, "style.css?v=999999")],
    ["sw.js", s => s.replace(/\.js\?v=\d+/, ".js?v=999999")],
    ["sw.js", s => s.replace('"audio",', '"extra", "audio",')],
    ["sw.js", s => s.replace('"img/kd-192.png"', '"cundang/demo.json"')],
  ]);
});

test("reject embedded local records and credentials without exposing their values", async t => {
  await checkMutations(t, [
    ["js/main.js", s => s + '\nwindow.record = { playerId: "fake-label", score: 10 };'],
    ["index.html", s => s + '\n<!-- {"adminKey":"fake"} -->'],
    ["js/song.js", s => s + '\nwindow.test = "data:audio/wav;base64,AA";'],
    ["js/main.js", s => s + '\n// C:\\Users\\fixture\\file.json'],
  ], /Possible private data/);
});

test("a synchronized version bump and inline SVG gradients require no list changes", async t => {
  const { src, dest, run, write } = await fixture(t);
  const read = file => fs.readFileSync(join(repo, file), "utf8");
  const version = Number(read("sw.js").match(/cacheName = prefix \+ "(\d+)"/)[1]) + 1;
  for (const name of ["index.html", "sw.js"]) {
    write(name, read(name).replace(/\?v=\d+/g, "?v=" + version)
      .replace(/cacheName = prefix \+ "\d+"/, 'cacheName = prefix + "' + version + '"'));
  }
  write("js/main.js", read("js/main.js") + '\nconst demo = \'<svg><rect fill="url(#cover)"/></svg>\';');
  assert.equal(run(), 18);
  verify(dest, src);
});

test("reject static references outside the shell in markup, CSS, JS, SVG and manifest", async t => {
  await checkMutations(t, [
    ["index.html", s => s + '<script src="js/test.js"></script>'],
    ["index.html", s => s + "<audio src=img/track.mp3>"],
    ["index.html", s => s + '<img srcset="img/kd-192.png 1x, img/extra.png 2x">'],
    ["index.html", s => s + '<img src="https://example.invalid/other.png">'],
    ["css/style.css", s => s + '\n@import "debug.css";'],
    ["css/style.css", s => s + '\na { background: url("../img/private.png"); }'],
    ["js/game.js", s => s.replace('"lycaon-idle",', '"lycaon-extra",')],
    ["js/main.js", s => s + '\nfetch("server/data/history.json")'],
    ["js/main.js", s => s.replace('"./sw.js"', '"./other.js"')],
    ["js/main.js", s => s + '\nnew Audio("clip.wav")'],
    ["js/main.js", s => s + '\nnode.setAttribute("src", "temporary.dat")'],
    ["js/main.js", s => s + '\nnew URL("archive.json", location.href)'],
    ["img/lycaon-sad.svg", s => s.replace("</svg>", '<image href="extra.png"/></svg>')],
    ["manifest.webmanifest", s => s.replace("img/kd-192.png", "img/temporary.png")],
  ]);
});
