// The browser owns property enumeration, callbacks and the DOM. WebAssembly
// owns selector expansion, declarations, class names and precedence.
const encoder = new TextEncoder()
const decoder = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true})
const counter = Symbol.for("\u037c")

// Use a private packet until every getter has run. A getter or finish
// callback may synchronously create another StyleModule on the same instance.
function encode(spec, limit) {
  let bytes = new Uint8Array(Math.min(limit, 512))
  let view = new DataView(bytes.buffer)
  let pos = 0
  const tooLarge = () => { throw new RangeError("Style input exceeds packet capacity") }
  function reserve(size) {
    if (size > limit) tooLarge()
    if (size <= bytes.length) return
    const grown = new Uint8Array(Math.min(limit, Math.max(size, bytes.length * 2)))
    grown.set(bytes)
    bytes = grown
    view = new DataView(bytes.buffer)
  }
  function word(value) {
    reserve(pos + 4)
    view.setUint32(pos, value, true)
    pos += 4
  }
  function text(value) {
    if (!value.isWellFormed()) throw new TypeError("Expected well-formed Unicode CSS")
    const offset = pos
    word(0)
    // Reserve the maximum UTF-8 size for this many UTF-16 units,
    // then check the actual encoded size near the packet boundary.
    reserve(Math.min(limit, pos + value.length * 3))
    const {read, written} = encoder.encodeInto(value, bytes.subarray(pos))
    if (read !== value.length) tooLarge()
    view.setUint32(offset, written, true)
    pos += written
  }
  function block(obj, depth) {
    if (depth > 32) throw new RangeError("Style nesting exceeds 32 levels")
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new TypeError("Expected a style object")
    const offset = pos
    word(0)
    let count = 0
    for (const key in obj) {
      count++
      text(key)
      const value = obj[key]
      if (value == null) word(0xffffffff)
      else if (typeof value === "object") block(value, depth + 1)
      else if (typeof value === "string" || typeof value === "number") text(String(value))
      else throw new TypeError("Expected a string, number, object or null for " + key)
    }
    view.setUint32(offset, count | (depth ? 0x80000000 : 0), true)
  }
  block(spec, 0)
  return bytes.subarray(0, pos)
}

function rules(api, spec, finish) {
  const packet = encode(spec, api.capacity())
  new Uint8Array(api.memory.buffer, api.buffer(), packet.length).set(packet)
  const code = api.render(packet.length)
  if (code) throw new RangeError([
    "", "Malformed style packet", "Expected a primitive property or an & selector",
    "Expected a selector block", "Style expansion exceeded its limit"
  ][code] ?? "Style compilation failed")

  const memory = api.memory.buffer
  const fields = new Uint32Array(memory, api.result(), api.length() * 3)
  const parts = []
  for (let i = 0; i < fields.length; i += 3) {
    const str = decoder.decode(new Uint8Array(memory, fields[i + 1], fields[i + 2]))
    parts.push([fields[i], str])
  }
  const output = []
  let css = ""
  for (const [kind, text] of parts) {
    if (kind === 2) {
      output.push(css)
      css = ""
    } else {
      css += kind === 1 && finish ? finish(text) : text
    }
  }
  return output
}

// Assign temporary integer IDs by reference. No permanent module registry
// is needed. A removed document and its sheets can be garbage collected.
function arrange(api, previous, next) {
  if (previous.length > 4096 || next.length > 4096) throw new RangeError("Too many modules")
  const all = previous.concat(next)
  const ids = new Map()
  const encoded = all.map((mod, index) => {
    if (!ids.has(mod)) ids.set(mod, index)
    return ids.get(mod)
  })
  new Uint32Array(api.memory.buffer, api.buffer(), all.length).set(encoded)
  if (api.order(previous.length, next.length)) throw new RangeError("Style ordering failed")
  if (api.length() > 4096) throw new RangeError("Too many mounted modules")
  const order = new Uint32Array(api.memory.buffer, api.result(), api.length())
  return Array.from(order, id => all[id])
}

export function bindStyleModule(instance) {
  const api = instance?.exports
  if (!api?.memory || ["buffer", "capacity", "result", "length", "className", "render", "order"]
      .some(key => typeof api[key] !== "function")) throw new TypeError("Expected a style.wasm instance")
  const mounted = new WeakMap()
  const adopted = new WeakMap()

  return class StyleModule {
    constructor(spec, options) {
      this.rules = rules(api, spec, options?.finish)
    }
    getRules() {
      return this.rules.join("\n")
    }
    static newName() {
      const id = globalThis[counter] || 1
      if (!Number.isSafeInteger(id) || id < 1) throw new RangeError("Invalid style counter")
      globalThis[counter] = id + 1
      api.className(BigInt(id))
      return decoder.decode(new Uint8Array(api.memory.buffer, api.result(), api.length()))
    }
    static mount(root, modules, options) {
      const doc = root.ownerDocument || root
      const sheetType = doc.defaultView?.CSSStyleSheet
      const construct = !root.head && root.adoptedStyleSheets && sheetType?.prototype.replaceSync
      let state = mounted.get(root)
      if (!state) {
        if (construct) {
          state = adopted.get(doc)
          if (!state) {
            state = {sheet: new sheetType(), modules: []}
            adopted.set(doc, state)
          }
        } else {
          state = {tag: doc.createElement("style"), modules: []}
        }
        mounted.set(root, state)
      }
      const next = arrange(api, state.modules, Array.isArray(modules) ? modules : [modules])
      if (state.sheet) {
        const changed = next.length !== state.modules.length || next.some((m, i) => m !== state.modules[i])
        // Replace the contents of the shared sheet on reordering. Inserting
        // moved rules again leaves stale declarations with higher precedence.
        if (changed) state.sheet.replaceSync(next.map(m => m.getRules()).join("\n"))
        if (!root.adoptedStyleSheets.includes(state.sheet))
          root.adoptedStyleSheets = [state.sheet, ...root.adoptedStyleSheets]
      } else {
        const {tag} = state
        if (options?.nonce && tag.nonce !== options.nonce) tag.setAttribute("nonce", options.nonce)
        tag.textContent = next.map(m => m.getRules() + "\n").join("")
        const parent = root.head || root
        if (tag.parentNode !== parent) parent.insertBefore(tag, parent.firstChild)
      }
      state.modules = next
    }
  }
}
