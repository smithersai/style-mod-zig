import {bindStyleModule, type StyleModule} from "../browser/style.mjs"

declare const instance: WebAssembly.Instance
declare const root: ShadowRoot
const Styles = bindStyleModule(instance)
const theme: StyleModule = new Styles({
  ".editor": {fontSize: "14px", zIndex: 1, "&:hover": {color: "navy"}}
}, {finish: selector => ".light " + selector})
const text: string = theme.getRules()
const name: string = Styles.newName()
Styles.mount(document, [theme] as const, {nonce: "sample"})
Styles.mount(root, theme)
// @ts-expect-error a declaration is neither a boolean nor a callback
new Styles({".editor": {color: true}})
// @ts-expect-error styles must be mounted on a document or shadow root
Styles.mount(document.body, theme)
