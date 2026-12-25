/**
 * IPP/2.0 delimiter and value tags per RFC 8010 §3.5 and IANA IPP Registry.
 */

export const DelimiterTag = {
  OperationAttributes: 0x01,
  JobAttributes: 0x02,
  EndOfAttributes: 0x03,
  PrinterAttributes: 0x04,
  UnsupportedAttributes: 0x05,
  SubscriptionAttributes: 0x06,
  EventNotificationAttributes: 0x07,
  ResourceAttributes: 0x08,
  DocumentAttributes: 0x09,
  SystemAttributes: 0x0a,
} as const;

export type DelimiterTag = (typeof DelimiterTag)[keyof typeof DelimiterTag];

export const ValueTag = {
  // Out-of-band value tags (RFC 8010 §3.5.2, RFC 3380)
  Unsupported: 0x10,
  Default: 0x11,
  Unknown: 0x12,
  NoValue: 0x13,
  NotSettable: 0x15,
  DeleteAttribute: 0x16,
  AdminDefine: 0x17,

  // Integer value tags
  Integer: 0x21,
  Boolean: 0x22,
  Enum: 0x23,

  // OctetString and structured value tags
  OctetString: 0x30,
  DateTime: 0x31,
  Resolution: 0x32,
  RangeOfInteger: 0x33,
  BegCollection: 0x34,
  TextWithLanguage: 0x35,
  NameWithLanguage: 0x36,
  EndCollection: 0x37,

  // Character-string value tags
  TextWithoutLanguage: 0x41,
  NameWithoutLanguage: 0x42,
  Keyword: 0x44,
  Uri: 0x45,
  UriScheme: 0x46,
  Charset: 0x47,
  NaturalLanguage: 0x48,
  MimeMediaType: 0x49,
  MemberAttrName: 0x4a,

  // Extension value tag marker (RFC 8010 §3.5.2)
  Extension: 0x7f,
} as const;

export type ValueTag = (typeof ValueTag)[keyof typeof ValueTag];

export type OutOfBandTag =
  | typeof ValueTag.Unsupported
  | typeof ValueTag.Default
  | typeof ValueTag.Unknown
  | typeof ValueTag.NoValue
  | typeof ValueTag.NotSettable
  | typeof ValueTag.DeleteAttribute
  | typeof ValueTag.AdminDefine;

export type OutOfBandName =
  | "unsupported"
  | "default"
  | "unknown"
  | "no-value"
  | "not-settable"
  | "delete-attribute"
  | "admin-define";

export const OUT_OF_BAND_NAMES: Readonly<Record<OutOfBandTag, OutOfBandName>> =
  {
    [ValueTag.Unsupported]: "unsupported",
    [ValueTag.Default]: "default",
    [ValueTag.Unknown]: "unknown",
    [ValueTag.NoValue]: "no-value",
    [ValueTag.NotSettable]: "not-settable",
    [ValueTag.DeleteAttribute]: "delete-attribute",
    [ValueTag.AdminDefine]: "admin-define",
  };

const DELIMITER_TAG_NAMES: Readonly<Record<number, string>> = {
  [DelimiterTag.OperationAttributes]: "operation-attributes-tag",
  [DelimiterTag.JobAttributes]: "job-attributes-tag",
  [DelimiterTag.EndOfAttributes]: "end-of-attributes-tag",
  [DelimiterTag.PrinterAttributes]: "printer-attributes-tag",
  [DelimiterTag.UnsupportedAttributes]: "unsupported-attributes-tag",
  [DelimiterTag.SubscriptionAttributes]: "subscription-attributes-tag",
  [DelimiterTag.EventNotificationAttributes]:
    "event-notification-attributes-tag",
  [DelimiterTag.ResourceAttributes]: "resource-attributes-tag",
  [DelimiterTag.DocumentAttributes]: "document-attributes-tag",
  [DelimiterTag.SystemAttributes]: "system-attributes-tag",
};

const VALUE_TAG_NAMES: Readonly<Record<number, string>> = {
  [ValueTag.Unsupported]: "unsupported",
  [ValueTag.Default]: "default",
  [ValueTag.Unknown]: "unknown",
  [ValueTag.NoValue]: "no-value",
  [ValueTag.NotSettable]: "not-settable",
  [ValueTag.DeleteAttribute]: "delete-attribute",
  [ValueTag.AdminDefine]: "admin-define",
  [ValueTag.Integer]: "integer",
  [ValueTag.Boolean]: "boolean",
  [ValueTag.Enum]: "enum",
  [ValueTag.OctetString]: "octetString",
  [ValueTag.DateTime]: "dateTime",
  [ValueTag.Resolution]: "resolution",
  [ValueTag.RangeOfInteger]: "rangeOfInteger",
  [ValueTag.BegCollection]: "begCollection",
  [ValueTag.TextWithLanguage]: "textWithLanguage",
  [ValueTag.NameWithLanguage]: "nameWithLanguage",
  [ValueTag.EndCollection]: "endCollection",
  [ValueTag.TextWithoutLanguage]: "textWithoutLanguage",
  [ValueTag.NameWithoutLanguage]: "nameWithoutLanguage",
  [ValueTag.Keyword]: "keyword",
  [ValueTag.Uri]: "uri",
  [ValueTag.UriScheme]: "uriScheme",
  [ValueTag.Charset]: "charset",
  [ValueTag.NaturalLanguage]: "naturalLanguage",
  [ValueTag.MimeMediaType]: "mimeMediaType",
  [ValueTag.MemberAttrName]: "memberAttrName",
  [ValueTag.Extension]: "extension",
};

/** Charsets whose text the codec reads and writes as UTF-8. ASCII is a subset. */
export function isUtf8Charset(charset: string): boolean {
  return /^(utf-8|us-ascii)$/i.test(charset);
}

export function isDelimiterTag(tag: number): boolean {
  return Number.isInteger(tag) && tag >= 0x01 && tag <= 0x0f;
}

export function isOutOfBandTag(tag: number): tag is OutOfBandTag {
  return Object.prototype.hasOwnProperty.call(OUT_OF_BAND_NAMES, tag);
}

export function isCharacterStringTag(tag: number): boolean {
  return (
    tag === ValueTag.TextWithoutLanguage ||
    tag === ValueTag.NameWithoutLanguage ||
    tag === ValueTag.Keyword ||
    tag === ValueTag.Uri ||
    tag === ValueTag.UriScheme ||
    tag === ValueTag.Charset ||
    tag === ValueTag.NaturalLanguage ||
    tag === ValueTag.MimeMediaType
  );
}

export function tagName(tag: number): string | undefined {
  return DELIMITER_TAG_NAMES[tag] ?? VALUE_TAG_NAMES[tag];
}
