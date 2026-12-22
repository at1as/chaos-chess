const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("index.html loads the feature encoders before computer-engines", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "..", "index.html"),
    "utf8"
  );
  const encoderIndex = html.indexOf('<script src="./src/position-encoder.js"></script>');
  const moveEncoderIndex = html.indexOf('<script src="./src/move-encoder.js"></script>');
  const computerIndex = html.indexOf('<script src="./src/computer-engines.js"></script>');

  assert.notEqual(encoderIndex, -1);
  assert.notEqual(moveEncoderIndex, -1);
  assert.notEqual(computerIndex, -1);
  assert.equal(encoderIndex < computerIndex, true);
  assert.equal(moveEncoderIndex < computerIndex, true);
});

test("the public game has one canonical URL and a matching Open Graph URL", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const home = "https://www.jasonwillems.com/chaos-chess/";
  assert.deepEqual(html.match(/<link rel="canonical"[^>]*>/g), [`<link rel="canonical" href="${home}">`]);
  assert.deepEqual(html.match(/<meta property="og:url"[^>]*>/g), [`<meta property="og:url" content="${home}">`]);
  assert.ok(html.includes('<script defer src="./src/analytics.js"></script>'));
});

test("only the hosted game configures GA4, once and without moves in the URL", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src/analytics.js"), "utf8");
  const home = "https://www.jasonwillems.com/chaos-chess/";
  const id = "G-Q5N6H3PVG2";
  function load(href) {
    const scripts = [];
    const document = {
      title: "Chaos Chess",
      querySelector: () => ({ href: home }),
      getElementById: key => scripts.find(script => script.id === key),
      createElement: () => ({}),
      head: { append: script => scripts.push(script) }
    };
    const window = {};
    const context = vm.createContext({ window, document, location: { href }, URL });
    vm.runInContext(source, context);
    vm.runInContext(source, context);
    return { scripts, commands: window.dataLayer || [] };
  }

  for (const href of ["http://localhost:8000/", "https://example.org/chaos-chess/", home + "preview/"]) {
    const { scripts, commands } = load(href);
    assert.equal(scripts.length, 0);
    assert.equal(commands.length, 0);
  }
  for (const href of [home, home + "?play=1.e2e4", home + "index.html?puzzle=today#board"]) {
    const { scripts, commands } = load(href);
    assert.equal(scripts.length, 1);
    assert.equal(scripts[0].src, "https://www.googletagmanager.com/gtag/js?id=" + id);
    assert.deepEqual(Array.from(commands, args => args[0]), ["js", "config"]);
    assert.equal(commands[1][1], id);
    assert.equal(commands[1][2].page_location, home);
  }
});
