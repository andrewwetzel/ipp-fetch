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
  isOutOfBand,
  type IppAttributeInput,
  type IppAttributeSingleInput,
  type IppBinaryInput,
  type IppCollectionInput,
  type IppMessageInput,
  type IppRange,
  type IppRequestInput,
  type IppResolution,
  type IppResponseInput,
  type IppTaggedValue,
  type IppTextWithLanguage,
  type IppUnknownValue,
  type IppUntaggedInput,
  type IppVersion,
} from "./types.ts";

const utf8Encoder = new TextEncoder();
const MAX_INT16_LENGTH = 0x7fff;
const MIN_INT32 = -0x80000000;
const MAX_INT32 = 0x7fffffff;
const MAX_COLLECTION_DEPTH = 32;
const DEFAULT_VERSION: IppVersion = { major: 2, minor: 0 };

class ByteWriter {
  private buf: Uint8Array;
  private view: DataView;
  private pos = 0;

  constructor(initialCapacity = 256) {
    this.buf = new Uint8Array(initialCapacity);
    this.view = new DataView(this.buf.buffer);
  }

  private ensure(extra: number): void {
    const needed = this.pos + extra;
    if (needed <= this.buf.byteLength) return;
    let nextCap = this.buf.byteLength * 2;
    while (nextCap < needed) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(this.buf.buffer);
  }

  writeUint8(value: number): void {
    this.ensure(1);
    this.buf[this.pos++] = value & 0xff;
  }

  writeUint16(value: number): void {
    this.ensure(2);
    this.view.setUint16(this.pos, value, false);
    this.pos += 2;
  }

  writeInt32(value: number): void {
    this.ensure(4);
    this.view.setInt32(this.pos, value, false);
    this.pos += 4;
  }

  writeBytes(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    this.ensure(bytes.byteLength);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.byteLength;
  }

  /** Write a 16-bit byte length, then `text` as UTF-8, straight into the buffer. */
  writeString16(text: string, attrName: string, part: string): void {
    // UTF-8 never takes fewer bytes than the string has UTF-16 units, nor more
    // than three per unit, so this rejects early and reserves enough.
    if (text.length > MAX_INT16_LENGTH) {
      assertLength16(utf8Encoder.encode(text).byteLength, attrName, part);
    }
    this.ensure(2 + text.length * 3);
    const start = this.pos + 2;
    let end = start;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code > 0x7f) {
        end =
          start + utf8Encoder.encodeInto(text, this.buf.subarray(start)).written;
        break;
      }
      this.buf[end++] = code;
    }
    assertLength16(end - start, attrName, part);
    this.view.setUint16(this.pos, end - start, false);
    this.pos = end;
  }

  /** The bytes written so far, then `tail`, in one array of exactly that size. */
  finish(tail?: Uint8Array): Uint8Array {
    const out = new Uint8Array(this.pos + (tail?.byteLength ?? 0));
    out.set(this.buf.subarray(0, this.pos));
    if (tail !== undefined) out.set(tail, this.pos);
    return out;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isStructuralCollectionTag(tag: number): boolean {
  return (
    tag === ValueTag.BegCollection ||
    tag === ValueTag.EndCollection ||
    tag === ValueTag.MemberAttrName
  );
}

function isUnknownValue(value: unknown): value is IppUnknownValue {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    typeof value["tag"] === "number" &&
    value["raw"] instanceof Uint8Array
  );
}

function isTaggedValue(value: unknown): value is IppTaggedValue {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    typeof value["tag"] === "number" &&
    Object.prototype.hasOwnProperty.call(value, "value")
  );
}

function isIppRange(value: unknown): value is IppRange {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    typeof value["min"] === "number" &&
    typeof value["max"] === "number"
  );
}

function isIppResolution(value: unknown): value is IppResolution {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 3 &&
    typeof value["x"] === "number" &&
    typeof value["y"] === "number" &&
    (value["units"] === "dpi" || value["units"] === "dpcm")
  );
}

function isIppTextWithLanguage(value: unknown): value is IppTextWithLanguage {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    typeof value["lang"] === "string" &&
    typeof value["value"] === "string"
  );
}

function assertInt32(value: unknown, attrName: string, part = ""): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < MIN_INT32 ||
    value > MAX_INT32
  ) {
    throw new TypeError(
      `Attribute "${attrName}"${part}: expected 32-bit signed integer`,
    );
  }
  return value;
}

