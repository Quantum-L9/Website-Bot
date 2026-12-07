// L9_META: layer=build_sandbox, role=copy_out, status=active, version=1.0.0
//
// Symlink-refusing copy-out of the sandbox's output (ADR-0023 §3; SANDBOX_SPIKE
// N3': an untrusted build can plant links in its own output, and a naive copy
// then reads host files). The sandbox emits dist/ as one tar stream; that
// stream is untrusted, so it is parsed here instead of by a tar binary and
// only regular files and directories under the destination are written.
// Links of any kind, devices, FIFOs, sockets, absolute paths, `..`, NUL
// bytes, duplicate paths and anything past the size or count caps are refused
// and nothing partial is kept.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

export interface CopyOutLimits {
  /** Largest total of file bytes accepted. */
  maxTotalBytes: number;
  /** Largest number of files accepted. */
  maxFiles: number;
  /** Largest single file accepted. */
  maxFileBytes: number;
}

export const DEFAULT_COPY_OUT_LIMITS: CopyOutLimits = {
  maxTotalBytes: 32 * 1024 * 1024,
  maxFiles: 5_000,
  maxFileBytes: 16 * 1024 * 1024,
};

export class CopyOutRefused extends Error {
  constructor(
    readonly rule: string,
    readonly entry: string,
    detail: string,
  ) {
    super(`copy-out refused ${JSON.stringify(entry)} (${rule}): ${detail}`);
    this.name = "CopyOutRefused";
  }
}

export interface TarEntry {
  path: string;
  type: "file" | "directory";
  data: Buffer;
}

const BLOCK = 512;

function field(header: Buffer, offset: number, length: number): string {
  const raw = header.subarray(offset, offset + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? raw.length : end).toString("utf8");
}

function octal(header: Buffer, offset: number, length: number, entry: string): number {
  const raw = header.subarray(offset, offset + length);
  // GNU base-256 encoding (high bit set) is only used for values past 8 GiB.
  if ((raw[0] ?? 0) & 0x80)
    throw new CopyOutRefused("size", entry, "base-256 size field exceeds every cap");
  const text = field(header, offset, length).trim();
  if (text === "") return 0;
  if (!/^[0-7]+$/.test(text)) throw new CopyOutRefused("header", entry, `bad octal ${text}`);
  return Number.parseInt(text, 8);
}

function checksumOk(header: Buffer): boolean {
  const stored = field(header, 148, 8).trim();
  if (!/^[0-7]+$/.test(stored)) return false;
  let sum = 0;
  for (let index = 0; index < BLOCK; index++)
    sum += index >= 148 && index < 156 ? 0x20 : (header[index] ?? 0);
  return sum === Number.parseInt(stored, 8);
}

/** Normalizes an archive path, or refuses it. Returns "" for the archive root. */
export function safeRelativePath(raw: string): string {
  if (raw.includes("\0")) throw new CopyOutRefused("path", raw, "NUL byte");
  if (raw.includes("\\")) throw new CopyOutRefused("path", raw, "backslash");
  if (raw.startsWith("/")) throw new CopyOutRefused("path", raw, "absolute path");
  const parts = raw.split("/").filter((part) => part !== "" && part !== ".");
  for (const part of parts)
    if (part === "..") throw new CopyOutRefused("path", raw, "parent-directory segment");
  return parts.join("/");
}

function paxPath(data: Buffer, entry: string): string | undefined {
  let offset = 0;
  let path: string | undefined;
  const text = data.toString("utf8");
  while (offset < text.length) {
    const space = text.indexOf(" ", offset);
    if (space === -1) break;
    const length = Number.parseInt(text.slice(offset, space), 10);
    if (!Number.isFinite(length) || length <= 0)
      throw new CopyOutRefused("pax", entry, "bad record");
    const record = text.slice(space + 1, offset + length - 1);
    const equals = record.indexOf("=");
    const key = record.slice(0, equals);
    const value = record.slice(equals + 1);
    if (key === "path") path = value;
    if (key === "linkpath") throw new CopyOutRefused("link", value, "pax linkpath");
    offset += length;
  }
  return path;
}

