# Editor themes in Zig

Render ordered CSS rules and choose which style module wins when an
editor changes themes. Native builds have no dependencies. The browser
adapter calls the same Zig code through WebAssembly and lets the browser
manage DOM elements and constructed stylesheets.

This library targets [style-mod 4.1.3](https://www.npmjs.com/package/style-mod/v/4.1.3).
The [compatibility notes](#compatibility-and-limits) describe an intentional
fix to rule ordering in shadow roots.

## Try a theme

Use Zig 0.17.1, Bash and Git on Linux x86-64.

```sh
git clone https://github.com/smithersai/style-mod-zig.git
cd style-mod-zig
zig build run
```

The [example](examples/theme.zig) renders the nested rule first.

```css
.editor:focus {color: navy;}
.editor {font-size: 14px;}
```

In a disposable copy, change `14px` to `18px` and run again. Only the
second line changes. Remove the `&` from `&:focus` and expect
`InvalidBlock`. A nested block under a regular selector needs an ampersand
to indicate its parent. Restore both edits and rerun.

## Use it from Zig

From a project directory, run
`zig fetch --save=style_mod /absolute/path/to/style-mod-zig`.
Keep this checkout available. Use a pinned commit archive and the
generated hash when sharing the project. Add the import after creating
your executable in `build.zig`.

```zig
const dep = b.dependency("style_mod", .{ .target = target, .optimize = optimize });
exe.root_module.addImport("style_mod", dep.module("style_mod"));
```

```zig
const style = @import("style_mod");
const E = style.Entry;
const css = try style.render(allocator, &.{
    E.block(".line, .gutter", &.{
        E.property("lineHeight", "1.5"),
        E.block("&:hover", &.{E.property("color", "navy")}),
    }),
});
defer allocator.free(css);
```

Use ordered entries, including repeated properties, and supply numeric
values as text. The [native API](src/root.zig) includes four operations.

| Operation | Result and ownership |
| --- | --- |
| `render` | One owned stylesheet with newlines between rules. |
| `parts` | Literal text, selectors for a host callback and top-level rule boundaries. Keep the input and scratch arena alive until all parts are consumed. |
| `order` | Owned module IDs in cascade order. Pass unique prior IDs and reuse the same ID for each module. |
| `className` | A name borrowed from your 15-byte buffer. Supply a unique positive counter per realm. |

## Try the WebAssembly adapter

Build the adapter and run the smoke test with Node 24.22.2 or 26.15.1.

```sh
zig build
node --input-type=module <<'JS'
import {readFileSync} from "node:fs"
import {bindStyleModule} from "./browser/style.mjs"
const {instance} = await WebAssembly.instantiate(readFileSync("zig-out/bin/style.wasm"))
const StyleModule = bindStyleModule(instance)
const theme = new StyleModule({"&": {fontSize: "14px"}}, {
  finish: selector => selector.replace("&", ".editor")
})
console.log(theme.getRules())
JS
```

Expect `.editor {font-size: 14px;}`. To use the adapter on a page,
copy `browser/style.mjs` and `zig-out/bin/style.wasm` into the same
directory as the page. Serve the Wasm file as `application/wasm`.
Keep the existing theme active while the files load. The following
module assumes the page includes an element with class `editor`.

```js
try {
  const {bindStyleModule} = await import("./style.mjs")
  const {instance} = await WebAssembly.instantiateStreaming(fetch("./style.wasm"))
  const StyleModule = bindStyleModule(instance)
  const theme = new StyleModule({".editor": {color: "navy"}})
  StyleModule.mount(document, theme)
} catch (error) {
  console.warn("Keeping the original theme", error)
}
```

Create a single binding and reuse each module. Mount an array in order
of increasing priority. For a shadow root, pass the root in place of
`document`. Where a policy requires a nonce on a style tag, supply
the page's nonce in the third argument as `{nonce}`.

See the [TypeScript declarations](browser/style.d.mts) and the
[browser comparison](tests/browser/verify.mjs) for editor bundling.
CodeMirror creates themes as its modules load. To try the adapter in an
ES module build that supports top-level await, alias the bare import
`style-mod` to a file called `editor-styles.mjs` containing the code
below. Place `style.mjs` and `style.wasm` beside the emitted module.
Check how your bundler resolves the asset URL.

```js
import {bindStyleModule} from "./style.mjs"
const url = new URL("./style.wasm", import.meta.url)
const {instance} = await WebAssembly.instantiateStreaming(fetch(url))
export const StyleModule = bindStyleModule(instance)
```

With this alias in place, CodeMirror waits for the binding before
creating its first theme. Keep the original editor available if the
module fails to load. For synchronous bundles, follow the test's
[entry point](tests/browser/linked.mjs) and supply an instantiated
module before evaluating the editor bundle.

## Compatibility and limits

- Use trusted, well-formed Unicode CSS. The renderer does no CSS
  sanitization. It expects ordinary data objects with string or numeric
  values, nested style objects and nulls. Arrays and cycles are unsupported.
- The 4.1.3 rules split selectors at commas, substitute the first `&` in
  each child selector and turn capital letters into dashed lowercase
  properties. An underscore starts a fallback suffix. The same conversion
  applies to custom properties. Versions with different comma or custom
  property handling require separate checks. Parent names are inserted
  literally, including any dollar signs.
- A pure `finish(selector)` can rewrite regular selectors after expansion.
  At-rules and keyframe steps do not receive a callback. Use plain selector
  strings without embedded line breaks. No general CSS parsing is provided.
- A document uses one style tag. Supporting shadow roots in that document
  share a constructed sheet. Reordering uses `replaceSync` so stale
  declarations cannot override the restored theme. In 4.1.3 a reversal
  can leave extra rules behind. Other adopted sheets keep their order.
  Constructed sheets do not support `@import`. Supply valid rules.
- Mounted modules remain until their root is discarded. Reuse module
  objects when switching themes. Shadow roots sharing a sheet also share
  its rules. Scope selectors accordingly.
- Native rendering allows 32 levels and 4,096 selectors per expansion.
  The adapter uses a 128 KiB input packet and a 2 MiB scratch area.
  It accepts at most 4,096 mounted IDs and 4,096 requested IDs per mount.
  It throws a range error on overflow. It requires modern WebAssembly,
  BigInt, text codecs and `String.prototype.isWellFormed`.

## Verify the port

```sh
zig fmt --check build.zig build.zig.zon src examples tests
zig build test
zig build test -Doptimize=ReleaseSafe
zig build
bash tests/compare.sh
```

The last step uses npm and network access. Expect 9,232 style comparisons
and 1,400 shared class names, followed by 1,024 order comparisons.
The browser checks use Node 26.15.1, npm and
Chrome or Chromium. Set the executable path directly if needed.

```sh
export CHROMIUM_EXECUTABLE_PATH="${CHROMIUM_EXECUTABLE_PATH:-$(command -v google-chrome || command -v chromium)}"
bash tests/browser/verify.sh
```

Expect five lines starting with `PASS`. The first checks document and shadow
theme reordering. The others start with `PASS 6.43.1`, `PASS 6.43.7`,
`PASS 6.43.11` and `PASS 6.44.3`. The numbers refer to CodeMirror View.
Each editor test
checks the rendered colors, caret, spacing and CSS rules during a theme
switch and restoration. A deliberate interruption of WebAssembly must
prevent compilation. The comparison installs temporary reference packages
with install scripts disabled.

See [changes](CHANGELOG.md) and the [MIT license](LICENSE).