function assertLength16(length: number, attrName: string, part: string): void {
  if (length < 0 || length > MAX_INT16_LENGTH) {
    throw new RangeError(
      `Attribute "${attrName}" ${part}: byte length ${length} exceeds IPP maximum (${MAX_INT16_LENGTH})`,
    );
  }
}

function inferTagFromJsValue(value: unknown, attrName: string): number {
  if (isOutOfBand(value)) return value.tag;
  if (typeof value === "boolean") return ValueTag.Boolean;
  if (typeof value === "number") return ValueTag.Integer;
  if (typeof value === "string") return ValueTag.TextWithoutLanguage;
  if (value instanceof Date) return ValueTag.DateTime;
  if (value instanceof Uint8Array) return ValueTag.OctetString;
  if (isIppResolution(value)) return ValueTag.Resolution;
  if (isIppRange(value)) return ValueTag.RangeOfInteger;
  if (isIppTextWithLanguage(value)) return ValueTag.TextWithLanguage;
  if (isPlainRecord(value)) return ValueTag.BegCollection;
  throw new TypeError(
    `Attribute "${attrName}": unsupported value of type ${typeof value}`,
  );
}

function resolveTagForUntagged(
  attrName: string,
  value: IppUntaggedInput,
  def: AttributeDefinition | undefined,
): number {
  if (isOutOfBand(value)) return value.tag;

  if (def === undefined) {
    return inferTagFromJsValue(value, attrName);
  }
  const registered = def.tag;

  // Allow textWithLanguage / nameWithLanguage on text*, name*, and
  // keyword | name attributes.
  if (
    registered === ValueTag.TextWithoutLanguage &&
    isIppTextWithLanguage(value)
  ) {
    return ValueTag.TextWithLanguage;
  }
  if (
    (registered === ValueTag.NameWithoutLanguage ||
      def.altTags?.includes(ValueTag.NameWithLanguage)) &&
    isIppTextWithLanguage(value)
  ) {
    return ValueTag.NameWithLanguage;
  }
  // Allow rangeOfInteger on integer attributes with union syntax (e.g.
  // number-up-supported, x-dimension, y-dimension).
  if (registered === ValueTag.Integer && isIppRange(value)) {
    return ValueTag.RangeOfInteger;
  }

  return registered;
}

function writeAttributeName(writer: ByteWriter, wireName: string): void {
  writer.writeString16(wireName, wireName, "name");
}