/**
 * Parses an untrusted tar stream (ustar, GNU and pax headers) into regular
 * files and directories, enforcing `limits` while reading.
 */
export function parseTar(
  archive: Buffer,
  limits: CopyOutLimits = DEFAULT_COPY_OUT_LIMITS,
): TarEntry[] {
  const entries: TarEntry[] = [];
  const seen = new Set<string>();
  let offset = 0;
  let pendingName: string | undefined;
  let files = 0;
  let total = 0;
  while (offset + BLOCK <= archive.length) {
    const header = archive.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const rawName = field(header, 0, 100);
    const prefix = field(header, 345, 155);
    const label = pendingName ?? (prefix ? `${prefix}/${rawName}` : rawName);
    if (!checksumOk(header)) throw new CopyOutRefused("header", label, "checksum mismatch");
    const size = octal(header, 124, 12, label);
    const typeflag = String.fromCodePoint(header[156] ?? 0);
    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;
    if (dataEnd > archive.length) throw new CopyOutRefused("truncated", label, "data past end");
    const data = archive.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    if (typeflag === "L") {
      pendingName = field(data, 0, data.length);
      continue;
    }
    if (typeflag === "x") {
      pendingName = paxPath(data, label) ?? pendingName;
      continue;
    }
    if (typeflag === "g") continue;
    const name = label;
    pendingName = undefined;
    if (typeflag === "1" || typeflag === "2" || typeflag === "K")
      throw new CopyOutRefused("link", name, typeflag === "2" ? "symbolic link" : "hard link");
    if (typeflag === "3" || typeflag === "4")
      throw new CopyOutRefused("special-file", name, "device node");
    if (typeflag === "6") throw new CopyOutRefused("special-file", name, "FIFO");
    const path = safeRelativePath(name);
    if (typeflag === "5") {
      if (path !== "") entries.push({ path, type: "directory", data: Buffer.alloc(0) });
      continue;
    }
    if (typeflag !== "0" && typeflag !== "\0" && typeflag !== "7")
      throw new CopyOutRefused("special-file", name, `tar type ${JSON.stringify(typeflag)}`);
    if (path === "") throw new CopyOutRefused("path", name, "file at the archive root");
    if (seen.has(path)) throw new CopyOutRefused("duplicate", name, "path appears twice");
    seen.add(path);
    files += 1;
    total += size;
    if (size > limits.maxFileBytes)
      throw new CopyOutRefused("file-size", name, `${size} > ${limits.maxFileBytes} bytes`);
    if (files > limits.maxFiles)
      throw new CopyOutRefused("file-count", name, `more than ${limits.maxFiles} files`);
    if (total > limits.maxTotalBytes)
      throw new CopyOutRefused("total-size", name, `more than ${limits.maxTotalBytes} bytes`);
    entries.push({ path, type: "file", data: Buffer.from(data) });
  }
  return entries;
}

/**
 * Writes the parsed entries under `destination`, which is replaced. Nothing
 * is written unless the whole archive was accepted.
 */
export function copyOut(
  archive: Buffer,
  destination: string,
  limits: CopyOutLimits = DEFAULT_COPY_OUT_LIMITS,
): { files: number; bytes: number } {
  const entries = parseTar(archive, limits);
  const root = resolve(destination);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  let bytes = 0;
  let files = 0;
  try {
    for (const entry of entries) {
      const target = resolve(join(root, entry.path));
      if (!target.startsWith(root + sep))
        throw new CopyOutRefused("containment", entry.path, "resolves outside destination");
      if (entry.type === "directory") {
        mkdirSync(target, { recursive: true });
        continue;
      }
      mkdirSync(dirname(target), { recursive: true });
      // `wx`: never follow or replace an existing entry.
      writeFileSync(target, entry.data, { flag: "wx", mode: 0o644 });
      files += 1;
      bytes += entry.data.length;
    }
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return { files, bytes };
}
