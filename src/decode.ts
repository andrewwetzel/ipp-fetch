import { resolveAttribute, type AttributeDefinition } from "./attributes.ts";
import { toUint8Array } from "./binary.ts";
import {
  DelimiterTag,
  ValueTag,
  isCharacterStringTag,
  isDelimiterTag,
  isOutOfBandTag,
  isUtf8Charset,
} from "./tags.ts";
import {
  IppDecodeError,
  outOfBand,
  type IppBinaryInput,
  type IppDecodedAttributes,
  type IppDecodedCollection,
  type IppDecodedGroup,
  type IppDecodedMessage,
  type IppDecodedRequest,
  type IppDecodedResponse,
  type IppDecodedTaggedValue,
  type IppDecodedValue,
} from "./types.ts";

const utf8Decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const MAX_COLLECTION_DEPTH = 32;

interface Cursor {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  offset: number;
  /** Reads text and name values, which use the message's `attributes-charset`. */
  text: TextDecoder;
}

/** The decoder for an `attributes-charset` value, or UTF-8 for one we can't read. */
function charsetDecoder(charset: string): TextDecoder {
  // Some printers say us-ascii but send UTF-8.
  if (isUtf8Charset(charset)) return utf8Decoder;
  try {
    return new TextDecoder(charset, { ignoreBOM: true });
  } catch {
    return utf8Decoder;
  }
}

