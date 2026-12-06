import JSZip from "jszip";
import type { LapTrace } from "./types";

const NPY_MAGIC = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59]; // "\x93NUMPY"

type NpyReader = (view: DataView, offset: number) => number;

const NPY_READERS: Record<string, { size: number; read: NpyReader }> = {
  "<f4": { size: 4, read: (v, o) => v.getFloat32(o, true) },
  "<f8": { size: 8, read: (v, o) => v.getFloat64(o, true) },
  "<i4": { size: 4, read: (v, o) => v.getInt32(o, true) },
  "<u4": { size: 4, read: (v, o) => v.getUint32(o, true) },
  "<i2": { size: 2, read: (v, o) => v.getInt16(o, true) },
  "<u2": { size: 2, read: (v, o) => v.getUint16(o, true) },
  "|i1": { size: 1, read: (v, o) => v.getInt8(o) },
  "|u1": { size: 1, read: (v, o) => v.getUint8(o) },
  "|b1": { size: 1, read: (v, o) => v.getUint8(o) },
};

/**
 * Decode one `.npy` array into a flat Float32Array with its shape. Only the
 * little-endian and byte-sized dtypes numpy writes on PC/Mac are supported;
 * anything else (big-endian, fortran order, other header versions) is
 * rejected so a format change fails loudly instead of producing garbage.
 */
export function readNpy(bytes: Uint8Array): {
  data: Float32Array;
  shape: number[];
} {
  if (bytes.length < 10 || NPY_MAGIC.some((b, i) => bytes[i] !== b)) {
    throw new Error("Not a .npy array");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = bytes[6];
  if (major < 1 || major > 3)
    throw new Error(`Unsupported .npy version ${major}`);
  const headerLength =
    major === 1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const headerStart = major === 1 ? 10 : 12;
  const header = new TextDecoder().decode(
    bytes.subarray(headerStart, headerStart + headerLength),
  );
  const descr = header.match(/'descr':\s*'([^']+)'/)?.[1];
  const fortran = /'fortran_order':\s*True/.test(header);
  const shapeText = header.match(/'shape':\s*\(([^)]*)\)/)?.[1];
  const shape = (shapeText ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map(Number);
  const reader = descr ? NPY_READERS[descr] : undefined;
  // A scalar has an empty shape and one value.
  const length = shape.reduce((product, dim) => product * dim, 1);
  if (
    !reader ||
    fortran ||
    shapeText === undefined ||
    !Number.isSafeInteger(length) ||
    length < 0
  ) {
    throw new Error(
      `Unsupported .npy array (${descr ?? "unknown"} ${shapeText})`,
    );
  }

  const dataStart = headerStart + headerLength;
  if (dataStart + length * reader.size > bytes.length) {
    throw new Error("Truncated .npy array");
  }
  if (descr === "<f4") {
    // Copy so the result owns an aligned buffer regardless of the zip offset.
    return {
      data: new Float32Array(
        bytes.slice(dataStart, dataStart + length * 4).buffer,
      ),
      shape,
    };
  }
  const data = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    data[i] = reader.read(view, dataStart + i * reader.size);
  }
  return { data, shape };
}

/** Decode one 1-D `.npy` array, the only shape a lap's channels come in. */
export function decodeNpy(bytes: Uint8Array): Float32Array {
  const { data, shape } = readNpy(bytes);
  if (shape.length !== 1) {
    throw new Error(`Unsupported .npy array (shape ${shape.join("x")})`);
  }
  return data;
}

/** Decode every array in one lap's `.npz`, or only the requested channels. */
export async function decodeLapNpz(
  bytes: Uint8Array,
  channels?: readonly string[],
): Promise<LapTrace> {
  const zip = await JSZip.loadAsync(bytes);
  const trace: Record<string, Float32Array> = {};
  const wanted = channels ? new Set(channels) : undefined;
  const entries: [string, JSZip.JSZipObject][] = [];
  zip.forEach((path, entry) => {
    if (entry.dir || !path.endsWith(".npy")) return;
    const channel = path.slice(0, -4);
    if (!wanted || wanted.has(channel)) entries.push([channel, entry]);
  });
  await Promise.all(
    entries.map(async ([channel, entry]) => {
      trace[channel] = decodeNpy(await entry.async("uint8array"));
    }),
  );
  return trace;
}

/** Encode a 1-D little-endian float32 `.npy` the way numpy writes it. */
export function encodeNpy(values: ArrayLike<number>): Uint8Array {
  let header = `{'descr': '<f4', 'fortran_order': False, 'shape': (${values.length},), }`;
  // numpy pads the header so the data starts on a 64-byte boundary.
  const unpadded = 10 + header.length + 1;
  header =
    header.padEnd(header.length + ((64 - (unpadded % 64)) % 64), " ") + "\n";
  const bytes = new Uint8Array(10 + header.length + values.length * 4);
  bytes.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0], 0);
  new DataView(bytes.buffer).setUint16(8, header.length, true);
  bytes.set(new TextEncoder().encode(header), 10);
  const view = new DataView(bytes.buffer, 10 + header.length);
  for (let i = 0; i < values.length; i += 1)
    view.setFloat32(i * 4, values[i], true);
  return bytes;
}

/**
 * Encode a lap's arrays as an uncompressed `.npz` of float32 arrays, what
 * `decodeLapNpz()` reads. The server compresses the response instead.
 */
export function encodeLapNpz(
  channels: Readonly<Record<string, ArrayLike<number> | undefined>>,
): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [name, values] of Object.entries(channels)) {
    if (values) zip.file(`${name}.npy`, encodeNpy(values));
  }
  return zip.generateAsync({ type: "uint8array" });
}