function writeTaggedRecord(
  writer: ByteWriter,
  tag: number,
  attrName: string,
  wireName: string,
  value: unknown,
  depth: number,
  def: AttributeDefinition | undefined,
): void {
  if (!Number.isInteger(tag) || tag < 0x10 || tag > 0xff) {
    throw new RangeError(
      `Attribute "${attrName}": invalid value tag 0x${tag.toString(16)}`,
    );
  }

  if (isOutOfBandTag(tag)) {
    if (value instanceof Uint8Array && value.byteLength !== 0) {
      throw new TypeError(
        `Attribute "${attrName}": out-of-band tag 0x${tag.toString(16)} requires an empty payload`,
      );
    }
    writer.writeUint8(tag);
    writeAttributeName(writer, wireName);
    writer.writeUint16(0);
    return;
  }

  if (tag === ValueTag.EndCollection || tag === ValueTag.MemberAttrName) {
    throw new TypeError(
      `Attribute "${attrName}": structural tag 0x${tag.toString(16)} cannot be encoded directly`,
    );
  }

  if (tag === ValueTag.BegCollection) {
    if (!isPlainRecord(value)) {
      throw new TypeError(
        `Attribute "${attrName}": expected collection object for begCollection`,
      );
    }
    if (depth >= MAX_COLLECTION_DEPTH) {
      throw new RangeError(
        `Attribute "${attrName}": collection nesting exceeds maximum depth (${MAX_COLLECTION_DEPTH})`,
      );
    }
    writer.writeUint8(ValueTag.BegCollection);
    writeAttributeName(writer, wireName);
    writer.writeUint16(0);

    writeCollectionMembers(
      writer,
      value as IppCollectionInput,
      depth + 1,
      def,
    );

    writer.writeUint8(ValueTag.EndCollection);
    writer.writeUint16(0);
    writer.writeUint16(0);
    return;
  }

  if (tag === ValueTag.Integer || tag === ValueTag.Enum) {
    const n = assertInt32(value, attrName);
    writer.writeUint8(tag);
    writeAttributeName(writer, wireName);
    writer.writeUint16(4);
    writer.writeInt32(n);
    return;
  }

  if (tag === ValueTag.Boolean) {
    if (typeof value !== "boolean") {
      throw new TypeError(`Attribute "${attrName}": expected boolean`);
    }
    writer.writeUint8(ValueTag.Boolean);
    writeAttributeName(writer, wireName);
    writer.writeUint16(1);
    writer.writeUint8(value ? 1 : 0);
    return;
  }

  if (tag === ValueTag.OctetString) {
    if (!(value instanceof Uint8Array)) {
      throw new TypeError(
        `Attribute "${attrName}": expected Uint8Array for octetString`,
      );
    }
    assertLength16(value.byteLength, attrName, "value");
    writer.writeUint8(ValueTag.OctetString);
    writeAttributeName(writer, wireName);
    writer.writeUint16(value.byteLength);
    writer.writeBytes(value);
    return;
  }

  if (tag === ValueTag.DateTime) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new TypeError(`Attribute "${attrName}": expected valid Date`);
    }
    const year = value.getUTCFullYear();
    if (year < 0 || year > 0xffff) {
      throw new RangeError(
        `Attribute "${attrName}": Date year ${year} out of RFC 2579 range (0..65535)`,
      );
    }
    writer.writeUint8(ValueTag.DateTime);
    writeAttributeName(writer, wireName);
    writer.writeUint16(11);
    writer.writeUint16(year);
    writer.writeUint8(value.getUTCMonth() + 1); // RFC 2579 month is 1..12
    writer.writeUint8(value.getUTCDate());
    writer.writeUint8(value.getUTCHours());
    writer.writeUint8(value.getUTCMinutes());
    writer.writeUint8(value.getUTCSeconds());
    writer.writeUint8(Math.floor(value.getUTCMilliseconds() / 100));
    writer.writeUint8(0x2b); // '+' UTC offset
    writer.writeUint8(0);
    writer.writeUint8(0);
    return;
  }

  if (tag === ValueTag.Resolution) {
    if (!isIppResolution(value)) {
      throw new TypeError(
        `Attribute "${attrName}": expected resolution { x, y, units: "dpi" | "dpcm" }`,
      );
    }
    const x = assertInt32(value.x, attrName, ".x");
    const y = assertInt32(value.y, attrName, ".y");
    if (x <= 0 || y <= 0) {
      throw new RangeError(
        `Attribute "${attrName}": resolution x and y must be positive integers`,
      );
    }
    const unitCode = value.units === "dpi" ? 3 : 4;
    writer.writeUint8(ValueTag.Resolution);
    writeAttributeName(writer, wireName);
    writer.writeUint16(9);
    writer.writeInt32(x);
    writer.writeInt32(y);
    writer.writeUint8(unitCode);
    return;
  }

  if (tag === ValueTag.RangeOfInteger) {
    if (!isIppRange(value)) {
      throw new TypeError(
        `Attribute "${attrName}": expected rangeOfInteger { min, max }`,
      );
    }
    const min = assertInt32(value.min, attrName, ".min");
    const max = assertInt32(value.max, attrName, ".max");
    writer.writeUint8(ValueTag.RangeOfInteger);
    writeAttributeName(writer, wireName);
    writer.writeUint16(8);
    writer.writeInt32(min);
    writer.writeInt32(max);
    return;
  }

  if (
    tag === ValueTag.TextWithLanguage ||
    tag === ValueTag.NameWithLanguage
  ) {
    if (!isIppTextWithLanguage(value)) {
      throw new TypeError(
        `Attribute "${attrName}": expected { lang, value } for withLanguage syntax`,
      );
    }
    const langBytes = utf8Encoder.encode(value.lang);
    const textBytes = utf8Encoder.encode(value.value);
    const totalLen = 2 + langBytes.byteLength + 2 + textBytes.byteLength;
    assertLength16(totalLen, attrName, "value");
    writer.writeUint8(tag);
    writeAttributeName(writer, wireName);
    writer.writeUint16(totalLen);
    writer.writeUint16(langBytes.byteLength);
    writer.writeBytes(langBytes);
    writer.writeUint16(textBytes.byteLength);
    writer.writeBytes(textBytes);
    return;
  }

  if (isCharacterStringTag(tag)) {
    if (typeof value !== "string") {
      throw new TypeError(
        `Attribute "${attrName}": expected string for tag 0x${tag.toString(16)}`,
      );
    }
    writer.writeUint8(tag);
    writeAttributeName(writer, wireName);
    writer.writeString16(value, attrName, "value");
    return;
  }

  // Unknown/custom value tag: require Uint8Array raw payload.
  if (value instanceof Uint8Array) {
    assertLength16(value.byteLength, attrName, "value");
    writer.writeUint8(tag);
    writeAttributeName(writer, wireName);
    writer.writeUint16(value.byteLength);
    writer.writeBytes(value);
    return;
  }

  throw new TypeError(
    `Attribute "${attrName}": custom tag 0x${tag.toString(16)} requires a Uint8Array value`,
  );
}

