import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ATTRIBUTE_TAGS,
  DelimiterTag,
  IPP_ADMIN_DEFINE,
  IPP_DEFAULT,
  IPP_DELETE_ATTRIBUTE,
  IPP_NOT_SETTABLE,
  IPP_NO_VALUE,
  IPP_UNKNOWN,
  IPP_UNSUPPORTED,
  IppDecodeError,
  ValueTag,
  decode,
  decodeRequest,
  decodeResponse,
  encode,
  encodeRequest,
  encodeResponse,
  isOutOfBand,
} from "../dist/index.js";
import { loadAllFixtures, toHex } from "./support/fixtures.js";

// ---------------------------------------------------------------------------
// Deterministic seeded PRNG (mulberry32 + splitmix32 seed derivation, 0 deps)
// ---------------------------------------------------------------------------

function parseEnvInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = raw.trim().startsWith("0x") || raw.trim().startsWith("0X")
    ? Number.parseInt(raw.trim().slice(2), 16)
    : Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid ${name}=${JSON.stringify(raw)}`);
  }
  return parsed >>> 0;
}

const DEFAULT_SEED = 0x20261215;
const MASTER_SEED = parseEnvInt("IPP_FUZZ_SEED", DEFAULT_SEED);
const DEFAULT_ITERATIONS =
  process.env.npm_lifecycle_event === "fuzz" ? 100_000 : 20_000;
const FUZZ_ITERATIONS = parseEnvInt("IPP_FUZZ_ITERATIONS", DEFAULT_ITERATIONS);
const ROUNDTRIP_ITERATIONS = parseEnvInt(
  "IPP_FUZZ_ROUNDTRIPS",
  Math.max(1_000, Math.floor(FUZZ_ITERATIONS / 20)),
);
const ONLY_CASE =
  process.env.IPP_FUZZ_CASE !== undefined &&
  process.env.IPP_FUZZ_CASE.trim() !== ""
    ? parseEnvInt("IPP_FUZZ_CASE", 0)
    : null;

const MAX_PER_CASE_MS = 250;
const MAX_MUTATED_BYTES = 24_576;

function mixSeed(seed, index) {
  let z = (seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

function createRng(seed) {
  let state = seed >>> 0;
  function nextU32() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }
  return {
    u32: nextU32,
    int(maxExclusive) {
      return nextU32() % maxExclusive;
    },
    range(minInclusive, maxInclusive) {
      return minInclusive + (nextU32() % (maxInclusive - minInclusive + 1));
    },
    bool(truePercent = 50) {
      return nextU32() % 100 < truePercent;
    },
    pick(arr) {
      return arr[nextU32() % arr.length];
    },
    bytes(len) {
      const out = new Uint8Array(len);
      for (let i = 0; i < len; i++) out[i] = nextU32() & 0xff;
      return out;
    },
  };
}

// ---------------------------------------------------------------------------
// Decoded-tree invariant & allocation checker
// ---------------------------------------------------------------------------

function inspectDecodedValue(value, stats, maxInputBytes, forbiddenBuffer, depth) {
  stats.nodeCount += 1;
  if (depth > stats.maxDepth) stats.maxDepth = depth;

  if (typeof value === "string") {
    stats.payloadBytes += value.length;
    return;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return;
  }
  if (value instanceof Date) {
    assert.ok(
      Number.isFinite(value.getTime()),
      `Decoded invalid Date (NaN): ${String(value)}`,
    );
    return;
  }
  if (value instanceof Uint8Array) {
    stats.payloadBytes += value.byteLength;
    assert.notEqual(
      value.buffer,
      forbiddenBuffer,
      "Decoded Uint8Array retained caller's oversized backing ArrayBuffer",
    );
    assert.ok(
      value.buffer.byteLength <= maxInputBytes,
      `Decoded Uint8Array backing buffer (${value.buffer.byteLength}) exceeds input length (${maxInputBytes})`,
    );
    return;
  }
  if (isOutOfBand(value)) {
    return;
  }
  if (typeof value === "object" && value !== null) {
    // Unknown/raw fallback: { tag, raw }
    if (
      Object.prototype.hasOwnProperty.call(value, "tag") &&
      Object.prototype.hasOwnProperty.call(value, "raw") &&
      value.raw instanceof Uint8Array
    ) {
      stats.payloadBytes += value.raw.byteLength;
      assert.notEqual(
        value.raw.buffer,
        forbiddenBuffer,
        "Decoded { tag, raw } retained caller's oversized backing ArrayBuffer",
      );
      assert.ok(
        value.raw.buffer.byteLength <= maxInputBytes,
        `Decoded { tag, raw } backing buffer (${value.raw.buffer.byteLength}) exceeds input (${maxInputBytes})`,
      );
      return;
    }
    // Preserved mismatched wire tag on registered attribute: { tag, value }
    if (
      Object.keys(value).length === 2 &&
      Object.prototype.hasOwnProperty.call(value, "tag") &&
      Object.prototype.hasOwnProperty.call(value, "value") &&
      typeof value.tag === "number"
    ) {
      inspectDecodedValue(
        value.value,
        stats,
        maxInputBytes,
        forbiddenBuffer,
        depth,
      );
      return;
    }
    // Resolution: { x, y, units }
    if (
      Object.prototype.hasOwnProperty.call(value, "units") &&
      typeof value.x === "number" &&
      typeof value.y === "number"
    ) {
      assert.ok(value.x > 0 && value.y > 0, "Resolution x/y must be positive");
      assert.ok(value.units === "dpi" || value.units === "dpcm");
      return;
    }
    // RangeOfInteger: { min, max }
    if (
      Object.prototype.hasOwnProperty.call(value, "min") &&
      Object.prototype.hasOwnProperty.call(value, "max") &&
      typeof value.min === "number" &&
      typeof value.max === "number"
    ) {
      return;
    }
    // TextWithLanguage / NameWithLanguage: { lang, value }
    if (
      Object.prototype.hasOwnProperty.call(value, "lang") &&
      Object.prototype.hasOwnProperty.call(value, "value") &&
      typeof value.lang === "string" &&
      typeof value.value === "string"
    ) {
      stats.payloadBytes += value.lang.length + value.value.length;
      return;
    }
    // Collection object
    assert.equal(
      Object.getPrototypeOf(value),
      Object.prototype,
      "Decoded collection prototype was polluted",
    );
    assert.ok(depth < 32, `Decoded collection exceeded max depth 32 (depth=${depth})`);
    for (const key of Object.keys(value)) {
      stats.nodeCount += 1;
      stats.payloadBytes += key.length;
      const list = value[key];
      assert.ok(Array.isArray(list), `Collection member "${key}" is not an array`);
      for (let i = 0; i < list.length; i++) {
        inspectDecodedValue(
          list[i],
          stats,
          maxInputBytes,
          forbiddenBuffer,
          depth + 1,
        );
      }
    }
    return;
  }
  assert.fail(`Unexpected decoded value type: ${typeof value}`);
}

function assertDecodedInvariants(decoded, inputByteLength, forbiddenBuffer) {
  assert.equal(typeof decoded.version.major, "number");
  assert.equal(typeof decoded.version.minor, "number");
  assert.ok(decoded.version.major >= 0 && decoded.version.minor >= 0);
  assert.ok(decoded.data instanceof Uint8Array);
  assert.notEqual(
    decoded.data.buffer,
    forbiddenBuffer,
    "Decoded data retained caller's oversized backing ArrayBuffer",
  );
  assert.ok(
    decoded.data.buffer.byteLength <= inputByteLength,
    `Decoded data backing buffer (${decoded.data.buffer.byteLength}) exceeds input length (${inputByteLength})`,
  );

  const stats = {
    payloadBytes: decoded.data.byteLength,
    nodeCount: 0,
    maxDepth: 0,
  };

  for (const group of decoded.groups) {
    stats.nodeCount += 1;
    assert.equal(
      Object.getPrototypeOf(group.attributes),
      Object.prototype,
      "Decoded group.attributes prototype was polluted",
    );
    for (const key of Object.keys(group.attributes)) {
      stats.nodeCount += 1;
      stats.payloadBytes += key.length;
      const list = group.attributes[key];
      assert.ok(Array.isArray(list), `Attribute "${key}" is not an array`);
      for (let i = 0; i < list.length; i++) {
        inspectDecodedValue(
          list[i],
          stats,
          inputByteLength,
          forbiddenBuffer,
          0,
        );
      }
    }
  }

  assert.ok(
    stats.payloadBytes <= inputByteLength,
    `Decoded payload bytes (${stats.payloadBytes}) exceeded input length (${inputByteLength})`,
  );
  assert.ok(
    stats.nodeCount <= inputByteLength + 1,
    `Decoded node count (${stats.nodeCount}) exceeded input length (${inputByteLength})`,
  );
  assert.ok(stats.maxDepth <= 32, `Decoded nesting depth ${stats.maxDepth} > 32`);
}

// ---------------------------------------------------------------------------
// Corpus & mutation engine
// ---------------------------------------------------------------------------

/**
 * Scan a valid IPP buffer to locate actual 16-bit length field offsets
 * (name-length, value-length, and inner withLanguage lengths) so the
 * length-field mutator directly targets real framing fields.
 */
function findLengthOffsets(bytes) {
  const offsets = [];
  if (bytes.byteLength < 9) return offsets;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  while (pos < bytes.byteLength) {
    const tag = bytes[pos++];
    if (tag === DelimiterTag.EndOfAttributes) break;
    if (tag >= 0x01 && tag <= 0x0f) continue;
    if (pos + 2 > bytes.byteLength) break;
    offsets.push(pos);
    const nameLen = view.getInt16(pos, false);
    pos += 2;
    if (nameLen < 0 || pos + nameLen + 2 > bytes.byteLength) break;
    pos += nameLen;
    offsets.push(pos);
    const valLen = view.getInt16(pos, false);
    pos += 2;
    if (valLen < 0 || pos + valLen > bytes.byteLength) break;
    if (
      (tag === ValueTag.TextWithLanguage || tag === ValueTag.NameWithLanguage) &&
      valLen >= 4
    ) {
      offsets.push(pos);
      const langLen = view.getInt16(pos, false);
      if (langLen >= 0 && 2 + langLen + 2 <= valLen) {
        offsets.push(pos + 2 + langLen);
      }
    }
    pos += valLen;
  }
  return offsets;
}

function buildSyntheticSeeds() {
  const seeds = [];

  // 1. Deeply nested collection (31 levels deep, right under limit 32)
  const deep = [2, 0, 0, 0, 0, 0, 0, 1, DelimiterTag.PrinterAttributes];
  deep.push(ValueTag.BegCollection, 0, 1, 0x63, 0, 0);
  for (let i = 0; i < 31; i++) {
    deep.push(ValueTag.MemberAttrName, 0, 0, 0, 1, 0x6d);
    deep.push(ValueTag.BegCollection, 0, 0, 0, 0);
  }
  deep.push(ValueTag.MemberAttrName, 0, 0, 0, 1, 0x76);
  deep.push(ValueTag.Integer, 0, 0, 0, 4, 0, 0, 0, 7);
  for (let i = 0; i < 32; i++) {
    deep.push(ValueTag.EndCollection, 0, 0, 0, 0);
  }
  deep.push(DelimiterTag.EndOfAttributes);
  seeds.push({ name: "seed-deep-collection", bytes: Uint8Array.from(deep) });

  // 2. DateTime values across years 0..99 (leap and non-leap, offsets, leap second)
  const dt = [2, 0, 0, 0, 0, 0, 0, 2, DelimiterTag.PrinterAttributes];
  const dateSpecs = [
    [0, 2, 29, 12, 0, 0, 0, 0x2b, 0, 0],
    [1, 2, 29, 0, 0, 0, 0, 0x2b, 0, 0],
    [4, 2, 29, 23, 59, 60, 9, 0x2d, 5, 30],
    [99, 12, 31, 23, 59, 59, 9, 0x2b, 23, 59],
    [65535, 12, 31, 0, 0, 0, 0, 0x2b, 0, 0],
  ];
  for (let i = 0; i < dateSpecs.length; i++) {
    const [y, mo, da, h, mi, s, ds, dir, tzh, tzm] = dateSpecs[i];
    dt.push(
      ValueTag.DateTime,
      0,
      2,
      0x64,
      0x30 + i,
      0,
      11,
      (y >>> 8) & 0xff,
      y & 0xff,
      mo,
      da,
      h,
      mi,
      s,
      ds,
      dir,
      tzh,
      tzm,
    );
  }
  dt.push(DelimiterTag.EndOfAttributes);
  seeds.push({ name: "seed-dates-0-99", bytes: Uint8Array.from(dt) });

  // 3. Prototype-sensitive attribute and collection member names
  const enc = new TextEncoder();
  const proto = [2, 0, 0, 0, 0, 0, 0, 3, DelimiterTag.PrinterAttributes];
  for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    const nb = enc.encode(name);
    proto.push(ValueTag.Keyword, 0, nb.length, ...nb, 0, 2, 0x6f, 0x6b);
    proto.push(ValueTag.Keyword, 0, 0, 0, 2, 0x32, 0x21);
  }
  proto.push(ValueTag.BegCollection, 0, 9, ...enc.encode("__proto__"), 0, 0);
  proto.push(ValueTag.MemberAttrName, 0, 0, 0, 9, ...enc.encode("__proto__"));
  proto.push(ValueTag.Integer, 0, 0, 0, 4, 0, 0, 0, 1);
  proto.push(ValueTag.EndCollection, 0, 0, 0, 0);
  proto.push(DelimiterTag.EndOfAttributes);
  seeds.push({ name: "seed-proto-names", bytes: Uint8Array.from(proto) });

  return seeds;
}

const INTERESTING_BYTES = [
  0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x0a, 0x0f,
  0x10, 0x13, 0x14, 0x17, 0x21, 0x22, 0x23,
  0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37,
  0x41, 0x42, 0x44, 0x4a, 0x7f, 0x80, 0xef, 0xbb, 0xbf, 0xff,
];

const INTERESTING_SNIPPETS = [
  Uint8Array.from([ValueTag.BegCollection, 0, 0, 0, 0]),
  Uint8Array.from([ValueTag.EndCollection, 0, 0, 0, 0]),
  Uint8Array.from([ValueTag.MemberAttrName, 0, 0, 0, 1, 0x61]),
  Uint8Array.from([DelimiterTag.EndOfAttributes]),
  Uint8Array.from([DelimiterTag.PrinterAttributes]),
  Uint8Array.from([ValueTag.DateTime, 0, 1, 0x64, 0, 11, 0, 0, 2, 29, 12, 0, 0, 0, 0x2b, 0, 0]),
  Uint8Array.from([ValueTag.TextWithLanguage, 0, 1, 0x74, 0, 4, 0x7f, 0xff, 0, 0]),
  Uint8Array.from([ValueTag.Integer, 0, 1, 0x69, 0x7f, 0xff]),
];

function mutateInput(corpus, rng) {
  // 3% completely fresh random bytes (testing unstructured garbage & short buffers)
  if (rng.int(100) < 3) {
    const len = rng.int(128);
    return rng.bytes(len);
  }

  const baseEntry = rng.pick(corpus);
  let buf = baseEntry.bytes.slice();
  const knownLengths = baseEntry.lengthOffsets;
  const opCount = rng.range(1, 5);

  for (let op = 0; op < opCount; op++) {
    const choice = rng.int(8);

    if (choice === 0 && buf.byteLength > 0) {
      // Bit flip(s)
      const flips = rng.range(1, 4);
      for (let f = 0; f < flips; f++) {
        const idx = rng.int(buf.byteLength);
        buf[idx] ^= 1 << rng.int(8);
      }
    } else if (choice === 1 && buf.byteLength > 0) {
      // Byte overwrite with random or IPP-interesting byte
      const count = rng.range(1, 4);
      for (let c = 0; c < count; c++) {
        const idx = rng.int(buf.byteLength);
        buf[idx] = rng.bool(70) ? rng.pick(INTERESTING_BYTES) : rng.int(256);
      }
    } else if (choice === 2 && buf.byteLength < MAX_MUTATED_BYTES) {
      // Byte insert (random bytes or structural IPP snippet)
      const snippet = rng.bool(50)
        ? rng.pick(INTERESTING_SNIPPETS)
        : rng.bytes(rng.range(1, 16));
      const pos = rng.int(buf.byteLength + 1);
      const next = new Uint8Array(
        Math.min(MAX_MUTATED_BYTES, buf.byteLength + snippet.byteLength),
      );
      next.set(buf.subarray(0, pos), 0);
      const room = next.byteLength - pos;
      const insLen = Math.min(snippet.byteLength, room);
      next.set(snippet.subarray(0, insLen), pos);
      const tailLen = next.byteLength - (pos + insLen);
      if (tailLen > 0) {
        next.set(buf.subarray(pos, pos + tailLen), pos + insLen);
      }
      buf = next;
    } else if (choice === 3 && buf.byteLength > 0) {
      // Byte delete
      const pos = rng.int(buf.byteLength);
      const del = Math.min(rng.range(1, 32), buf.byteLength - pos);
      const next = new Uint8Array(buf.byteLength - del);
      next.set(buf.subarray(0, pos), 0);
      next.set(buf.subarray(pos + del), pos);
      buf = next;
    } else if (choice === 4 && buf.byteLength >= 2) {
      // Length-field attack: 0, 0xFFFF, 0x8000, 0x7FFF, remaining, remaining±1, buf.length
      let pos;
      if (op === 0 && knownLengths.length > 0 && rng.bool(75)) {
        pos = rng.pick(knownLengths);
        if (pos + 2 > buf.byteLength) pos = rng.int(buf.byteLength - 1);
      } else {
        pos = rng.int(buf.byteLength - 1);
      }
      const remaining = buf.byteLength - (pos + 2);
      const kind = rng.int(8);
      let val;
      if (kind === 0) val = 0x0000;
      else if (kind === 1) val = 0xffff;
      else if (kind === 2) val = 0x8000;
      else if (kind === 3) val = 0x7fff;
      else if (kind === 4) val = remaining & 0xffff;
      else if (kind === 5) val = (remaining + 1) & 0xffff;
      else if (kind === 6) val = Math.max(0, remaining - 1) & 0xffff;
      else val = buf.byteLength & 0xffff;
      buf[pos] = (val >>> 8) & 0xff;
      buf[pos + 1] = val & 0xff;
    } else if (choice === 5 && buf.byteLength > 0) {
      // Truncate to a random prefix or append trailing bytes
      if (rng.bool(65)) {
        buf = buf.slice(0, rng.int(buf.byteLength));
      } else {
        const extra = rng.bytes(rng.range(1, 32));
        const next = new Uint8Array(
          Math.min(MAX_MUTATED_BYTES, buf.byteLength + extra.byteLength),
        );
        next.set(buf.subarray(0, Math.min(buf.byteLength, next.byteLength)), 0);
        const tailRoom = next.byteLength - buf.byteLength;
        if (tailRoom > 0) next.set(extra.subarray(0, tailRoom), buf.byteLength);
        buf = next;
      }
    } else if (choice === 6) {
      // Splice prefix of buf with suffix of another corpus fixture
      const other = rng.pick(corpus).bytes;
      const cutA = rng.int(buf.byteLength + 1);
      const cutB = rng.int(other.byteLength + 1);
      const tailLen = Math.min(other.byteLength - cutB, MAX_MUTATED_BYTES - cutA);
      if (tailLen >= 0) {
        const next = new Uint8Array(cutA + tailLen);
        next.set(buf.subarray(0, cutA), 0);
        next.set(other.subarray(cutB, cutB + tailLen), cutA);
        buf = next;
      }
    } else if (choice === 7 && buf.byteLength >= 15) {
      // Mutate a dateTime payload (biasing years to 0..99)
      let dtPos = -1;
      for (let i = 8; i + 11 <= buf.byteLength; i++) {
        if (buf[i] === ValueTag.DateTime) {
          dtPos = i;
          break;
        }
      }
      const target =
        dtPos !== -1 && dtPos + 17 <= buf.byteLength
          ? dtPos + 6
          : rng.range(8, buf.byteLength - 11);
      if (target + 11 <= buf.byteLength) {
        const year = rng.bool(80) ? rng.int(100) : rng.int(65536);
        buf[target] = (year >>> 8) & 0xff;
        buf[target + 1] = year & 0xff;
        buf[target + 2] = rng.int(14); // month 0..13
        buf[target + 3] = rng.int(33); // day 0..32
        buf[target + 4] = rng.int(26); // hour 0..25
        buf[target + 5] = rng.int(62); // minute 0..61
        buf[target + 6] = rng.int(63); // second 0..62
        buf[target + 7] = rng.int(12); // deciSecond 0..11
        buf[target + 8] = rng.pick([0x2b, 0x2d, 0x00, 0x3f]);
        buf[target + 9] = rng.int(26);
        buf[target + 10] = rng.int(62);
      }
    }
  }

  return buf;
}

// ---------------------------------------------------------------------------
// Proleptic Gregorian helper (independent of JS Date.UTC / setUTCFullYear)
// ---------------------------------------------------------------------------

function isProlepticLeapYear(year) {
  return year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0);
}

function daysInMonth(year, month) {
  if (month === 2) return isProlepticLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

/**
 * Howard Hinnant's civil_from_days / days_from_civil algorithm (proleptic
 * Gregorian calendar, exact for all years >= 0 including year 0000).
 */
function expectedUtcMs(year, month, day, hour, minute, second, deci, sign, tzH, tzM) {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const m = month > 2 ? month - 3 : month + 9;
  const doy = Math.floor((153 * m + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  const daysSinceUnixEpoch = era * 146097 + doe - 719468;
  const localMs =
    daysSinceUnixEpoch * 86_400_000 +
    hour * 3_600_000 +
    minute * 60_000 +
    second * 1_000 +
    deci * 100;
  const offsetMs = sign * (tzH * 60 + tzM) * 60_000;
  return localMs - offsetMs;
}

// ---------------------------------------------------------------------------
// Property-test random IPP message generator
// ---------------------------------------------------------------------------

const OOB_VALUES = [
  IPP_UNSUPPORTED,
  IPP_DEFAULT,
  IPP_UNKNOWN,
  IPP_NO_VALUE,
  IPP_NOT_SETTABLE,
  IPP_DELETE_ATTRIBUTE,
  IPP_ADMIN_DEFINE,
];

const GROUP_DELIMITERS = [
  DelimiterTag.OperationAttributes,
  DelimiterTag.JobAttributes,
  DelimiterTag.PrinterAttributes,
  DelimiterTag.UnsupportedAttributes,
  DelimiterTag.SubscriptionAttributes,
  DelimiterTag.EventNotificationAttributes,
  DelimiterTag.ResourceAttributes,
  DelimiterTag.DocumentAttributes,
  DelimiterTag.SystemAttributes,
];

const CHAR_STRING_TAGS = [
  ValueTag.TextWithoutLanguage,
  ValueTag.NameWithoutLanguage,
  ValueTag.Keyword,
  ValueTag.Uri,
  ValueTag.UriScheme,
  ValueTag.Charset,
  ValueTag.NaturalLanguage,
  ValueTag.MimeMediaType,
];

const REGISTERED_ENTRIES = Object.entries(ATTRIBUTE_TAGS);

const STRING_POOL = [
  "",
  "a",
  "utf-8",
  "en-us",
  "two-sided-long-edge",
  "ipp://192.168.1.10/ipp/print",
  "Bürodrucker",
  "オフィス・レーザー",
  "Αναφορά Τριμήνου",
  "الطابق الثالث",
  "中文印表機",
  "🖨️ label-4×6",
  "\uFEFFbom-prefixed",
  "\uFEFF",
  "line1\nline2\t\x00nul",
];

const RESERVED_ATTR_NAMES = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "__proto__",
];

function defineAttrProp(obj, key, value) {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    obj[key] = value;
  }
}

function genInt32(rng) {
  const pick = rng.int(8);
  if (pick === 0) return -0x80000000;
  if (pick === 1) return 0x7fffffff;
  if (pick === 2) return 0;
  if (pick === 3) return -1;
  if (pick === 4) return 1;
  return rng.u32() | 0;
}

const RANDOM_ALPHABET = Array.from(
  "abcdefghijklmnopqrstuvwxyz0123456789-_./: üéñ漢字😀",
);

function genString(rng) {
  if (rng.bool(65)) return rng.pick(STRING_POOL);
  const len = rng.int(24);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += RANDOM_ALPHABET[rng.int(RANDOM_ALPHABET.length)];
  }
  return out;
}

function genDate(rng) {
  let year;
  const r = rng.int(10);
  if (r < 4) year = rng.int(100); // years 0..99 (including leap year 0!)
  else if (r < 8) year = rng.range(1970, 2099);
  else if (r === 8) year = 0;
  else year = rng.range(100, 65535);

  const month = year === 0 && rng.bool(50) ? 2 : rng.range(1, 12);
  const maxDay = daysInMonth(year, month);
  const day = year === 0 && month === 2 ? 29 : rng.range(1, maxDay);
  const hour = rng.int(24);
  const minute = rng.int(60);
  const second = rng.int(60);
  const deci = rng.int(10);
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, second, deci * 100);
  return d;
}

function genUnknownRawValue(rng) {
  // Unknown/vendor tags 0x50..0x7f (none are registered IPP syntaxes)
  const tag = rng.range(0x50, 0x7f);
  return { tag, raw: rng.bytes(rng.int(16)) };
}

function genValueForRegisteredTag(tag, rng, depth) {
  if (rng.int(20) === 0) return rng.pick(OOB_VALUES);
  if (rng.int(25) === 0) return genUnknownRawValue(rng);

  if (tag === ValueTag.Integer) {
    if (rng.int(5) === 0) return { min: genInt32(rng), max: genInt32(rng) };
    return genInt32(rng);
  }
  if (tag === ValueTag.Enum) return genInt32(rng);
  if (tag === ValueTag.Boolean) return rng.bool(50);
  if (tag === ValueTag.OctetString) return rng.bytes(rng.int(24));
  if (tag === ValueTag.DateTime) return genDate(rng);
  if (tag === ValueTag.Resolution) {
    return {
      x: rng.range(1, 9600),
      y: rng.range(1, 9600),
      units: rng.bool(50) ? "dpi" : "dpcm",
    };
  }
  if (tag === ValueTag.RangeOfInteger) {
    return { min: genInt32(rng), max: genInt32(rng) };
  }
  if (tag === ValueTag.BegCollection) {
    return genCollection(rng, depth + 1);
  }
  if (tag === ValueTag.TextWithoutLanguage || tag === ValueTag.NameWithoutLanguage) {
    if (rng.int(4) === 0) {
      return { lang: rng.pick(["en-us", "ja-jp", "fr-fr", "日本語", ""]), value: genString(rng) };
    }
    return genString(rng);
  }
  return genString(rng);
}

function genUntaggedOrExplicitValue(rng, depth) {
  const maxKind = depth >= 4 ? 11 : 12;
  const kind = rng.int(maxKind);
  switch (kind) {
    case 0:
      return { input: genInt32(rng), expected: null };
    case 1:
      return { input: rng.bool(50), expected: null };
    case 2:
      return { input: genString(rng), expected: null };
    case 3:
      return { input: genDate(rng), expected: null };
    case 4:
      return { input: rng.bytes(rng.int(24)), expected: null };
    case 5:
      return { input: { min: genInt32(rng), max: genInt32(rng) }, expected: null };
    case 6:
      return {
        input: {
          x: rng.range(1, 4800),
          y: rng.range(1, 4800),
          units: rng.bool(50) ? "dpi" : "dpcm",
        },
        expected: null,
      };
    case 7:
      return {
        input: { lang: rng.pick(["en-us", "de-de", "ja-jp", "日本語"]), value: genString(rng) },
        expected: null,
      };
    case 8:
      return { input: rng.pick(OOB_VALUES), expected: null };
    case 9:
      return { input: genUnknownRawValue(rng), expected: null };
    case 10: {
      // Explicit { tag, value } wrapper for enum, string tags, or nameWithLanguage
      const sub = rng.int(3);
      if (sub === 0) {
        const n = genInt32(rng);
        return { input: { tag: ValueTag.Enum, value: n }, expected: n };
      }
      if (sub === 1) {
        const s = genString(rng);
        return {
          input: { tag: rng.pick(CHAR_STRING_TAGS), value: s },
          expected: s,
        };
      }
      const wl = { lang: "el-gr", value: genString(rng) };
      return {
        input: { tag: ValueTag.NameWithLanguage, value: wl },
        expected: wl,
      };
    }
    case 11: {
      const col = genCollection(rng, depth + 1);
      return { input: col.input, expected: col.expected };
    }
    default:
      return { input: genInt32(rng), expected: null };
  }
}

function genAttrName(rng, idx) {
  const mode = rng.int(10);
  if (mode < 4) return rng.pick(REGISTERED_ENTRIES)[0];
  if (mode === 4) return rng.pick(RESERVED_ATTR_NAMES);
  if (mode === 5) return `x-属性-${idx}`;
  if (mode === 6) return `\uFEFFx-bom-${idx}`;
  return `x-fuzz-${idx}-${rng.int(1000)}`;
}

function genCollection(rng, depth) {
  const input = {};
  const expected = {};
  const memberCount = depth >= 4 ? rng.int(2) : rng.int(5);

  for (let i = 0; i < memberCount; i++) {
    const name = genAttrName(rng, i);
    if (Object.prototype.hasOwnProperty.call(input, name)) continue;
    const regTag = Object.prototype.hasOwnProperty.call(ATTRIBUTE_TAGS, name)
      ? ATTRIBUTE_TAGS[name]
      : undefined;
    if (regTag === ValueTag.BegCollection && depth >= 4) continue;

    const count = rng.range(1, 3);
    const inVals = [];
    const expVals = [];
    for (let j = 0; j < count; j++) {
      if (regTag !== undefined) {
        const val = genValueForRegisteredTag(regTag, rng, depth);
        if (regTag === ValueTag.BegCollection && val && typeof val === "object" && "input" in val && "expected" in val) {
          inVals.push(val.input);
          expVals.push(val.expected);
        } else {
          inVals.push(val);
          expVals.push(val);
        }
      } else {
        const pair = genUntaggedOrExplicitValue(rng, depth);
        inVals.push(pair.input);
        expVals.push(pair.expected === null ? pair.input : pair.expected);
      }
    }
    const storedInput = count === 1 && rng.bool(50) ? inVals[0] : inVals;
    defineAttrProp(input, name, storedInput);
    defineAttrProp(expected, name, expVals);
  }
  return { input, expected };
}

function genMessage(rng) {
  const isRequest = rng.bool(50);
  const version = rng.pick([
    { major: 1, minor: 0 },
    { major: 1, minor: 1 },
    { major: 2, minor: 0 },
    { major: 2, minor: 1 },
    { major: 2, minor: 2 },
  ]);
  const code = rng.int(0x10000);
  const requestId = isRequest
    ? rng.range(1, 0x7fffffff)
    : genInt32(rng);

  const groupCount = rng.int(6);
  const groups = [];
  const expectedGroups = [];

  for (let g = 0; g < groupCount; g++) {
    const tag = rng.pick(GROUP_DELIMITERS);
    const attributes = {};
    const expectedAttrs = {};
    const attrCount = rng.int(12);

    for (let a = 0; a < attrCount; a++) {
      const name = genAttrName(rng, a);
      if (Object.prototype.hasOwnProperty.call(attributes, name)) continue;
      const regTag = Object.prototype.hasOwnProperty.call(ATTRIBUTE_TAGS, name)
        ? ATTRIBUTE_TAGS[name]
        : undefined;

      const count = rng.range(1, 4);
      const inVals = [];
      const expVals = [];
      for (let j = 0; j < count; j++) {
        if (regTag !== undefined) {
          // The first group's charset is the message's, which is always UTF-8.
          const val =
            g === 0 && name === "attributes-charset"
              ? rng.pick(["utf-8", "us-ascii"])
              : genValueForRegisteredTag(regTag, rng, 0);
          if (regTag === ValueTag.BegCollection && val && typeof val === "object" && "input" in val && "expected" in val) {
            inVals.push(val.input);
            expVals.push(val.expected);
          } else {
            inVals.push(val);
            expVals.push(val);
          }
        } else {
          const pair = genUntaggedOrExplicitValue(rng, 0);
          inVals.push(pair.input);
          expVals.push(pair.expected === null ? pair.input : pair.expected);
        }
      }

      const storedInput = count === 1 && rng.bool(50) ? inVals[0] : inVals;
      defineAttrProp(attributes, name, storedInput);
      defineAttrProp(expectedAttrs, name, expVals);
    }

    groups.push({ tag, attributes });
    expectedGroups.push({ tag, attributes: expectedAttrs });
  }

  const data = rng.bool(40) ? rng.bytes(rng.range(1, 128)) : new Uint8Array(0);
  const msg = isRequest
    ? { version, operation: code, requestId, groups, data }
    : { version, statusCode: code, requestId, groups, data };

  return { isRequest, msg, expected: { version, code, requestId, groups: expectedGroups, data } };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("deterministic decoder fuzzer and property tests", () => {
  it("no crash, no hang, no input mutation, and bounded output across fixture mutations", (t) => {
    const fixtures = loadAllFixtures();
    const corpus = [...fixtures, ...buildSyntheticSeeds()].map((item) => ({
      name: item.name,
      bytes: item.bytes,
      lengthOffsets: findLengthOffsets(item.bytes),
    }));

    const startCase = ONLY_CASE !== null ? ONLY_CASE : 0;
    const endCase = ONLY_CASE !== null ? ONLY_CASE + 1 : FUZZ_ITERATIONS;

    // Reusable sentinel buffer: mutated input sits at a non-zero byteOffset
    // surrounded by 0xAA guard bytes so backing-buffer retention or writes
    // into adjacent guard bytes are caught immediately.
    const PAD = 32;
    const scratch = new Uint8Array(MAX_MUTATED_BYTES + PAD * 2);
    scratch.fill(0xaa);

    let decodedCount = 0;
    let rejectedCount = 0;
    let maxCaseMs = 0;

    for (let i = startCase; i < endCase; i++) {
      const caseRng = createRng(mixSeed(MASTER_SEED, i));
      const mutated = mutateInput(corpus, caseRng);
      const len = mutated.byteLength;
      const padBefore = 1 + caseRng.int(PAD - 1);

      // Place mutated bytes between 0xAA guard bytes
      scratch.fill(0xaa, 0, padBefore);
      scratch.set(mutated, padBefore);
      scratch.fill(0xaa, padBefore + len, padBefore + len + PAD);
      const slice = scratch.subarray(padBefore, padBefore + len);

      const t0 = performance.now();
      let decoded;
      let caught;
      try {
        decoded = decode(slice);
      } catch (err) {
        caught = err;
      }
      const elapsedMs = performance.now() - t0;
      if (elapsedMs > maxCaseMs) maxCaseMs = elapsedMs;

      const failContext = () =>
        `Fuzz failure: seed=0x${MASTER_SEED.toString(16)} case=${i} ` +
        `len=${len} hex=${toHex(mutated.subarray(0, 256))}` +
        (len > 256 ? `...(${len} bytes)` : "") +
        `\nReplay: IPP_FUZZ_SEED=0x${MASTER_SEED.toString(16)} IPP_FUZZ_CASE=${i} node --test test/fuzz.test.js`;

      assert.ok(
        elapsedMs < MAX_PER_CASE_MS,
        `${failContext()}\nPer-case time bound exceeded: ${elapsedMs.toFixed(2)}ms >= ${MAX_PER_CASE_MS}ms`,
      );

      if (caught !== undefined) {
        rejectedCount += 1;
        assert.ok(
          caught instanceof IppDecodeError,
          `${failContext()}\nNon-IppDecodeError thrown: ${caught && caught.stack ? caught.stack : String(caught)}`,
        );
        assert.ok(
          typeof caught.offset === "number" &&
            caught.offset >= 0 &&
            caught.offset <= len,
          `${failContext()}\nInvalid IppDecodeError.offset=${caught.offset} for len=${len}`,
        );
      } else {
        decodedCount += 1;
        try {
          assertDecodedInvariants(decoded, len, scratch.buffer);
        } catch (invErr) {
          assert.fail(
            `${failContext()}\nInvariant violation: ${invErr instanceof Error ? invErr.message : String(invErr)}`,
          );
        }
      }

      // Guard bytes and input bytes must never be mutated by decode().
      assert.equal(scratch[padBefore - 1], 0xaa, `${failContext()}\nLeading guard byte mutated`);
      assert.equal(scratch[padBefore + len], 0xaa, `${failContext()}\nTrailing guard byte mutated`);
    }

    t.diagnostic(
      `mutation fuzz: seed=0x${MASTER_SEED.toString(16)} cases=${endCase - startCase} ` +
        `decoded=${decodedCount} rejected=${rejectedCount} maxCaseMs=${maxCaseMs.toFixed(3)}`,
    );
  });

  it("no unbounded allocation: declared lengths are bounded against remaining bytes and heap growth stays bounded", (t) => {
    const lengthBombs = [
      // Top-level nameLength = 0x7FFF (32767) on 15-byte buffer
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x44, 0x7f, 0xff, 0x61, 0x00, 0x03]),
      // Top-level nameLength = 0xFFFF (-1) and 0x8000 (-32768)
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x44, 0xff, 0xff, 0x03]),
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x44, 0x80, 0x00, 0x03]),
      // Top-level valueLength = 0x7FFF on 16-byte buffer
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x30, 0x00, 0x01, 0x61, 0x7f, 0xff, 0x03]),
      // Top-level valueLength = remaining + 1 (exact off-by-one past end)
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x30, 0x00, 0x01, 0x61, 0x00, 0x04, 0x01, 0x02, 0x03]),
      // Collection record nameLength = 0x7FFF and valueLength = 0x7FFF
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x34, 0, 1, 0x63, 0, 0, 0x4a, 0x7f, 0xff, 0, 0, 0x03]),
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x34, 0, 1, 0x63, 0, 0, 0x4a, 0, 0, 0x7f, 0xff, 0x03]),
      // Deep collection nesting bomb (500 nested begCollection records)
      (() => {
        const arr = [2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x34, 0, 1, 0x63, 0, 0];
        for (let i = 0; i < 500; i++) {
          arr.push(0x4a, 0, 0, 0, 1, 0x6d, 0x34, 0, 0, 0, 0);
        }
        arr.push(0x03);
        return Uint8Array.from(arr);
      })(),
    ];

    for (const bomb of lengthBombs) {
      const t0 = performance.now();
      assert.throws(() => decode(bomb), IppDecodeError);
      assert.ok(performance.now() - t0 < MAX_PER_CASE_MS);
    }

    // Inner withLanguage length bombs (0x7FFF, 0xFFFF, 0x8000) inside a tiny value:
    // must fall back to { tag, raw } with raw.byteLength === declared outer length.
    for (const [hi, lo] of [[0x7f, 0xff], [0xff, 0xff], [0x80, 0x00]]) {
      const badLangLen = Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.TextWithLanguage, 0, 1, 0x61, 0, 6, hi, lo, 0x65, 0x6e, 0, 0,
        0x03,
      ]);
      const decoded = decode(badLangLen);
      assert.equal(decoded.groups[0].attributes["a"][0].raw.byteLength, 6);

      const badTextLen = Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.NameWithLanguage, 0, 1, 0x61, 0, 6, 0, 2, 0x65, 0x6e, hi, lo,
        0x03,
      ]);
      const decoded2 = decode(badTextLen);
      assert.equal(decoded2.groups[0].attributes["a"][0].raw.byteLength, 6);
    }

    // Oversized backing ArrayBuffer (4 MiB) with a tiny IPP slice:
    // decoded Uint8Array values and data must NOT retain the 4 MiB buffer.
    const bigBacking = new Uint8Array(4 * 1024 * 1024);
    const tinyMsg = encodeResponse({
      statusCode: 0,
      groups: [
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: {
            "printer-alert": Uint8Array.from([1, 2, 3, 4]),
            "x-vendor": { tag: 0x5e, raw: Uint8Array.from([5, 6, 7]) },
          },
        },
      ],
      data: Uint8Array.from([9, 8, 7, 6]),
    });
    bigBacking.set(tinyMsg, 1024);
    const tinySlice = bigBacking.subarray(1024, 1024 + tinyMsg.byteLength);
    const decodedTiny = decode(tinySlice);
    assertDecodedInvariants(decodedTiny, tinySlice.byteLength, bigBacking.buffer);

    // Worst-case valid amplification inputs (8 KiB of empty groups, 5-byte OOB values,
    // 5-byte empty octetStrings, 6-byte named empty strings): bounded time and payload.
    const adversarialValid = [
      (() => {
        const b = new Uint8Array(8192);
        b.set([2, 0, 0, 0, 0, 0, 0, 1], 0);
        b.fill(DelimiterTag.PrinterAttributes, 8, b.length - 1);
        b[b.length - 1] = DelimiterTag.EndOfAttributes;
        return b;
      })(),
      (() => {
        const arr = [2, 0, 0, 0, 0, 0, 0, 1, 0x04, 0x10, 0, 1, 0x61, 0, 0];
        for (let i = 0; i < 1600; i++) arr.push(0x10, 0, 0, 0, 0);
        arr.push(0x03);
        return Uint8Array.from(arr);
      })(),
      (() => {
        const arr = [2, 0, 0, 0, 0, 0, 0, 1, 0x04, 0x30, 0, 1, 0x61, 0, 0];
        for (let i = 0; i < 1600; i++) arr.push(0x30, 0, 0, 0, 0);
        arr.push(0x03);
        return Uint8Array.from(arr);
      })(),
    ];
    for (const buf of adversarialValid) {
      const t0 = performance.now();
      const dec = decode(buf);
      assert.ok(performance.now() - t0 < MAX_PER_CASE_MS);
      assertDecodedInvariants(dec, buf.byteLength, null);
    }

    // Repeated length-bomb allocation check: 10,000 bombs declaring 32,767 bytes each
    // (~328 MB if declared lengths were allocated before checking remaining bytes).
    const beforeAb = process.memoryUsage().arrayBuffers;
    const t0 = performance.now();
    for (let i = 0; i < 10_000; i++) {
      try {
        decode(lengthBombs[i % lengthBombs.length]);
        assert.fail("Expected IppDecodeError on length bomb");
      } catch (err) {
        assert.ok(err instanceof IppDecodeError);
      }
    }
    const elapsedMs = performance.now() - t0;
    const deltaAb = process.memoryUsage().arrayBuffers - beforeAb;
    assert.ok(
      deltaAb < 2 * 1024 * 1024,
      `arrayBuffers grew by ${deltaAb} bytes during 10,000 length-bomb rejections`,
    );
    assert.ok(elapsedMs < 2000, `10,000 length bombs took ${elapsedMs.toFixed(1)}ms`);

    t.diagnostic(
      `allocation guard: 10,000 length-bombs in ${elapsedMs.toFixed(2)}ms, arrayBuffers delta=${deltaAb}B`,
    );
  });

  it("covers dateTime decoding across all years 0..99 and seeded random dates", (t) => {
    const buildDateWire = (y, mo, da, h, mi, s, ds, dir, tzh, tzm) =>
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        DelimiterTag.PrinterAttributes,
        ValueTag.DateTime, 0, 1, 0x64, 0, 11,
        (y >>> 8) & 0xff, y & 0xff, mo, da, h, mi, s, ds, dir, tzh, tzm,
        DelimiterTag.EndOfAttributes,
      ]);

    // Exhaustive calendar checks for every year 0..99
    for (let year = 0; year <= 99; year++) {
      // Feb 28 is always valid
      const feb28 = decode(buildDateWire(year, 2, 28, 12, 30, 45, 7, 0x2b, 0, 0));
      const d28 = feb28.groups[0].attributes["d"][0];
      assert.ok(d28 instanceof Date, `year ${year}-02-28 should decode to Date`);
      assert.equal(d28.getUTCFullYear(), year);
      assert.equal(d28.getUTCMonth(), 1);
      assert.equal(d28.getUTCDate(), 28);
      assert.equal(
        d28.getTime(),
        expectedUtcMs(year, 2, 28, 12, 30, 45, 7, 1, 0, 0),
      );

      // Feb 29: valid iff year % 4 === 0 (year 0 is divisible by 400 -> leap year!)
      const feb29Wire = buildDateWire(year, 2, 29, 12, 0, 0, 0, 0x2b, 0, 0);
      const feb29 = decode(feb29Wire).groups[0].attributes["d"][0];
      if (isProlepticLeapYear(year)) {
        assert.ok(feb29 instanceof Date, `leap year ${year}-02-29 should decode to Date`);
        assert.equal(feb29.getUTCFullYear(), year);
        assert.equal(feb29.getUTCMonth(), 1);
        assert.equal(feb29.getUTCDate(), 29);
        assert.equal(
          feb29.getTime(),
          expectedUtcMs(year, 2, 29, 12, 0, 0, 0, 1, 0, 0),
        );
      } else {
        assert.equal(feb29.tag, ValueTag.DateTime);
        assert.deepEqual(feb29.raw, feb29Wire.subarray(15, 26));
      }

      // Feb 30 and Apr 31 are always invalid
      const feb30 = decode(buildDateWire(year, 2, 30, 0, 0, 0, 0, 0x2b, 0, 0)).groups[0].attributes["d"][0];
      assert.equal(feb30.tag, ValueTag.DateTime);
      const apr31 = decode(buildDateWire(year, 4, 31, 0, 0, 0, 0, 0x2b, 0, 0)).groups[0].attributes["d"][0];
      assert.equal(apr31.tag, ValueTag.DateTime);
    }

    // 2,000 seeded random dateTime values heavily weighted to years 0..99
    const rng = createRng(mixSeed(MASTER_SEED, 0xda7e));
    let validDates = 0;
    let fallbackDates = 0;

    for (let i = 0; i < 2_000; i++) {
      const r = rng.int(100);
      const year = r < 70 ? rng.int(100) : r < 85 ? rng.range(100, 2500) : rng.int(65536);
      const month = rng.int(14);
      const day = rng.int(33);
      const hour = rng.int(25);
      const minute = rng.int(61);
      const second = rng.int(62);
      const deci = rng.int(11);
      const dir = rng.pick([0x2b, 0x2d, 0x2b, 0x2d, 0x3f]);
      const tzh = rng.int(25);
      const tzm = rng.int(61);

      const wire = buildDateWire(year, month, day, hour, minute, second, deci, dir, tzh, tzm);
      const decoded = decode(wire).groups[0].attributes["d"][0];

      const isValid =
        month >= 1 &&
        month <= 12 &&
        day >= 1 &&
        day <= daysInMonth(year, month) &&
        hour <= 23 &&
        minute <= 59 &&
        second <= 60 &&
        deci <= 9 &&
        (dir === 0x2b || dir === 0x2d) &&
        tzh <= 23 &&
        tzm <= 59;

      if (isValid) {
        validDates += 1;
        assert.ok(decoded instanceof Date, `Expected Date for case ${i}`);
        const sign = dir === 0x2b ? 1 : -1;
        assert.equal(
          decoded.getTime(),
          expectedUtcMs(year, month, day, hour, minute, second, deci, sign, tzh, tzm),
          `Timestamp mismatch for ${year}-${month}-${day} ${hour}:${minute}:${second}.${deci}`,
        );
        // Round-trip via encode when UTC year stays within 0..65535
        if (decoded.getUTCFullYear() >= 0 && decoded.getUTCFullYear() <= 0xffff) {
          const rt = decodeResponse(
            encodeResponse({
              statusCode: 0,
              groups: [{ tag: DelimiterTag.PrinterAttributes, attributes: { "printer-current-time": decoded } }],
            }),
          );
          assert.equal(
            rt.groups[0].attributes["printer-current-time"][0].getTime(),
            decoded.getTime(),
          );
        }
      } else {
        fallbackDates += 1;
        assert.equal(decoded.tag, ValueTag.DateTime);
        assert.deepEqual(decoded.raw, wire.subarray(15, 26));
      }
    }

    t.diagnostic(`dateTime fuzz (0..99 + random): valid=${validDates} fallback=${fallbackDates}`);
  });

  it("encode-then-decode round-trip property tests over generated attribute sets", (t) => {
    let maxCaseMs = 0;

    for (let i = 0; i < ROUNDTRIP_ITERATIONS; i++) {
      const rng = createRng(mixSeed(MASTER_SEED ^ 0x52545250, i));
      const { isRequest, msg, expected } = genMessage(rng);

      const t0 = performance.now();
      const wire = isRequest ? encodeRequest(msg) : encodeResponse(msg);
      const genericWire = encode(msg);
      assert.deepEqual(wire, genericWire);

      // Decode through a padded non-zero byteOffset subarray
      const padded = new Uint8Array(wire.byteLength + 17);
      padded.fill(0x55);
      padded.set(wire, 9);
      const slice = padded.subarray(9, 9 + wire.byteLength);

      const decoded = decode(slice);
      const typedDecoded = isRequest ? decodeRequest(slice) : decodeResponse(slice);
      const elapsedMs = performance.now() - t0;
      if (elapsedMs > maxCaseMs) maxCaseMs = elapsedMs;

      const failContext = () =>
        `Round-trip failure: seed=0x${MASTER_SEED.toString(16)} case=${i} hex=${toHex(wire)}`;

      assert.ok(elapsedMs < MAX_PER_CASE_MS, `${failContext()}\nSlow round-trip: ${elapsedMs}ms`);
      assertDecodedInvariants(decoded, wire.byteLength, padded.buffer);

      assert.deepEqual(decoded, expected, failContext());
      assert.equal(
        isRequest ? typedDecoded.operation : typedDecoded.statusCode,
        expected.code,
        failContext(),
      );

      // Re-encoding decoded output and decoding again must be idempotent
      const reencoded = encode(
        isRequest
          ? {
              version: decoded.version,
              operation: decoded.code,
              requestId: decoded.requestId,
              groups: decoded.groups,
              data: decoded.data,
            }
          : {
              version: decoded.version,
              statusCode: decoded.code,
              requestId: decoded.requestId,
              groups: decoded.groups,
              data: decoded.data,
            },
      );
      const second = decode(reencoded);
      assert.deepEqual(second, decoded, `${failContext()}\nRe-encode idempotence failed`);
    }

    t.diagnostic(
      `round-trip property tests: seed=0x${MASTER_SEED.toString(16)} cases=${ROUNDTRIP_ITERATIONS} maxCaseMs=${maxCaseMs.toFixed(3)}`,
    );
  });

  it("every prefix of every fixture throws IppDecodeError or decodes cleanly within time and allocation bounds", (t) => {
    const fixtures = loadAllFixtures();
    let totalPrefixes = 0;
    let maxCaseMs = 0;

    for (const { name, bytes } of fixtures) {
      for (let len = 0; len < bytes.byteLength; len++) {
        totalPrefixes += 1;
        const prefix = bytes.subarray(0, len);
        const t0 = performance.now();
        let decoded;
        let caught;
        try {
          decoded = decode(prefix);
        } catch (err) {
          caught = err;
        }
        const elapsedMs = performance.now() - t0;
        if (elapsedMs > maxCaseMs) maxCaseMs = elapsedMs;

        assert.ok(
          elapsedMs < MAX_PER_CASE_MS,
          `${name} prefix ${len}: exceeded time budget (${elapsedMs.toFixed(2)}ms)`,
        );
        if (caught !== undefined) {
          assert.ok(
            caught instanceof IppDecodeError,
            `${name} prefix ${len}: non-IppDecodeError ${String(caught)}`,
          );
          assert.ok(caught.offset >= 0 && caught.offset <= len);
        } else {
          assertDecodedInvariants(decoded, len, null);
        }
      }
    }

    t.diagnostic(`fixture prefixes: total=${totalPrefixes} maxCaseMs=${maxCaseMs.toFixed(3)}`);
  });
});
