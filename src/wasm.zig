//! A bounded packet of UTF-8 keys and values keeps DOM access in the host.
//! All u32s are little endian. A block starts with its entry count. Entries
//! have a length-prefixed key and a length-prefixed value. Bit 31 on a value
//! length starts a block instead. All ones omits the declaration.
const std = @import("std");
const style = @import("root.zig");

var input: [128 * 1024]u8 align(4) = undefined;
var scratch: [2 * 1024 * 1024]u8 = undefined;
var count: usize = 0;
var output: usize = 0;
var name: [15]u8 = undefined;

export fn buffer() usize {
    return @intFromPtr(&input);
}
export fn capacity() usize {
    return input.len;
}
export fn result() usize {
    return output;
}
export fn length() usize {
    return count;
}
export fn className(id: u64) void {
    const text = style.className(&name, id);
    output = @intFromPtr(text.ptr);
    count = text.len;
}

const Packet = struct {
    rest: []const u8,
    a: std.mem.Allocator,

    fn read(self: *Packet, n: usize) ![]const u8 {
        if (self.rest.len < n) return error.BadPacket;
        const part = self.rest[0..n];
        self.rest = self.rest[n..];
        return part;
    }

    fn word(self: *Packet) !u32 {
        return std.mem.readInt(u32, (try self.read(4))[0..4], .little);
    }

    fn block(self: *Packet, n: usize, depth: usize) error{ BadPacket, OutOfMemory }![]const style.Entry {
        if (n > self.rest.len / 8 or depth > style.max_depth) return error.BadPacket;
        const entries = try self.a.alloc(style.Entry, n);
        for (entries) |*item| {
            const key = try self.read(try self.word());
            const size = try self.word();
            item.* = .{ .key = key, .value = switch (size) {
                0xffffffff => .omit,
                0...0x7fffffff => .{ .text = try self.read(size) },
                else => .{ .block = try self.block(size & 0x7fffffff, depth + 1) },
            } };
        }
        return entries;
    }
};

// One descriptor per literal, selector or top-level rule boundary.
const Descriptor = extern struct { kind: u32, ptr: usize, len: usize };

fn describe(kind: u32, text: []const u8) Descriptor {
    return .{ .kind = kind, .ptr = if (text.len == 0) 0 else @intFromPtr(text.ptr), .len = text.len };
}

fn compile(a: std.mem.Allocator, size: usize) !void {
    if (size > input.len) return error.BadPacket;
    var packet: Packet = .{ .rest = input[0..size], .a = a };
    const entries = try packet.block(try packet.word(), 0);
    if (packet.rest.len > 0) return error.BadPacket;
    const parts = try style.parts(a, entries);
    const records = try a.alloc(Descriptor, parts.len);
    for (records, parts) |*record, part| {
        record.* = switch (part) {
            .literal => |t| describe(0, t),
            .selector => |t| describe(1, t),
            .boundary => describe(2, ""),
        };
    }
    count = records.len;
    // A zero-length Zig allocation may have a sentinel address outside
    // WebAssembly memory. JS validates the offset even for an empty view.
    output = if (count == 0) 0 else @intFromPtr(records.ptr);
}

export fn render(size: usize) u32 {
    count = 0;
    output = 0;
    var arena = std.heap.FixedBufferAllocator.init(&scratch);
    compile(arena.allocator(), size) catch |err| return switch (err) {
        error.BadPacket => 1,
        error.InvalidBlock => 2,
        error.InvalidSelector => 3,
        error.TooDeep, error.TooManySelectors, error.OutOfMemory => 4,
    };
    return 0;
}

/// Pass current IDs followed by requested IDs. Return the merged list.
export fn order(previous: usize, requested: usize) u32 {
    count = 0;
    output = 0;
    if (previous > 4096 or requested > 4096) return 1;
    const ids = std.mem.bytesAsSlice(u32, &input);
    var arena = std.heap.FixedBufferAllocator.init(&scratch);
    const next = style.order(arena.allocator(), ids[0..previous], ids[previous..][0..requested]) catch return 1;
    count = next.len;
    output = if (count == 0) 0 else @intFromPtr(next.ptr);
    return 0;
}
