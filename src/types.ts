import {
  OUT_OF_BAND_NAMES,
  ValueTag,
  isOutOfBandTag,
  type OutOfBandName,
  type OutOfBandTag,
} from "./tags.ts";

/**
 * Decoded value and group shape contract:
 * - Every decoded attribute (top-level or collection member) is ALWAYS an array
 *   of values (`IppDecodedValue[]`), whether the wire message held one value or
 *   many (`1setOf`). Callers never need `Array.isArray` branching.
 * - Attribute groups stay in wire order in `groups: readonly IppDecodedGroup[]`,
 *   and `getGroups(msg, tag)` ALWAYS returns an array of matching groups (0, 1,
 *   or N), never collapsing a single group to a bare object.
 * - On encode, a single value or an array of values is accepted for convenience.
 */

export interface IppVersion {
  readonly major: number;
  readonly minor: number;
}

export interface IppRange {
  readonly min: number;
  readonly max: number;
}

export type IppResolutionUnits = "dpi" | "dpcm";

export interface IppResolution {
  readonly x: number;
  readonly y: number;
  readonly units: IppResolutionUnits;
}

export interface IppTextWithLanguage {
  readonly lang: string;
  readonly value: string;
}

export interface IppOutOfBand {
  readonly kind: "out-of-band";
  readonly tag: OutOfBandTag;
  readonly name: OutOfBandName;
}

/** Unknown value tag or malformed value of a known syntax; out-of-band payload bytes are dropped. */
export interface IppUnknownValue {
  readonly tag: number;
  readonly raw: Uint8Array;
}

export interface IppTaggedValue {
  readonly tag: number;
  readonly value: IppUntaggedInput;
}

/**
 * Decoded value whose wire tag differed from the attribute's registered
 * syntax; wrapping preserves the original wire tag across decode -> encode.
 */
export interface IppDecodedTaggedValue {
  readonly tag: number;
  readonly value:
    | string
    | number
    | boolean
    | Date
    | Uint8Array
    | IppRange
    | IppResolution
    | IppTextWithLanguage
    | IppDecodedCollection;
}

export type IppDecodedValue =
  | string
  | number
  | boolean
  | Date
  | Uint8Array
  | IppRange
  | IppResolution
  | IppTextWithLanguage
  | IppOutOfBand
  | IppUnknownValue
  | IppDecodedTaggedValue
  | IppDecodedCollection;

export interface IppDecodedCollection {
  readonly [member: string]: readonly IppDecodedValue[];
}

export interface IppDecodedAttributes {
  readonly [name: string]: readonly IppDecodedValue[];
}

export interface IppDecodedGroup {
  readonly tag: number;
  readonly attributes: IppDecodedAttributes;
}

export interface IppDecodedMessage {
  readonly version: IppVersion;
  readonly code: number;
  readonly requestId: number;
  readonly groups: readonly IppDecodedGroup[];
  readonly data: Uint8Array;
}

export interface IppDecodedResponse {
  readonly version: IppVersion;
  readonly statusCode: number;
  readonly requestId: number;
  readonly groups: readonly IppDecodedGroup[];
  readonly data: Uint8Array;
}

export interface IppDecodedRequest {
  readonly version: IppVersion;
  readonly operation: number;
  readonly requestId: number;
  readonly groups: readonly IppDecodedGroup[];
  readonly data: Uint8Array;
}

export type IppUntaggedInput =
  | string
  | number
  | boolean
  | Date
  | Uint8Array
  | IppRange
  | IppResolution
  | IppTextWithLanguage
  | IppOutOfBand
  | IppCollectionInput;

export type IppAttributeSingleInput =
  | IppUntaggedInput
  | IppTaggedValue
  | IppUnknownValue;

export type IppAttributeInput =
  | IppAttributeSingleInput
  | readonly IppAttributeSingleInput[];

export interface IppCollectionInput {
  readonly [member: string]: IppAttributeInput | undefined;
}

export interface IppAttributesInput {
  readonly [name: string]: IppAttributeInput | undefined;
}

