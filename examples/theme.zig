const std = @import("std");
const style = @import("style_mod");
const Entry = style.Entry;

pub fn main(init: std.process.Init) !void {
    const css = try style.render(init.gpa, &.{
        Entry.block(".editor", &.{
            Entry.property("fontSize", "14px"),
            Entry.block("&:focus", &.{Entry.property("color", "navy")}),
        }),
    });
    defer init.gpa.free(css);
    try std.Io.File.stdout().writeStreamingAll(init.io, css);
    try std.Io.File.stdout().writeStreamingAll(init.io, "\n");
}
