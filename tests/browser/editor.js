import {Compartment} from "@codemirror/state"
import {EditorView} from "@codemirror/view"

const palette = new Compartment()
const base = EditorView.baseTheme({
  "&light .cm-content": {caretColor: "#a04020"},
  "&dark .cm-content": {caretColor: "#ffcc80"}
})

function theme(backgroundColor, paddingLeft, dark) {
  return EditorView.theme({
    "&": {backgroundColor, "& .cm-line": {paddingLeft}},
    ".cm-content, .cm-line": {letterSpacing: dark ? "2px" : "1px"}
  }, {dark})
}

function read(view) {
  const line = view.contentDOM.querySelector(".cm-line")
  const contentStyle = getComputedStyle(view.contentDOM)
  const lineStyle = getComputedStyle(line)
  return {
    visible: line.getBoundingClientRect().height > 0,
    text: line.textContent,
    background: getComputedStyle(view.dom).backgroundColor,
    caret: contentStyle.caretColor,
    padding: lineStyle.paddingLeft,
    spacing: [contentStyle.letterSpacing, lineStyle.letterSpacing]
  }
}

function shadowRoot() {
  const host = document.body.appendChild(document.createElement("div"))
  return host.attachShadow({mode: "open"})
}

function exercise(root, neighborRoot, light, dark) {
  function mount(target, nonce) {
    return new EditorView({
      root: target, parent: target === document ? document.body : target,
      doc: "Theme test",
      extensions: [EditorView.cspNonce.of(nonce), base, palette.of(light)]
    })
  }

  const view = mount(root, "first")
  let neighbor
  function snapshot() {
    const tags = root.querySelectorAll("style")
    const adopted = root.adoptedStyleSheets
    const sheet = adopted[0] ?? tags[0].sheet
    return {
      editor: read(view), neighbor: neighbor ? read(neighbor) : null,
      nonce: tags[0]?.nonce ?? null, tags: tags.length, adopted: adopted.length,
      rules: sheet.cssRules.length
    }
  }

  const initial = snapshot()
  neighbor = mount(neighborRoot, "second")
  const repeated = snapshot()
  view.dispatch({effects: palette.reconfigure(dark)})
  const switched = snapshot()
  view.dispatch({effects: palette.reconfigure(light)})
  const restored = snapshot()

  // Two shadow roots belonging to one document share a constructed sheet.
  const sheet = root.adoptedStyleSheets[0] ?? root.querySelector("style").sheet
  const shared = neighborRoot.adoptedStyleSheets[0] === sheet
  const css = Array.from(sheet.cssRules, rule => rule.cssText)
  view.destroy()
  neighbor.destroy()
  return {initial, repeated, switched, restored, shared, css}
}

window.runThemes = () => {
  const start = window.renders
  const light = theme("#f8f5ee", "11px", false)
  const middle = window.renders
  const dark = theme("#203040", "17px", true)
  const calls = start == null ? null : [middle - start, window.renders - middle]
  return {
    calls,
    document: exercise(document, document, light, dark),
    shadow: exercise(shadowRoot(), shadowRoot(), light, dark)
  }
}

window.tryBlockedTheme = () => {
  window.blockRender = true
  theme("#123456", "8px", false)
}
