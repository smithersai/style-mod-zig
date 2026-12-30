import {bindStyleModule} from "../../browser/style.mjs"

// Count completed calls and let the negative control interrupt the same path.
const wasm = window.styleInstance.exports
window.renders = 0
export const StyleModule = bindStyleModule({exports: {
  ...wasm,
  render(...args) {
    if (window.blockRender) throw new Error("WASM render deliberately disabled")
    const result = wasm.render(...args)
    window.renders++
    return result
  }
}})
