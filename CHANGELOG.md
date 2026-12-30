# Changes

## 0.1.0

Initial native renderer, module ordering and browser adapter. This is the
first Zig version. Existing style-mod 4.1.3 consumers should exercise
[repeated theme switches](tests/browser/reorder.mjs) before adoption.
A constructed stylesheet now restores the same precedence as a document
after a reversal. No automatic dependency replacement is performed.