function appendAttr(
  target: Record<string, IppDecodedValue[]>,
  name: string,
  value: IppDecodedValue,
): void {
  const existing = Object.prototype.hasOwnProperty.call(target, name)
    ? target[name]
    : undefined;
  if (existing !== undefined) {
    existing.push(value);
  } else if (name === "__proto__") {
    Object.defineProperty(target, name, {
      value: [value],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    target[name] = [value];
  }
}

function readLength16(cursor: Cursor, label: string): number {
  if (cursor.offset + 2 > cursor.bytes.byteLength) {
    throw new IppDecodeError(`Truncated ${label} length`, cursor.offset);
  }
  const length = cursor.view.getInt16(cursor.offset, false);
  if (length < 0) {
    throw new IppDecodeError(
      `Invalid negative ${label} length (${length})`,
      cursor.offset,
    );
  }
  cursor.offset += 2;
  return length;
}

function readSlice(cursor: Cursor, length: number, label: string): Uint8Array {
  if (cursor.offset + length > cursor.bytes.byteLength) {
    throw new IppDecodeError(
      `Truncated ${label}: expected ${length} bytes`,
      cursor.offset,
    );
  }
  const start = cursor.offset;
  cursor.offset += length;
  return cursor.bytes.subarray(start, start + length);
}

function decodeDateTime(
  view: DataView,
  valueBytes: Uint8Array,
  valueStart: number,
): Date | { readonly tag: number; readonly raw: Uint8Array } {
  if (valueBytes.byteLength !== 11) {
    return { tag: ValueTag.DateTime, raw: valueBytes.slice() };
  }
  const year = view.getUint16(valueStart, false);
  const month = valueBytes[2]!;
  const day = valueBytes[3]!;
  const hour = valueBytes[4]!;
  const minute = valueBytes[5]!;
  const second = valueBytes[6]!;
  const deciSecond = valueBytes[7]!;
  const direction = valueBytes[8]!;
  const tzHour = valueBytes[9]!;
  const tzMinute = valueBytes[10]!;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 60 ||
    deciSecond > 9 ||
    (direction !== 0x2b && direction !== 0x2d) ||
    tzHour > 23 ||
    tzMinute > 59
  ) {
    return { tag: ValueTag.DateTime, raw: valueBytes.slice() };
  }

  // Verify the calendar date did not roll over (e.g. 2026-02-30 -> 2026-03-02)
  // before building the full timestamp (keeping valid leap second 60 intact).
  const calCheck = new Date(0);
  calCheck.setUTCFullYear(year, month - 1, day);
  if (
    calCheck.getUTCFullYear() !== year ||
    calCheck.getUTCMonth() !== month - 1 ||
    calCheck.getUTCDate() !== day
  ) {
    return { tag: ValueTag.DateTime, raw: valueBytes.slice() };
  }

  // Build the instant from the checked date itself so years 0..99 do not go
  // through Date.UTC's 1900..1999 mapping (where 1900 is not a leap year).
  calCheck.setUTCHours(hour, minute, second, deciSecond * 100);
  const localAsUtcMs = calCheck.getTime();

  // Local time = UTC + offset, so UTC = local - offset.
  const sign = direction === 0x2b ? 1 : -1;
  const offsetMinutes = sign * (tzHour * 60 + tzMinute);
  return new Date(localAsUtcMs - offsetMinutes * 60_000);
}

function decodeCollection(
  cursor: Cursor,
  startOffset: number,
  depth: number,
  parentDef: AttributeDefinition | undefined,
): IppDecodedCollection {
  if (depth >= MAX_COLLECTION_DEPTH) {
    throw new IppDecodeError(
      `Collection nesting exceeds maximum depth (${MAX_COLLECTION_DEPTH})`,
      startOffset,
    );
  }

  const members: Record<string, IppDecodedValue[]> = {};
  let currentMemberName: string | null = null;
  let currentMemberHasValue = false;

  while (cursor.offset < cursor.bytes.byteLength) {
    const tagOffset = cursor.offset;
    const tag = cursor.bytes[cursor.offset++]!;

    if (tag === 0x00 || isDelimiterTag(tag)) {
      throw new IppDecodeError(
        `Unexpected delimiter tag 0x${tag.toString(16)} inside collection`,
        tagOffset,
      );
    }

    const nameLength = readLength16(cursor, "collection record name");
    if (nameLength !== 0) {
      throw new IppDecodeError(
        `Expected zero name-length inside collection, got ${nameLength}`,
        tagOffset + 1,
      );
    }

    const valueLength = readLength16(cursor, "collection record value");
    const valueStart = cursor.offset;
    const valueBytes = readSlice(cursor, valueLength, "collection record value");

    if (tag === ValueTag.EndCollection) {
      if (valueLength !== 0) {
        throw new IppDecodeError(
          `endCollection must have zero-length value, got ${valueLength}`,
          valueStart,
        );
      }
      if (currentMemberName !== null && !currentMemberHasValue) {
        throw new IppDecodeError(
          `Collection member "${currentMemberName}" has no value before endCollection`,
          tagOffset,
        );
      }
      return members;
    }

    if (tag === ValueTag.MemberAttrName) {
      if (currentMemberName !== null && !currentMemberHasValue) {
        throw new IppDecodeError(
          `Collection member "${currentMemberName}" has no value before next memberAttrName`,
          tagOffset,
        );
      }
      if (valueLength === 0) {
        throw new IppDecodeError(
          "Empty memberAttrName inside collection",
          valueStart,
        );
      }
      currentMemberName = utf8Decoder.decode(valueBytes);
      currentMemberHasValue = false;
      continue;
    }

    if (currentMemberName === null) {
      throw new IppDecodeError(
        `Unexpected member value tag 0x${tag.toString(16)} before memberAttrName`,
        tagOffset,
      );
    }

    const decoded = decodeValue(
      cursor,
      currentMemberName,
      tag,
      tagOffset,
      valueBytes,
      valueStart,
      depth + 1,
      parentDef,
    );
    appendAttr(members, currentMemberName, decoded);
    currentMemberHasValue = true;
  }

  throw new IppDecodeError(
    "Unterminated collection: unexpected end of input",
    cursor.offset,
  );
}

function matchesRegisteredTag(
  def: AttributeDefinition,
  wireTag: number,
): boolean {
  if (wireTag === def.tag) return true;
  if (def.altTags !== undefined && def.altTags.includes(wireTag as ValueTag)) {
    return true;
  }
  if (
    def.tag === ValueTag.TextWithoutLanguage &&
    wireTag === ValueTag.TextWithLanguage
  ) {
    return true;
  }
  if (
    def.tag === ValueTag.NameWithoutLanguage &&
    wireTag === ValueTag.NameWithLanguage
  ) {
    return true;
  }
  if (
    def.tag === ValueTag.Integer &&
    wireTag === ValueTag.RangeOfInteger
  ) {
    return true;
  }
  return false;
}

function maybeTag(
  def: AttributeDefinition | undefined,
  tag: number,
  value: IppDecodedTaggedValue["value"],
): IppDecodedValue {
  if (def === undefined || matchesRegisteredTag(def, tag)) {
    return value;
  }
  return { tag, value };
}

function decodeValue(
  cursor: Cursor,
  attrName: string,
  tag: number,
  tagOffset: number,
  valueBytes: Uint8Array,
  valueStart: number,
  depth: number,
  parentDef: AttributeDefinition | undefined,
): IppDecodedValue {
  if (isOutOfBandTag(tag)) {
    // Real printers occasionally attach stray payload bytes to out-of-band tags;
    // ignore them as CUPS does rather than rejecting the message.
    return outOfBand(tag);
  }

  const def = resolveAttribute(attrName, parentDef, depth > 0);

  if (tag === ValueTag.Integer || tag === ValueTag.Enum) {
    if (valueBytes.byteLength !== 4) {
      return { tag, raw: valueBytes.slice() };
    }
    return maybeTag(def, tag, cursor.view.getInt32(valueStart, false));
  }

  if (tag === ValueTag.Boolean) {
    if (valueBytes.byteLength !== 1) {
      return { tag, raw: valueBytes.slice() };
    }
    const flag = valueBytes[0]!;
    if (flag !== 0 && flag !== 1) {
      return { tag, raw: valueBytes.slice() };
    }
    return maybeTag(def, tag, flag === 1);
  }

  if (tag === ValueTag.OctetString) {
    return maybeTag(def, tag, valueBytes.slice());
  }

  if (tag === ValueTag.DateTime) {
    const dt = decodeDateTime(cursor.view, valueBytes, valueStart);
    return dt instanceof Date ? maybeTag(def, tag, dt) : dt;
  }

  if (tag === ValueTag.Resolution) {
    if (valueBytes.byteLength !== 9) {
      return { tag, raw: valueBytes.slice() };
    }
    const x = cursor.view.getInt32(valueStart, false);
    const y = cursor.view.getInt32(valueStart + 4, false);
    const unitCode = valueBytes[8]!;
    if (x <= 0 || y <= 0 || (unitCode !== 3 && unitCode !== 4)) {
      return { tag, raw: valueBytes.slice() };
    }
    return maybeTag(def, tag, {
      x,
      y,
      units: unitCode === 3 ? "dpi" : "dpcm",
    });
  }

  if (tag === ValueTag.RangeOfInteger) {
    if (valueBytes.byteLength !== 8) {
      return { tag, raw: valueBytes.slice() };
    }
    const min = cursor.view.getInt32(valueStart, false);
    const max = cursor.view.getInt32(valueStart + 4, false);
    return maybeTag(def, tag, { min, max });
  }

  if (tag === ValueTag.BegCollection) {
    if (valueBytes.byteLength !== 0) {
      throw new IppDecodeError(
        `begCollection must have zero-length value, got ${valueBytes.byteLength}`,
        valueStart,
      );
    }
    return maybeTag(def, tag, decodeCollection(cursor, tagOffset, depth, def));
  }

  if (
    tag === ValueTag.TextWithLanguage ||
    tag === ValueTag.NameWithLanguage
  ) {
    if (valueBytes.byteLength < 4) {
      return { tag, raw: valueBytes.slice() };
    }
    const langLength = cursor.view.getInt16(valueStart, false);
    if (langLength < 0 || 2 + langLength + 2 > valueBytes.byteLength) {
      return { tag, raw: valueBytes.slice() };
    }
    const lang = utf8Decoder.decode(valueBytes.subarray(2, 2 + langLength));
    const textLenOffset = 2 + langLength;
    const textLength = cursor.view.getInt16(valueStart + textLenOffset, false);
    if (
      textLength < 0 ||
      textLenOffset + 2 + textLength !== valueBytes.byteLength
    ) {
      return { tag, raw: valueBytes.slice() };
    }
    const value = cursor.text.decode(
      valueBytes.subarray(textLenOffset + 2, textLenOffset + 2 + textLength),
    );
    return maybeTag(def, tag, { lang, value });
  }

  if (isCharacterStringTag(tag)) {
    const localized =
      tag === ValueTag.TextWithoutLanguage ||
      tag === ValueTag.NameWithoutLanguage;
    return maybeTag(
      def,
      tag,
      (localized ? cursor.text : utf8Decoder).decode(valueBytes),
    );
  }

  // Unknown value tag code: preserve tag and raw bytes verbatim.
  return { tag, raw: valueBytes.slice() };
}

/**
 * Decode an IPP/2.0 binary message (request or response).
 *
 * Shape choices:
 * - Every decoded attribute (and every collection member) is always an array
 *   of values, whether the message had one value or many.
 * - Attribute groups are returned in wire order in `groups`, and `getGroups()`
 *   always returns an array of matching groups (never an object for 1 group).
 * - A malformed value of a known syntax decodes as `{ tag, raw }` without
 *   throwing, and any payload bytes on out-of-band tags are dropped.
 * - Text and name values are read in the message's `attributes-charset`.
 * - When a registered attribute arrives with a wire tag outside its registered
 *   syntax, `decode` preserves the wire tag as `{ tag, value }` so re-encoding
 *   keeps it intact. Values matching the registered syntax decode as plain JS
 *   values and re-encode by the registry: in particular, a
 *   `nameWithoutLanguage` (0x42) value under a `keyword | name` attribute
 *   decodes as a plain `string` and re-encodes as `keyword` (0x44) (whereas
 *   `nameWithLanguage` decodes as `{ lang, value }` and re-encodes as
 *   `nameWithLanguage`), and unregistered attributes re-encode by JS type.
 */
export function decode(input: IppBinaryInput): IppDecodedMessage {
  const bytes = toUint8Array(input, "IPP message input");
  if (bytes.byteLength < 8) {
    throw new IppDecodeError(
      `Truncated IPP header: expected at least 8 bytes, got ${bytes.byteLength}`,
      bytes.byteLength,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = view.getInt8(0);
  if (major < 0) {
    throw new IppDecodeError(`Invalid negative IPP major version (${major})`, 0);
  }
  const minor = view.getInt8(1);
  if (minor < 0) {
    throw new IppDecodeError(`Invalid negative IPP minor version (${minor})`, 1);
  }
  const code = view.getUint16(2, false);
  const requestId = view.getInt32(4, false);

  const cursor: Cursor = { bytes, view, offset: 8, text: utf8Decoder };
  const groups: IppDecodedGroup[] = [];
  let currentAttrs: Record<string, IppDecodedValue[]> | null = null;
  let lastAttrName: string | null = null;
  let foundEnd = false;

  while (cursor.offset < bytes.byteLength) {
    const tagOffset = cursor.offset;
    const tag = bytes[cursor.offset++]!;

    if (tag === 0x00) {
      throw new IppDecodeError("Invalid reserved tag 0x00", tagOffset);
    }

    if (tag === DelimiterTag.EndOfAttributes) {
      foundEnd = true;
      break;
    }

    if (isDelimiterTag(tag)) {
      currentAttrs = {};
      groups.push({ tag, attributes: currentAttrs });
      lastAttrName = null;
      continue;
    }

    if (currentAttrs === null) {
      throw new IppDecodeError(
        `Expected attribute group delimiter tag before value tag 0x${tag.toString(16)}`,
        tagOffset,
      );
    }

    if (tag === ValueTag.EndCollection) {
      throw new IppDecodeError(
        "Unexpected endCollection tag outside of a collection",
        tagOffset,
      );
    }
    if (tag === ValueTag.MemberAttrName) {
      throw new IppDecodeError(
        "Unexpected memberAttrName tag outside of a collection",
        tagOffset,
      );
    }

    const nameLength = readLength16(cursor, "attribute name");
    const nameBytes = readSlice(cursor, nameLength, "attribute name");

    let attrName: string;
    if (nameLength === 0) {
      if (lastAttrName === null) {
        throw new IppDecodeError(
          "Additional attribute value has no preceding attribute",
          tagOffset,
        );
      }
      attrName = lastAttrName;
    } else {
      attrName = utf8Decoder.decode(nameBytes);
      lastAttrName = attrName;
    }

    const valueLength = readLength16(cursor, "attribute value");
    const valueStart = cursor.offset;
    const valueBytes = readSlice(cursor, valueLength, "attribute value");

    const decoded = decodeValue(
      cursor,
      attrName,
      tag,
      tagOffset,
      valueBytes,
      valueStart,
      0,
      undefined,
    );
    appendAttr(currentAttrs, attrName, decoded);
    if (
      attrName === "attributes-charset" &&
      groups.length === 1 &&
      typeof decoded === "string"
    ) {
      cursor.text = charsetDecoder(decoded);
    }
  }

  if (!foundEnd) {
    throw new IppDecodeError(
      "Unexpected end of input before end-of-attributes tag",
      cursor.offset,
    );
  }

  const data = bytes.slice(cursor.offset);
  return {
    version: { major, minor },
    code,
    requestId,
    groups,
    data,
  };
}

export function decodeResponse(input: IppBinaryInput): IppDecodedResponse {
  const msg = decode(input);
  return {
    version: msg.version,
    statusCode: msg.code,
    requestId: msg.requestId,
    groups: msg.groups,
    data: msg.data,
  };
}

export function decodeRequest(input: IppBinaryInput): IppDecodedRequest {
  const msg = decode(input);
  return {
    version: msg.version,
    operation: msg.code,
    requestId: msg.requestId,
    groups: msg.groups,
    data: msg.data,
  };
}

/**
 * Return all attribute groups matching `tag`, always as an array (0, 1, or N).
 */
export function getGroups(
  message: { readonly groups: readonly IppDecodedGroup[] },
  tag: number,
): IppDecodedAttributes[] {
  const out: IppDecodedAttributes[] = [];
  for (const group of message.groups) {
    if (group.tag === tag) {
      out.push(group.attributes);
    }
  }
  return out;
}
