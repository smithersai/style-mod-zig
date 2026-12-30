//! Ordered CSS declarations, selectors and module precedence for style-mod 4.1.3.
//! Inputs are trusted CSS. The renderer does not sanitize URLs or declarations.
const std = @import("std");
const Allocator = std.mem.Allocator;
const Text = []const u8;

/// A null value models omitted declarations and bare at-rule statements.
/// Use decimal strings for numeric values. Array order is declaration order.
pub const Entry = struct {
    key: Text,
    value: Value = .omit,

    pub const Value = union(enum) {
        omit,
        text: Text,
        block: []const Entry,
    };

    pub fn block(key: Text, entries: []const Entry) Entry {
        return .{ .key = key, .value = .{ .block = entries } };
    }

    pub fn property(key: Text, value: Text) Entry {
        return .{ .key = key, .value = .{ .text = value } };
    }
};

/// Only regular selectors can be rewritten by the host's finish callback.
/// A boundary ends one top-level CSS rule, including any nested at-rules.
pub const Part = union(enum) { literal: Text, selector: Text, boundary };
pub const max_depth = 32;
pub const max_selectors = 4096;
const Parts = std.ArrayList(Part);
const Selectors = std.ArrayList(Text);
const Error = Allocator.Error || error{ TooDeep, TooManySelectors, InvalidBlock, InvalidSelector };

/// Parts borrow the input and the supplied scratch arena. Render all parts
/// before invoking a callback, so a callback may itself compile another style.
pub fn parts(arena: Allocator, spec: []const Entry) Error![]const Part {
    var out: Parts = .empty;
    for (spec) |item| {
        const selectors = try split(arena, item.key);
        try emit(arena, selectors, item.value, &out, false, 1, true);
    }
    return out.items;
}

/// Return a single owned stylesheet. There is no trailing newline.
/// Release the result using the allocator passed here.
pub fn render(allocator: Allocator, spec: []const Entry) ![]u8 {
    var scratch = std.heap.ArenaAllocator.init(allocator);
    defer scratch.deinit();
    var css: std.ArrayList(u8) = .empty;
    errdefer css.deinit(allocator);
    for (try parts(scratch.allocator(), spec)) |part| switch (part) {
        .selector, .literal => |text| try css.appendSlice(allocator, text),
        .boundary => try css.append(allocator, '\n'),
    };
    _ = css.pop();
    return css.toOwnedSlice(allocator);
}

fn trimAfterComma(text: Text) Text {
    var rest = text;
    while (rest.len > 0) {
        if (std.ascii.isWhitespace(rest[0])) {
            rest = rest[1..];
        } else {
            // The reference uses JavaScript whitespace, including BOM.
            const size = std.unicode.utf8ByteSequenceLength(rest[0]) catch break;
            if (size == 1 or size > rest.len) break;
            const ch = std.unicode.utf8Decode(rest[0..size]) catch break;
            switch (ch) {
                0xa0, 0x1680, 0x2000...0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff => rest = rest[size..],
                else => break,
            }
        }
    }
    return rest;
}

fn split(a: Allocator, selector: Text) Error![]const Text {
    var list: Selectors = .empty;
    if (std.mem.startsWith(u8, selector, "@")) {
        try list.append(a, selector);
    } else {
        var it = std.mem.splitScalar(u8, selector, ',');
        while (it.next()) |raw| {
            if (list.items.len == max_selectors) return error.TooManySelectors;
            try list.append(a, if (list.items.len == 0) raw else trimAfterComma(raw));
        }
    }
    return list.items;
}

// Expand only the first ampersand in each child. Preserve child-major order.
fn expand(a: Allocator, parents: []const Text, child: Text) Error![]const Text {
    var list: Selectors = .empty;
    var it = std.mem.splitScalar(u8, child, ',');
    while (it.next()) |raw| {
        const part = if (list.items.len == 0) raw else trimAfterComma(raw);
        if (parents.len > max_selectors - list.items.len) return error.TooManySelectors;
        for (parents) |parent| {
            const expanded = if (std.mem.findScalar(u8, part, '&')) |i|
                try std.mem.concat(a, u8, &.{ part[0..i], parent, part[i + 1 ..] })
            else
                part;
            try list.append(a, expanded);
        }
    }
    return list.items;
}

