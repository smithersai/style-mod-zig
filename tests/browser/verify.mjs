import {checkReorder} from "./reorder.mjs"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {createRequire} from "node:module"
import {join, resolve, sep} from "node:path"

const src = import.meta.dirname
const wasm = readFileSync(resolve(src, "../../zig-out/bin/style.wasm"))
const editor = readFileSync(join(src, "editor.js"), "utf8")
const linked = join(src, "linked.mjs")
const adapter = resolve(src, "../../browser/style.mjs")

async function bundle(root, esbuild, zig) {
  const dir = name => join(root, "node_modules", name) + sep
  const replacement = {
    name: "zig-style",
    setup(build) {
      build.onResolve({filter: /^style-mod$/}, args => {
        assert.ok(args.importer.startsWith(dir("@codemirror/view")), args.importer)
        return {path: linked}
      })
    }
  }
  const result = await esbuild.build({
    absWorkingDir: root, stdin: {contents: editor, sourcefile: "editor.js", resolveDir: root},
    platform: "browser", format: "iife", bundle: true, write: false, metafile: true,
    plugins: zig ? [replacement] : []
  })
  const inputs = Object.keys(result.metafile.inputs).map(file => resolve(root, file))
  for (const name of ["@codemirror/view", "@codemirror/state", "style-mod"]) {
    const used = inputs.filter(file => file.includes("/node_modules/" + name + "/"))
    assert.equal(used.length > 0, name !== "style-mod" || !zig, name)
    assert.ok(used.every(file => file.startsWith(dir(name))), "unexpected dependency " + used)
  }
  for (const file of [linked, adapter]) assert.equal(inputs.includes(file), zig, file)
  return result.outputFiles[0].text
}

const light = {
  visible: true, text: "Theme test", background: "rgb(248, 245, 238)",
  caret: "rgb(160, 64, 32)", padding: "11px", spacing: ["1px", "1px"]
}
const dark = {
  visible: true, text: "Theme test", background: "rgb(32, 48, 64)",
  caret: "rgb(255, 204, 128)", padding: "17px", spacing: ["2px", "2px"]
}

function checkMounts(result, shadow) {
  const {initial, repeated, switched, restored} = result
  for (const state of [initial, repeated, switched, restored]) {
    assert.deepEqual(state.editor, state === switched ? dark : light)
    assert.deepEqual(state.neighbor, state === initial ? null : light)
    assert.equal(state.tags, shadow ? 0 : 1)
    assert.equal(state.adopted, shadow ? 1 : 0)
  }
  assert.equal(initial.nonce, shadow ? null : "first")
  assert.equal(repeated.nonce, shadow ? null : "second")
  assert.equal(result.shared, shadow)
  assert.ok(initial.rules > 0)
  assert.equal(repeated.rules, initial.rules)
  assert.ok(switched.rules > repeated.rules)
  assert.equal(restored.rules, switched.rules)
}

async function exercise(browser, source, zig) {
  const page = await browser.newPage({offline: true})
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()) })
  try {
    await page.setContent("<!doctype html><html><body></body></html>")
    if (zig) await page.evaluate(async bytes => {
      window.styleInstance = (await WebAssembly.instantiate(new Uint8Array(bytes))).instance
    }, [...wasm])
    await page.addScriptTag({content: source})
    assert.deepEqual(errors, [])
    const {calls, ...records} = await page.evaluate(() => window.runThemes())
    checkMounts(records.document, false)
    checkMounts(records.shadow, true)
    if (zig) {
      assert.ok(calls[0] > 0 && calls[1] > 0, "each EditorView.theme must call WASM render")
      await assert.rejects(page.evaluate(() => window.tryBlockedTheme()), /WASM render deliberately disabled/)
    } else {
      assert.equal(calls, null)
    }
    assert.deepEqual(errors, [])
    return {records, calls}
  } finally {
    await page.close()
  }
}

const roots = process.argv.slice(2)
assert.equal(roots.length, 4)
for (const root of roots) {
  const require = createRequire(join(root, "package.json"))
  const deps = require("./package.json").dependencies
  for (const [name, version] of Object.entries(deps)) {
    const installed = require("./node_modules/" + name + "/package.json")
    assert.equal(installed.name, name)
    assert.equal(installed.version, version, name)
  }
  console.log("Verifying", deps)
  const esbuild = require("esbuild")
  const reference = await bundle(root, esbuild, false)
  const candidate = await bundle(root, esbuild, true)
  const browser = await require("playwright-core").chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH
  })
  try {
    if (root === roots[0]) await checkReorder(browser, adapter, wasm)
    const npm = await exercise(browser, reference, false)
    const zig = await exercise(browser, candidate, true)
    assert.deepEqual(zig.records, npm.records)
    console.log("PASS", deps["@codemirror/view"], "Chromium", browser.version(),
      "document and shadow themes, WASM renders per theme", zig.calls, "no fallback")
  } finally {
    await browser.close()
  }
}
