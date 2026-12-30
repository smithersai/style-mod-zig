const std = @import("std");

pub fn build(b: *std.Build) void {
    const target = b.standardTargetOptions(.{});
    const optimize = b.standardOptimizeOption(.{});
    const mod = b.addModule("style_mod", .{
        .root_source_file = b.path("src/root.zig"),
        .target = target,
        .optimize = optimize,
    });
    const tests = b.addTest(.{ .root_module = mod });
    b.step("test", "Test style generation and precedence").dependOn(&b.addRunArtifact(tests).step);

    const wasm = b.addExecutable(.{
        .name = "style",
        .root_module = b.createModule(.{
            .root_source_file = b.path("src/wasm.zig"),
            .target = b.resolveTargetQuery(.{ .cpu_arch = .wasm32, .os_tag = .freestanding }),
            .optimize = .ReleaseSmall,
        }),
    });
    wasm.entry = .disabled;
    wasm.rdynamic = true;
    b.installArtifact(wasm);

    const example = b.addExecutable(.{
        .name = "theme",
        .root_module = b.createModule(.{
            .root_source_file = b.path("examples/theme.zig"),
            .target = target,
            .optimize = optimize,
            .imports = &.{.{ .name = "style_mod", .module = mod }},
        }),
    });
    b.installArtifact(example);
    b.step("run", "Render a theme").dependOn(&b.addRunArtifact(example).step);
}
