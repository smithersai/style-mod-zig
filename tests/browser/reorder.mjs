import assert from "node:assert/strict"
import {readFileSync} from "node:fs"

export async function checkReorder(browser, adapter, wasm) {
  const url = "data:text/javascript;base64," + readFileSync(adapter).toString("base64")
  const colors = ["rgb(200, 0, 0)", "rgb(0, 0, 200)", "rgb(0, 120, 0)"]
  const externalColor = "rgb(80, 90, 100)"
  for (const shadow of [false, true]) for (const count of [2, 3]) {
    // The constructed sheet is cached per document. Start each sequence clean.
    const page = await browser.newPage({offline: true})
    try {
      const forward = colors.slice(0, count)
      const reverse = [...forward].reverse()
      const orders = [forward, forward, reverse, reverse, forward, reverse, forward]
      const records = await page.evaluate(async ({url, bytes, shadow, orders, externalColor}) => {
        const {bindStyleModule} = await import(url)
        const {instance} = await WebAssembly.instantiate(new Uint8Array(bytes))
        const StyleModule = bindStyleModule(instance)
        const themes = new Map(orders[0].map(color => [color, new StyleModule({".editor": {color}})]))
        const root = shadow ? document.body.attachShadow({mode: "open"}) : document
        const target = document.createElement("span")
        target.className = "editor"
        const pinned = target.cloneNode()
        pinned.classList.add("pinned")
        const parent = root.body || root
        parent.append(target, pinned)

        // Equal specificity makes the external sheet's position observable.
        const external = new CSSStyleSheet()
        external.replaceSync(`.pinned {color: ${externalColor}}`)
        root.adoptedStyleSheets = [external]
        return orders.map(order => {
          StyleModule.mount(root, order.map(color => themes.get(color)))
          const sheets = [...root.styleSheets, ...root.adoptedStyleSheets]
          return {
            rules: Array.from(sheets[0].cssRules, rule => rule.style.color),
            winner: getComputedStyle(target).color,
            pinned: getComputedStyle(pinned).color,
            externalLast: sheets.length === 2 && sheets[1] === external,
            adopted: root.adoptedStyleSheets.length,
            documentSheets: document.styleSheets.length + document.adoptedStyleSheets.length
          }
        })
      }, {url, bytes: [...wasm], shadow, orders, externalColor})
      orders.forEach((order, index) => {
        assert.deepEqual(records[index], {
          rules: order, winner: order.at(-1), pinned: externalColor,
          externalLast: true, adopted: shadow ? 2 : 1, documentSheets: shadow ? 0 : 2
        }, `${shadow ? "shadow" : "document"} with ${count} themes, mount ${index + 1}`)
      })
    } finally {
      await page.close()
    }
  }
  console.log("PASS document and shadow theme reordering, rule counts and external sheet precedence")
}