export interface IppAttributeGroupInput {
  readonly tag: number;
  readonly attributes: IppAttributesInput;
}

export type IppBinaryInput = ArrayBufferLike | ArrayBufferView;

export interface IppRequestInput {
  readonly version?: IppVersion;
  readonly operation: number;
  readonly requestId?: number;
  readonly groups: readonly IppAttributeGroupInput[];
  readonly data?: IppBinaryInput;
}

export interface IppResponseInput {
  readonly version?: IppVersion;
  readonly statusCode: number;
  readonly requestId?: number;
  readonly groups: readonly IppAttributeGroupInput[];
  readonly data?: IppBinaryInput;
}

export type IppMessageInput = IppRequestInput | IppResponseInput;

const OUT_OF_BAND_SINGLETONS: Readonly<Record<OutOfBandTag, IppOutOfBand>> = {
  [ValueTag.Unsupported]: Object.freeze({
    kind: "out-of-band" as const,
    tag: ValueTag.Unsupported,
    name: OUT_OF_BAND_NAMES[ValueTag.Unsupported],
  }),
  [ValueTag.Default]: Object.freeze({
    kind: "out-of-band" as const,
    tag: ValueTag.Default,
    name: OUT_OF_BAND_NAMES[ValueTag.Default],
  }),
  [ValueTag.Unknown]: Object.freeze({
    kind: "out-of-band" as const,
    tag: ValueTag.Unknown,
    name: OUT_OF_BAND_NAMES[ValueTag.Unknown],
  }),
  [ValueTag.NoValue]: Object.freeze({
    kind: "out-of-band" as const,
    tag: ValueTag.NoValue,
    name: OUT_OF_BAND_NAMES[ValueTag.NoValue],
  }),
  [ValueTag.NotSettable]: Object.freeze({
    kind: "out-of-band" as const,
    tag: ValueTag.NotSettable,
    name: OUT_OF_BAND_NAMES[ValueTag.NotSettable],
  }),
  [ValueTag.DeleteAttribute]: Object.freeze({
    kind: "out-of-band" as const,
    tag: ValueTag.DeleteAttribute,
    name: OUT_OF_BAND_NAMES[ValueTag.DeleteAttribute],
  }),
  [ValueTag.AdminDefine]: Object.freeze({
    kind: "out-of-band" as const,
    tag: ValueTag.AdminDefine,
    name: OUT_OF_BAND_NAMES[ValueTag.AdminDefine],
  }),
};

export const IPP_UNSUPPORTED: IppOutOfBand =
  OUT_OF_BAND_SINGLETONS[ValueTag.Unsupported];
export const IPP_DEFAULT: IppOutOfBand =
  OUT_OF_BAND_SINGLETONS[ValueTag.Default];
export const IPP_UNKNOWN: IppOutOfBand =
  OUT_OF_BAND_SINGLETONS[ValueTag.Unknown];
export const IPP_NO_VALUE: IppOutOfBand =
  OUT_OF_BAND_SINGLETONS[ValueTag.NoValue];
export const IPP_NOT_SETTABLE: IppOutOfBand =
  OUT_OF_BAND_SINGLETONS[ValueTag.NotSettable];
export const IPP_DELETE_ATTRIBUTE: IppOutOfBand =
  OUT_OF_BAND_SINGLETONS[ValueTag.DeleteAttribute];
export const IPP_ADMIN_DEFINE: IppOutOfBand =
  OUT_OF_BAND_SINGLETONS[ValueTag.AdminDefine];

export function outOfBand(tag: OutOfBandTag): IppOutOfBand {
  return OUT_OF_BAND_SINGLETONS[tag];
}

export function isOutOfBand(value: unknown): value is IppOutOfBand {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "out-of-band" &&
    typeof (value as { tag?: unknown }).tag === "number" &&
    isOutOfBandTag((value as { tag: number }).tag)
  );
}

export class IppDecodeError extends Error {
  readonly offset: number;

  constructor(message: string, offset: number) {
    super(`${message} (at byte offset ${offset})`);
    this.name = "IppDecodeError";
    this.offset = offset;
  }
}
