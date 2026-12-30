const std = @import("std");
const t = std.testing;
const style = @import("root.zig");
const block = style.Entry.block;
const prop = style.Entry.property;

fn expect(expected: []const u8, spec: []const style.Entry) !void {
    const out = try style.render(t.allocator, spec);
    defer t.allocator.free(out);
    try t.expectEqualStrings(expected, out);
}

test "ID generation carries in base 36" {
    var buf: [15]u8 = undefined;
    try t.expectEqualStrings("ͼ1", style.className(&buf, 1));
    try t.expectEqualStrings("ͼz", style.className(&buf, 35));
    try t.expectEqualStrings("ͼ10", style.className(&buf, 36));
    try t.expectEqualStrings("ͼ3w5e11264sgsf", style.className(&buf, std.math.maxInt(u64)));
}

test "order preserves existing modules and moves a conflicting module only once" {
    const out = try style.order(t.allocator, &.{ 1, 2, 3 }, &.{ 2, 1, 1, 4 });
    defer t.allocator.free(out);
    try t.expectEqualSlices(u32, &.{ 2, 1, 4, 3 }, out);
}

test "fallback declarations and nested selectors precede the parent" {
    try expect(".a:hover, .b:hover, .a > kbd, .b > kbd {font-weight: 600;}\n.a, .b {display: flex; display: grid;}", &.{
        block(".a, .b", &.{
            prop("display", "flex"),
            block("&:hover, & > kbd", &.{prop("fontWeight", "600")}),
            prop("display_grid", "grid"),
        }),
    });
}

test "at rules, omitted declarations and scoped selectors" {
    const spec = [_]style.Entry{
        .{ .key = "@import url(theme.css)" },
        block("@media screen, print", &.{
            block("div", &.{prop("zIndex", "2")}),
            block("span", &.{ prop("opacity", "0"), .{ .key = "skip" } }),
        }),
        block("@keyframes ping", &.{
            block("0%, 30%", &.{prop("opacity", "0.5")}),
            block("to", &.{prop("opacity", "1")}),
        }),
        block("@keyframes empty", &.{}),
        .{ .key = "unused" },
    };
    try expect(
        "@import url(theme.css);\n@media screen, print {div {z-index: 2;} span {opacity: 0;}}\n" ++
            "@keyframes ping {0%, 30% {opacity: 0.5;} to {opacity: 1;}}\n@keyframes empty {}",
        &spec,
    );
    var arena = std.heap.ArenaAllocator.init(t.allocator);
    defer arena.deinit();
    const regular = [_][]const u8{ "div", "span" };
    var count: usize = 0;
    for (try style.parts(arena.allocator(), &spec)) |part| {
        if (part == .selector) {
            try t.expectEqualStrings(regular[count], part.selector);
            count += 1;
        }
    }
    try t.expectEqual(regular.len, count);
}

test "Unicode space after commas, empty fields, punctuation and prefixes" {
    try expect("", &.{});
    try expect("", &.{block("p", &.{.{ .key = "absent" }})});
    try expect("α + &, β + &, span, span {--mixed-case: 0; -webkit-transform: none;}", &.{
        block("α,\u{a0}\u{2003}β", &.{
            block("& + &,\t span", &.{ prop("--mixedCase_x", "0"), prop("WebkitTransform", "none") }),
        }),
    });
    try expect("@supports (x) {@media all {div {a: b;}}}", &.{
        block("@supports (x)", &.{
            block("@media all", &.{block("div", &.{prop("a", "b")})}),
        }),
    });
}

test "invalid blocks release scratch memory" {
    try t.expectError(error.InvalidBlock, style.render(t.allocator, &.{block("div", &.{block("span", &.{})})}));
    try t.expectError(error.InvalidSelector, style.render(t.allocator, &.{prop("div", "no")}));
}

test "reject excessive depth and selector products" {
    var chain: [style.max_depth + 1]style.Entry = undefined;
    chain[0] = block("&", &.{prop("color", "red")});
    for (1..chain.len) |i| chain[i] = block("&", chain[i - 1 .. i]);
    try t.expectError(error.TooDeep, style.render(t.allocator, chain[chain.len - 1 ..]));
    var many: [style.max_selectors]u8 = undefined;
    @memset(&many, ',');
    try t.expectError(error.TooManySelectors, style.render(t.allocator, &.{
        block(&many, &.{}),
    }));
    try t.expectError(error.TooManySelectors, style.render(t.allocator, &.{
        block(many[0 .. many.len / 2], &.{block("&, &", &.{})}),
    }));
}

test "repetitions and reorders are stable across calls" {
    const before = [_]u32{ 1, 2 };
    const reversed = try style.order(t.allocator, &before, &.{ 2, 1 });
    defer t.allocator.free(reversed);
    const restored = try style.order(t.allocator, reversed, &before);
    defer t.allocator.free(restored);
    try t.expectEqualSlices(u32, &.{ 2, 1 }, reversed);
    try t.expectEqualSlices(u32, &before, restored);
    const empty = try style.order(t.allocator, &.{}, &.{});
    defer t.allocator.free(empty);
    try t.expectEqual(0, empty.len);
}

fn exerciseAllocation(a: std.mem.Allocator) !void {
    const css = try style.render(a, &.{block("p,span", &.{
        block("& a, &:hover", &.{prop("fontStyle", "italic")}),
        prop("lineHeight", "1.2"),
    })});
    defer a.free(css);
    const ids = try style.order(a, &.{ 1, 2 }, &.{ 2, 1, 3, 4, 5, 6 });
    defer a.free(ids);
}

test "release every allocation on failure" {
    try t.checkAllAllocationFailures(t.allocator, exerciseAllocation, .{});
}
