import type { FileHandle } from "node:fs/promises";
import { Transform, type Readable } from "node:stream";
import { promisify } from "node:util";
import { crc32, createInflateRaw, inflateRaw } from "node:zlib";
import { embeddedSessionPath } from "../utils/lapRecording/reader.ts";

/**
 * The session JSON inside a Pits n' Giggles all-in-one `.pngt`, read straight
 * from the zip: its central directory, header.json and the one entry, never
 * the laps. Telemetry folders hold hundreds of recordings (1.9 GB on one
 * machine) and most are lap-only, so indexing must not load whole archives;
 * the detail endpoint streams the entry inflated instead of buffering it.
 *
 * Covers what Python's `zipfile` writes for these files: stored or deflated
 * entries, no zip64, no encryption. Sizes come from the file itself, so each
 * read is capped and checked against its declared size and CRC.
 */

const inflateRawAsync = promisify(inflateRaw);

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const END_OF_DIRECTORY_LENGTH = 22;
const MAX_COMMENT_LENGTH = 0xffff;
const STORED = 0;
const DEFLATED = 8;

/** A long race recording's directory is about 100 kB. */
const MAX_DIRECTORY_BYTES = 8 * 1024 * 1024;
const MAX_HEADER_BYTES = 64 * 1024;
/** About 20 times the largest session JSON seen (6.7 MB, a Miami race). */
const MAX_SESSION_BYTES = 128 * 1024 * 1024;

export interface EmbeddedSessionEntry {
  /** Where the entry's bytes start in the file. */
  dataStart: number;
  compressedSize: number;
  /** The JSON's own size, comparable with a sidecar `.json` for dedupe. */
  size: number;
  crc: number;
  method: typeof STORED | typeof DEFLATED;
}

/**
 * `none` is a readable recording with no session (every lap-only `.pngt`);
 * `unreadable` is a file that is not a complete zip yet or is corrupt.
 */
export type EmbeddedSessionLookup =
  | { kind: "session"; entry: EmbeddedSessionEntry }
  | { kind: "none" }
  | { kind: "unreadable" };

interface DirectoryEntry {
  method: number;
  compressedSize: number;
  size: number;
  crc: number;
  localOffset: number;
}

async function readAt(
  handle: FileHandle,
  position: number,
  length: number,
): Promise<Buffer | undefined> {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(
      buffer,
      filled,
      length - filled,
      position + filled,
    );
    if (bytesRead === 0) return undefined;
    filled += bytesRead;
  }
  return buffer;
}

/** Entry name -> location, or undefined when this is not a zip we can read. */
async function readDirectory(
  handle: FileHandle,
  fileSize: number,
): Promise<Map<string, DirectoryEntry> | undefined> {
  const tailLength = Math.min(
    fileSize,
    END_OF_DIRECTORY_LENGTH + MAX_COMMENT_LENGTH,
  );
  if (tailLength < END_OF_DIRECTORY_LENGTH) return undefined;
  const tail = await readAt(handle, fileSize - tailLength, tailLength);
  if (!tail) return undefined;
  let end = -1;
  for (let i = tail.length - END_OF_DIRECTORY_LENGTH; i >= 0; i -= 1) {
    if (tail.readUInt32LE(i) === END_OF_DIRECTORY) {
      end = i;
      break;
    }
  }
  // A file still being written has no end record yet.
  if (end < 0) return undefined;
  const count = tail.readUInt16LE(end + 10);
  const directorySize = tail.readUInt32LE(end + 12);
  const directoryOffset = tail.readUInt32LE(end + 16);
  if (
    count === 0xffff ||
    directorySize > MAX_DIRECTORY_BYTES ||
    directoryOffset + directorySize > fileSize
  ) {
    return undefined;
  }

  const directory = await readAt(handle, directoryOffset, directorySize);
  if (!directory) return undefined;
  const entries = new Map<string, DirectoryEntry>();
  let at = 0;
  for (let i = 0; i < count; i += 1) {
    if (
      at + 46 > directory.length ||
      directory.readUInt32LE(at) !== DIRECTORY_ENTRY
    ) {
      return undefined;
    }
    const flags = directory.readUInt16LE(at + 8);
    const nameLength = directory.readUInt16LE(at + 28);
    const next =
      at +
      46 +
      nameLength +
      directory.readUInt16LE(at + 30) +
      directory.readUInt16LE(at + 32);
    if (next > directory.length) return undefined;
    const entry: DirectoryEntry = {
      method: directory.readUInt16LE(at + 10),
      crc: directory.readUInt32LE(at + 16),
      compressedSize: directory.readUInt32LE(at + 20),
      size: directory.readUInt32LE(at + 24),
      localOffset: directory.readUInt32LE(at + 42),
    };
    const encrypted = (flags & 1) !== 0;
    const zip64 =
      entry.compressedSize === 0xffffffff ||
      entry.size === 0xffffffff ||
      entry.localOffset === 0xffffffff;
    if (!encrypted && !zip64) {
      entries.set(
        directory.toString("utf8", at + 46, at + 46 + nameLength),
        entry,
      );
    }
    at = next;
  }
  return entries;
}

