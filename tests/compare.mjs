import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {createRequire} from "node:module"
import {join} from "node:path"
import {bindStyleModule} from "../browser/style.mjs"

const require = createRequire(join(process.argv[2], "package.json"))
const {StyleModule: Reference} = require("style-mod")
assert.equal(require("./node_modules/style-mod/package.json").version, "4.1.3")
const {instance, module} = await WebAssembly.instantiate(readFileSync("zig-out/bin/style.wasm"))
assert.deepEqual(WebAssembly.Module.imports(module), [])
const Candidate = bindStyleModule(instance)
const api = instance.exports
assert.throws(() => bindStyleModule({}), TypeError)

// Both implementations must draw from the same counter in a realm.
for (let i = 1; i <= 1400; i++) {
  const source = i % 2 ? Candidate : Reference
  assert.equal(source.newName(), "\u037c" + i.toString(36))
}

let checks = 0
function result(Type, spec, scope) {
  const calls = []
  const options = scope ? {finish(selector) {
    calls.push(selector)
    return ".editor " + selector
  }} : undefined
  const style = new Type(spec, options)
  return {rules: style.getRules(), calls}
}
function compare(spec) {
  for (const scope of [false, true]) {
    const expected = result(Reference, spec, scope)
    const actual = result(Candidate, spec, scope)
    assert.deepEqual(actual, expected, JSON.stringify(spec))
    checks++
  }
}

const selectors = [".cm-line", ".a, .b", "div,\tspan", "a,b,c", ".ø,\u00a0.λ", ".🚲", "a:is(b,c)", "a + b"]
const children = ["&:hover", "& > .cm-line", "&,&:before", ".light &, .dark &", "& + &", "&:focus,span"]
const properties = ["marginLeft", "opacity", "WebkitTransform", "--cssVar", "display_webkit", "color"]
const values = ["", "var(--ink)", 0, -1, 1.25, "é 🚲", "a;b", null]
for (const selector of selectors) for (const child of children) {
  for (const property of properties) for (const value of values) {
    const declarations = {[property]: value, lineHeight: 1.2}
    const nested = {[selector]: {[child]: declarations, color: "red"}}
    compare(nested)
    compare({"@media (color), print": nested})
  }
}
for (const spec of [
  {}, {"@import url(theme.css)": null}, {"@keyframes ping": {}},
  {"@font-face": {fontFamily: "Demo", src: 'url("demo.woff")'}},
  {"@supports (color: red)": {"@media print": {"div, a": {color: "red"}}}},
  {"@keyframes wave": {"0%, 25%": {opacity: 0}, to: {opacity: 1}}},
  {p: {display: "-webkit-flex", display_fallback: "flex", "&:hover": {"& a": {color: "blue"}}}},
  {".a": {color: null}, ".b": {}, ".c": {color: 0}}
]) compare(spec)
assert.equal(checks, 9232)

// Getters and finish functions may construct styles before compilation ends.
const scoped = new Candidate({
  ".outer, .peer": {get color() {
    assert.equal(new Candidate({a: {color: "red"}}).getRules(), "a {color: red;}")
    return "blue"
  }}
}, {finish(sel) {
  assert.equal(new Candidate({b: {zIndex: 2}}).getRules(), "b {z-index: 2;}")
  return ".scope " + sel
}})
assert.equal(scoped.getRules(), ".scope .outer, .scope .peer {color: blue;}")
for (const Type of [Candidate, Reference]) {
  assert.throws(() => new Type({a: {div: {color: "red"}}}), RangeError)
}
assert.throws(() => new Candidate({"a": {text: "\ud800"}}), TypeError)
assert.throws(() => new Candidate({"a": {text: "x".repeat(api.capacity())}}), RangeError)
assert.throws(() => new Candidate({"a": {text: false}}), TypeError)
assert.throws(() => new Candidate([]), TypeError)
assert.throws(() => new Candidate({["a,".repeat(4097)]: {color: "red"}}), RangeError)
const cycle = {}
cycle["&"] = cycle
assert.throws(() => new Candidate({a: cycle}), RangeError)
for (const size of [0, 3, api.capacity() + 1, 0xffffffff]) {
  assert.equal(api.render(size), 1)
  assert.equal(api.length(), 0)
}
assert.equal(api.order(4097, 0), 1)
assert.equal(api.order(0, 0), 0)
assert.equal(api.length(), 0)
assert.equal(api.result(), 0)
assert.equal(new Candidate({}).getRules(), "")
assert.equal(new Candidate({"": {color: "blue"}}).getRules(), " {color: blue;}")
assert.equal(new Candidate({a: {opacity: 1}}).getRules(), "a {opacity: 1;}")
console.log("Matched", checks, "styles and 1400 shared names on", process.version)

// Use a small style-tag host to compare deterministic mount histories. The
// separate browser test covers actual sheets, nonce policy and computed CSS.
function history(Type) {
  let tag
  const doc = {
    head: {insertBefore(node) { tag = node; node.parentNode = this }},
    createElement(name) {
      assert.equal(name, "style")
      return {setAttribute(key, value) { this[key] = value }, getAttribute(key) { return this[key] }}
    }
  }
  const themes = Array.from({length: 8}, (_, id) => new Type({".line": {order: id}}))
  const states = []
  let seed = 17
  const draw = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16
  for (let step = 0; step < 1024; step++) {
    const subset = Array.from({length: draw() % 10}, () => themes[draw() % themes.length])
    Type.mount(doc, subset.length === 1 ? subset[0] : subset, {nonce: "page" + (step % 5)})
    assert.equal(tag.parentNode, doc.head)
    states.push([tag.textContent, tag.nonce])
    if (step % 17 === 0) tag.parentNode = null
  }
  return states
}
assert.deepEqual(history(Candidate), history(Reference))
const host = {head: {insertBefore() {}}, createElement() { return {} }}
const many = Array.from({length: 4096}, () => new Candidate({}))
Candidate.mount(host, many)
assert.throws(() => Candidate.mount(host, new Candidate({})), /Too many mounted modules/)
Candidate.mount(host, many[0])
console.log("Matched 1024 module orders and recovered after the mount limit")