function writeSingleInput(
  writer: ByteWriter,
  attrName: string,
  wireName: string,
  input: IppAttributeSingleInput,
  depth: number,
  parentDef: AttributeDefinition | undefined,
): void {
  const def = resolveAttribute(attrName, parentDef, depth > 0);
  // Out-of-band values (IPP_* / outOfBand()) and raw { tag, raw } values
  // (including decoder fallbacks) take precedence over the registry so those
  // values round-trip even under registered collection names. Note that a
  // decoded range, resolution, or withLanguage value under a registered
  // collection name re-encodes as a collection, and a bare scalar there throws.
  // For attribute names registered as collections, the registry otherwise wins
  // over structural shape detection so members named min/max, lang/value,
  // x/y/units, or tag/value still encode as a collection (while explicit
  // { tag: BegCollection, value } wrappers unwrap and require a plain object).
  // For unknown attribute names, plain objects matching { tag, raw },
  // { tag, value }, { min, max }, { x, y, units }, or { lang, value } are
  // treated as those typed shapes; wrap them in
  // { tag: ValueTag.BegCollection, value } to encode a collection with those
  // exact member names.
  if (isOutOfBand(input)) {
    writeTaggedRecord(writer, input.tag, attrName, wireName, input, depth, def);
    return;
  }

  if (isUnknownValue(input)) {
    assertLength16(input.raw.byteLength, attrName, "raw value");
    if (!Number.isInteger(input.tag) || input.tag < 0x10 || input.tag > 0xff) {
      throw new RangeError(
        `Attribute "${attrName}": invalid unknown tag 0x${input.tag.toString(16)}`,
      );
    }
    if (isStructuralCollectionTag(input.tag)) {
      throw new TypeError(
        `Attribute "${attrName}": structural tag 0x${input.tag.toString(16)} cannot be encoded as raw bytes`,
      );
    }
    if (isOutOfBandTag(input.tag) && input.raw.byteLength !== 0) {
      throw new TypeError(
        `Attribute "${attrName}": out-of-band tag 0x${input.tag.toString(16)} requires an empty raw payload`,
      );
    }
    writer.writeUint8(input.tag);
    writeAttributeName(writer, wireName);
    writer.writeUint16(input.raw.byteLength);
    writer.writeBytes(input.raw);
    return;
  }

  if (def?.tag === ValueTag.BegCollection) {
    if (
      isTaggedValue(input) &&
      Number.isInteger(input.tag) &&
      input.tag >= 0x10 &&
      input.tag <= 0xff
    ) {
      writeTaggedRecord(
        writer,
        input.tag,
        attrName,
        wireName,
        input.value,
        depth,
        def,
      );
      return;
    }
    writeTaggedRecord(
      writer,
      ValueTag.BegCollection,
      attrName,
      wireName,
      input,
      depth,
      def,
    );
    return;
  }

  if (isTaggedValue(input)) {
    writeTaggedRecord(
      writer,
      input.tag,
      attrName,
      wireName,
      input.value,
      depth,
      def,
    );
    return;
  }

  const tag = resolveTagForUntagged(attrName, input, def);
  writeTaggedRecord(writer, tag, attrName, wireName, input, depth, def);
}

function writeCollectionMembers(
  writer: ByteWriter,
  collection: IppCollectionInput,
  depth: number,
  parentDef: AttributeDefinition | undefined,
): void {
  for (const [memberName, memberInput] of Object.entries(collection)) {
    if (memberInput === undefined) continue;
    if (memberName.length === 0) {
      throw new RangeError("Collection member attribute name cannot be empty");
    }
    const values = normalizeAttributeValues(memberName, memberInput);

    // RFC 8010 §3.7: memberAttrName carries name-length = 0 and the member name
    // as its value, followed by one or more value records with name-length = 0.
    writer.writeUint8(ValueTag.MemberAttrName);
    writer.writeUint16(0);
    writer.writeString16(memberName, memberName, "name");

    for (const val of values) {
      writeSingleInput(writer, memberName, "", val, depth, parentDef);
    }
  }
}