async function locate(
  handle: FileHandle,
  fileSize: number,
  entry: DirectoryEntry,
  maxSize: number,
): Promise<EmbeddedSessionEntry | undefined> {
  if (
    entry.compressedSize === 0 ||
    entry.size > maxSize ||
    entry.compressedSize > maxSize ||
    (entry.method !== STORED && entry.method !== DEFLATED)
  ) {
    return undefined;
  }
  // The local header's extra field can differ from the directory's.
  const local = await readAt(handle, entry.localOffset, 30);
  if (!local || local.readUInt32LE(0) !== LOCAL_HEADER) return undefined;
  const dataStart =
    entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  if (dataStart + entry.compressedSize > fileSize) return undefined;
  return {
    dataStart,
    compressedSize: entry.compressedSize,
    size: entry.size,
    crc: entry.crc,
    method: entry.method,
  };
}

/** The entry's bytes, or undefined when they do not match its size and CRC. */
export async function readEmbeddedSession(
  handle: FileHandle,
  entry: EmbeddedSessionEntry,
): Promise<Buffer | undefined> {
  const raw = await readAt(handle, entry.dataStart, entry.compressedSize);
  if (!raw) return undefined;
  let bytes = raw;
  if (entry.method === DEFLATED) {
    try {
      // Never past the declared size, which `locate()` capped.
      bytes = await inflateRawAsync(raw, {
        maxOutputLength: Math.max(1, entry.size),
      });
    } catch {
      return undefined;
    }
  }
  return bytes.length === entry.size && crc32(bytes) === entry.crc
    ? bytes
    : undefined;
}

/** Throws only on I/O errors; see `EmbeddedSessionLookup`. */
export async function findEmbeddedSession(
  handle: FileHandle,
): Promise<EmbeddedSessionLookup> {
  const unreadable = { kind: "unreadable" } as const;
  const fileSize = Number((await handle.stat()).size);
  const directory = await readDirectory(handle, fileSize);
  if (!directory) return unreadable;
  const headerEntry = directory.get("header.json");
  if (!headerEntry) return { kind: "none" };
  const header = await locate(handle, fileSize, headerEntry, MAX_HEADER_BYTES);
  const headerBytes = header && (await readEmbeddedSession(handle, header));
  if (!headerBytes) return unreadable;
  let path: string | undefined;
  try {
    path = embeddedSessionPath(JSON.parse(headerBytes.toString("utf8")));
  } catch {
    return unreadable;
  }
  if (!path) return { kind: "none" };
  const sessionEntry = directory.get(path);
  const entry =
    sessionEntry &&
    (await locate(handle, fileSize, sessionEntry, MAX_SESSION_BYTES));
  return entry ? { kind: "session", entry } : unreadable;
}

/**
 * The entry's JSON as a stream that closes the handle when it ends or is
 * destroyed, like `handle.createReadStream({ autoClose: true })`. It errors,
 * rather than ending cleanly, when the bytes run short, run over or fail
 * their CRC, so a server never finishes a 200 with partial JSON.
 */
export function streamEmbeddedSession(
  handle: FileHandle,
  entry: EmbeddedSessionEntry,
): Readable {
  const source = handle.createReadStream({
    start: entry.dataStart,
    // Inclusive; `locate()` never returns an empty entry.
    end: entry.dataStart + entry.compressedSize - 1,
    autoClose: true,
  });
  let length = 0;
  let crc = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      length += chunk.length;
      crc = crc32(chunk, crc);
      callback(
        length > entry.size ? new Error("Session entry too long") : null,
        chunk,
      );
    },
    flush(callback) {
      callback(
        length === entry.size && crc === entry.crc
          ? null
          : new Error("Session entry is truncated or corrupt"),
      );
    },
  });
  const stages: Readable[] = [source];
  if (entry.method === DEFLATED) stages.push(createInflateRaw());
  stages.push(check);
  // Errors travel downstream to what the server reads; destroying the end
  // (a client that went away) tears every stage down, closing the handle.
  for (let i = 1; i < stages.length; i += 1) {
    const from = stages[i - 1];
    const to = stages[i] as Transform;
    from.on("error", (error) => to.destroy(error));
    from.pipe(to);
  }
  check.on("close", () => {
    for (const stage of stages) stage.destroy();
  });
  return check;
}
