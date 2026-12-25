import type { IppBinaryInput } from "./types.ts";

function isSharedArrayBuffer(value: unknown): value is SharedArrayBuffer {
  return Object.prototype.toString.call(value) === "[object SharedArrayBuffer]";
}

/**
 * Normalize a Uint8Array, ArrayBuffer, SharedArrayBuffer, or any
 * ArrayBufferView (including cross-realm buffers) into a plain Uint8Array over
 * its exact byte range. SharedArrayBuffer-backed inputs are copied into an
 * unshared ArrayBuffer so WHATWG TextDecoder works in every runtime and
 * concurrent mutations cannot affect parsing.
 */
export function toUint8Array(input: unknown, label: string): Uint8Array {
  if (ArrayBuffer.isView(input)) {
    const view = new Uint8Array(
      input.buffer,
      input.byteOffset,
      input.byteLength,
    );
    return isSharedArrayBuffer(input.buffer) ? view.slice() : view;
  }

  if (typeof input === "object" && input !== null) {
    const tag = Object.prototype.toString.call(input);
    if (
      tag === "[object ArrayBuffer]" ||
      tag === "[object SharedArrayBuffer]"
    ) {
      // Verify genuine buffer internal slot (rejects spoofed Symbol.toStringTag).
      try {
        new DataView(input as ArrayBufferLike);
      } catch {
        throw new TypeError(
          `${label} must be a Uint8Array, ArrayBuffer, SharedArrayBuffer, or ArrayBufferView`,
        );
      }
      const view = new Uint8Array(input as ArrayBufferLike);
      return tag === "[object SharedArrayBuffer]" ? view.slice() : view;
    }
  }

  throw new TypeError(
    `${label} must be a Uint8Array, ArrayBuffer, SharedArrayBuffer, or ArrayBufferView`,
  );
}

export function isBinaryInput(value: unknown): value is IppBinaryInput {
  if (ArrayBuffer.isView(value)) return true;
  if (typeof value !== "object" || value === null) return false;
  const tag = Object.prototype.toString.call(value);
  if (tag !== "[object ArrayBuffer]" && tag !== "[object SharedArrayBuffer]") {
    return false;
  }
  try {
    new DataView(value as ArrayBufferLike);
    return true;
  } catch {
    return false;
  }
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null) return true;
  return (
    Object.getPrototypeOf(proto) === null &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

export function isUint8Array(value: unknown): value is Uint8Array {
  if (value instanceof Uint8Array) return true;
  return (
    ArrayBuffer.isView(value) &&
    Object.prototype.toString.call(value) === "[object Uint8Array]"
  );
}

export function isDate(value: unknown): value is Date {
  if (value instanceof Date) return true;
  if (Object.prototype.toString.call(value) !== "[object Date]") return false;
  try {
    Date.prototype.getTime.call(value);
    return true;
  } catch {
    return false;
  }
}