fn atName(selector: Text) Text {
    if (selector.len == 0 or selector[0] != '@') return "";
    var i: usize = 1;
    while (i < selector.len and (std.ascii.isAlphanumeric(selector[i]) or selector[i] == '_')) i += 1;
    return selector[1..i];
}

fn declaration(a: Allocator, key: Text, value: Text) !Text {
    var buf: std.ArrayList(u8) = .empty;
    for (key) |ch| {
        if (ch == '_') break;
        if (std.ascii.isUpper(ch)) try buf.append(a, '-');
        try buf.append(a, std.ascii.toLower(ch));
    }
    try buf.appendSlice(a, ": ");
    try buf.appendSlice(a, value);
    try buf.append(a, ';');
    return buf.items;
}

fn separator(a: Allocator, target: *Parts) !void {
    if (target.items.len > 0) try target.append(a, .{ .literal = " " });
}

fn emit(a: Allocator, selectors: []const Text, value: Entry.Value, target: *Parts, frame: bool, depth: usize, top: bool) Error!void {
    if (depth > max_depth) return error.TooDeep;
    const at = atName(selectors[0]);
    const keyframes = std.mem.eql(u8, at, "keyframes");
    if (at.len > 0 and value == .omit) {
        if (!top) try separator(a, target);
        try target.append(a, .{ .literal = selectors[0] });
        try target.append(a, .{ .literal = ";" });
        if (top) try target.append(a, .boundary);
        return;
    }
    const fields: []const Entry = switch (value) {
        .block => |items| items,
        .omit => &.{},
        .text => return error.InvalidSelector,
    };
    var local: Parts = .empty;
    for (fields) |field| {
        if (std.mem.findScalar(u8, field.key, '&') != null) {
            try emit(a, try expand(a, selectors, field.key), field.value, target, false, depth + 1, top);
            continue;
        }
        switch (field.value) {
            .omit => {},
            .block => {
                if (at.len == 0) return error.InvalidBlock;
                try emit(a, try split(a, field.key), field.value, &local, keyframes, depth + 1, false);
            },
            .text => |text| {
                try separator(a, &local);
                try local.append(a, .{ .literal = try declaration(a, field.key, text) });
            },
        }
    }
    if (local.items.len == 0 and !keyframes) return;
    if (!top) try separator(a, target);
    for (selectors, 0..) |selector, i| {
        if (i > 0) try target.append(a, .{ .literal = ", " });
        try target.append(a, if (frame or at.len > 0) .{ .literal = selector } else .{ .selector = selector });
    }
    try target.append(a, .{ .literal = " {" });
    try target.appendSlice(a, local.items);
    try target.append(a, .{ .literal = "}" });
    if (top) try target.append(a, .boundary);
}

/// Obtain the module order after a mount. Prior IDs must be distinct.
/// Returned storage belongs to the caller. Later requested modules win.
pub fn order(a: Allocator, prior: []const u32, requested: []const u32) ![]u32 {
    var ids: std.ArrayList(u32) = .empty;
    errdefer ids.deinit(a);
    try ids.appendSlice(a, prior);
    var cursor: usize = 0;
    for (requested) |id| {
        if (std.mem.findScalar(u32, ids.items, id)) |index| {
            if (index >= cursor) {
                cursor = index + 1;
                continue;
            }
            _ = ids.orderedRemove(index);
            cursor -= 1;
        }
        try ids.insert(a, cursor, id);
        cursor += 1;
    }
    return ids.toOwnedSlice(a);
}

/// Supply a unique positive counter per realm. The prefix is U+037C.
pub fn className(buffer: *[15]u8, counter: u64) []const u8 {
    var rest = counter;
    var start: usize = buffer.len;
    while (true) {
        start -= 1;
        buffer[start] = "0123456789abcdefghijklmnopqrstuvwxyz"[@intCast(rest % 36)];
        rest /= 36;
        if (rest == 0) break;
    }
    buffer[start - 2 ..][0..2].* = "ͼ".*;
    return buffer[start - 2 ..];
}

test {
    _ = @import("tests.zig");
}