/** Text is written as UTF-8, so the message mustn't say it is anything else. */
function assertUtf8Charset(input: IppAttributeSingleInput): void {
  const charset = isTaggedValue(input) ? input.value : input;
  if (typeof charset === "string" && !isUtf8Charset(charset)) {
    throw new RangeError(
      `Attribute "attributes-charset": text is always written as UTF-8, so expected "utf-8", got "${charset}"`,
    );
  }
}

function normalizeAttributeValues(
  name: string,
  input: IppAttributeInput,
): readonly IppAttributeSingleInput[] {
  if (Array.isArray(input)) {
    if (input.length === 0) {
      throw new TypeError(
        `Attribute "${name}": value array cannot be empty (use IPP_NO_VALUE for no-value)`,
      );
    }
    return input;
  }
  return [input as IppAttributeSingleInput];
}

function normalizeData(data: unknown): Uint8Array | undefined {
  if (data === undefined) return undefined;
  return toUint8Array(data, "IPP message data");
}

function encodeMessage(
  version: IppVersion,
  code: number,
  requestId: number,
  groups: readonly { readonly tag: number; readonly attributes: Record<string, IppAttributeInput | undefined> }[],
  data: IppBinaryInput | undefined,
): Uint8Array {
  const payload = normalizeData(data);
  if (
    !Number.isInteger(version.major) ||
    version.major < 0 ||
    version.major > 127 ||
    !Number.isInteger(version.minor) ||
    version.minor < 0 ||
    version.minor > 127
  ) {
    throw new RangeError(
      `Invalid IPP version ${version.major}.${version.minor}`,
    );
  }
  if (!Number.isInteger(code) || code < 0 || code > 0xffff) {
    throw new RangeError(`Invalid IPP operation/status code ${code}`);
  }
  if (
    !Number.isInteger(requestId) ||
    requestId < MIN_INT32 ||
    requestId > MAX_INT32
  ) {
    throw new TypeError("requestId: expected 32-bit signed integer");
  }

  const writer = new ByteWriter();
  writer.writeUint8(version.major);
  writer.writeUint8(version.minor);
  writer.writeUint16(code);
  writer.writeInt32(requestId);

  for (const group of groups) {
    if (
      !isDelimiterTag(group.tag) ||
      group.tag === DelimiterTag.EndOfAttributes
    ) {
      throw new RangeError(
        `Invalid attribute group delimiter tag 0x${group.tag.toString(16)}`,
      );
    }
    writer.writeUint8(group.tag);

    for (const [attrName, attrInput] of Object.entries(group.attributes)) {
      if (attrInput === undefined) continue;
      if (attrName.length === 0) {
        throw new RangeError("Attribute name cannot be empty");
      }
      const values = normalizeAttributeValues(attrName, attrInput);
      if (attrName === "attributes-charset" && group === groups[0]) {
        values.forEach(assertUtf8Charset);
      }
      for (let i = 0; i < values.length; i++) {
        const val = values[i]!;
        writeSingleInput(
          writer,
          attrName,
          i === 0 ? attrName : "",
          val,
          0,
          undefined,
        );
      }
    }
  }

  writer.writeUint8(DelimiterTag.EndOfAttributes);
  return writer.finish(payload);
}

/**
 * Encode an IPP request. Text is always written as UTF-8, which every printer
 * must accept (RFC 8011 §4.1.4.1), so any `attributes-charset` but `utf-8` or its
 * subset `us-ascii` throws.
 */
export function encodeRequest(request: IppRequestInput): Uint8Array {
  const requestId = request.requestId ?? 1;
  if (
    !Number.isInteger(requestId) ||
    requestId < 1 ||
    requestId > MAX_INT32
  ) {
    throw new RangeError(
      `Invalid IPP requestId ${requestId}: expected integer in 1..${MAX_INT32}`,
    );
  }
  return encodeMessage(
    request.version ?? DEFAULT_VERSION,
    request.operation,
    requestId,
    request.groups,
    request.data,
  );
}

/**
 * Encode an IPP response. As in a request, text is always written as UTF-8: to
 * encode one that was decoded from another charset, set `attributes-charset` to
 * `utf-8` first.
 */
export function encodeResponse(response: IppResponseInput): Uint8Array {
  return encodeMessage(
    response.version ?? DEFAULT_VERSION,
    response.statusCode,
    response.requestId ?? 1,
    response.groups,
    response.data,
  );
}

export function encode(message: IppMessageInput): Uint8Array {
  if ("operation" in message) {
    return encodeRequest(message);
  }
  return encodeResponse(message);
}
