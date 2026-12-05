// L9_META: layer=test, role=build_sandbox_copy_out, status=active, version=1.0.0
//
// The sandbox's output is an untrusted tar stream (ADR-0023 §3). Spike control
// N3' showed that an untrusted build can plant a symlink in its own output and
// a naive copy-out then reads a host file. These tests feed copy-out both
// hand-built archives and real GNU tar archives carrying links, devices,
// FIFOs, traversal and oversize content, and prove nothing is written.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  CopyOutRefused,
  copyOut,
  parseTar,
  safeRelativePath,
} from "../../src/build-sandbox/copy-out.js";

/** One ustar header + data, padded. */
function entry(name: string, typeflag: string, data = Buffer.alloc(0), linkname = ""): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, 100, "utf8");
  header.write("0000644\0", 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  header.write("00000000000\0", 136, 12, "ascii");
  header.write("        ", 148, 8, "ascii");
  header.write(typeflag, 156, 1, "ascii");
  header.write(linkname, 157, 100, "utf8");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512, 0);
  data.copy(padded);
  return Buffer.concat([header, padded]);
}

function archive(...entries: Buffer[]): Buffer {
  return Buffer.concat([...entries, Buffer.alloc(1024, 0)]);
}

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "copy-out-test-"));
}

function refused(build: () => unknown, rule: string): void {
  assert.throws(build, (error: unknown) => error instanceof CopyOutRefused && error.rule === rule);
}

void test("a clean archive of files and directories is copied out", () => {
  const dir = scratch();
  try {
    const result = copyOut(
      archive(
        entry("./", "5"),
        entry("./index.html", "0", Buffer.from("<html></html>")),
        entry("./about/", "5"),
        entry("./about/index.html", "0", Buffer.from("about")),
      ),
      join(dir, "dist"),
    );
    assert.deepEqual(result, { files: 2, bytes: 18 });
    assert.equal(readFileSync(join(dir, "dist/about/index.html"), "utf8"), "about");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("N3': a symbolic link in the output is refused and nothing is written", () => {
  const dir = scratch();
  try {
    const stream = archive(
      entry("./index.html", "0", Buffer.from("ok")),
      entry("./leak.txt", "2", Buffer.alloc(0), "/etc/passwd"),
    );
    refused(() => copyOut(stream, join(dir, "dist")), "link");
    assert.equal(existsSync(join(dir, "dist")), false, "no partial output is kept");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("hard links, devices, FIFOs and unknown types are refused", () => {
  refused(() => parseTar(archive(entry("./a", "1", Buffer.alloc(0), "./b"))), "link");
  refused(() => parseTar(archive(entry("./tty", "3"))), "special-file");
  refused(() => parseTar(archive(entry("./disk", "4"))), "special-file");
  refused(() => parseTar(archive(entry("./pipe", "6"))), "special-file");
  refused(() => parseTar(archive(entry("./weird", "S"))), "special-file");
});

void test("absolute paths, parent segments, NUL bytes and backslashes are refused", () => {
  refused(() => parseTar(archive(entry("/etc/cron.d/x", "0", Buffer.from("x")))), "path");
  refused(() => parseTar(archive(entry("./../outside", "0", Buffer.from("x")))), "path");
  refused(() => parseTar(archive(entry("a/../../b", "0", Buffer.from("x")))), "path");
  refused(() => safeRelativePath("a\\b"), "path");
  refused(() => safeRelativePath("a\0b"), "path");
});

void test("a GNU long name or pax path cannot smuggle traversal or a link path", () => {
  const longName = Buffer.from("../../escape.txt\0");
  refused(
    () =>
      parseTar(archive(entry("././@LongLink", "L", longName), entry("x", "0", Buffer.from("x")))),
    "path",
  );
  const pax = (record: string) => {
    const body = `${record}\n`;
    let length = body.length + 3;
    if (`${length} ${body}`.length !== length) length += 1;
    return Buffer.from(`${length} ${body}`);
  };
  refused(
    () =>
      parseTar(
        archive(entry("PaxHeader", "x", pax("path=/abs/file")), entry("x", "0", Buffer.from("x"))),
      ),
    "path",
  );
  refused(
    () => parseTar(archive(entry("PaxHeader", "x", pax("linkpath=/etc/passwd")), entry("x", "2"))),
    "link",
  );
});

void test("size, count and duplicate caps are enforced while reading", () => {
  const big = Buffer.alloc(2048, 1);
  refused(
    () =>
      parseTar(archive(entry("./a", "0", big)), {
        maxTotalBytes: 10_000,
        maxFiles: 10,
        maxFileBytes: 1024,
      }),
    "file-size",
  );
  refused(
    () =>
      parseTar(archive(entry("./a", "0", big), entry("./b", "0", big)), {
        maxTotalBytes: 3000,
        maxFiles: 10,
        maxFileBytes: 4096,
      }),
    "total-size",
  );
  refused(
    () =>
      parseTar(archive(entry("./a", "0"), entry("./b", "0")), {
        maxTotalBytes: 3000,
        maxFiles: 1,
        maxFileBytes: 4096,
      }),
    "file-count",
  );
  refused(() => parseTar(archive(entry("./a", "0"), entry("./a", "0"))), "duplicate");
});

void test("a corrupted header or truncated data is refused", () => {
  const good = entry("./a", "0", Buffer.from("hello"));
  const corrupt = Buffer.from(good);
  corrupt[0] = 0x41;
  refused(() => parseTar(archive(corrupt)), "header");
  refused(() => parseTar(entry("./a", "0", Buffer.alloc(4096)).subarray(0, 1024)), "truncated");
});

void test("real GNU tar archives: symlink, hard link and FIFO are each refused", () => {
  const dir = scratch();
  try {
    const tarOf = (name: string, setup: (root: string) => void) => {
      const root = join(dir, name);
      mkdirSync(root);
      writeFileSync(join(root, "index.html"), "ok");
      setup(root);
      return execFileSync("tar", ["-C", root, "-cf", "-", "."]);
    };
    refused(
      () => parseTar(tarOf("sym", (root) => symlinkSync("/etc/passwd", join(root, "leak.txt")))),
      "link",
    );
    refused(
      () =>
        parseTar(
          tarOf("hard", (root) => linkSync(join(root, "index.html"), join(root, "twin.html"))),
        ),
      "link",
    );
    refused(
      () => parseTar(tarOf("fifo", (root) => execFileSync("mkfifo", [join(root, "pipe")]))),
      "special-file",
    );
    const clean = parseTar(tarOf("clean", () => undefined));
    assert.deepEqual(
      clean.map((item) => item.path),
      ["index.html"],
    );
    assert.equal(lstatSync(join(dir, "clean", "index.html")).isFile(), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
