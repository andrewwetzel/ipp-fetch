import { ValueTag } from "./tags.ts";

export type AttributeSpec =
  | "RFC 8011"
  | "RFC 3380"
  | "RFC 3381"
  | "PWG 5100.1"
  | "PWG 5100.2"
  | "PWG 5100.3"
  | "PWG 5100.5"
  | "PWG 5100.6"
  | "PWG 5100.7"
  | "PWG 5100.9"
  | "PWG 5100.11"
  | "PWG 5100.13"
  | "PWG 5100.14"
  | "PWG 5100.16"
  | "PWG 5100.22"
  | "CUPS";

export interface AttributeDefinition {
  readonly tag: ValueTag;
  /** Additional wire tags permitted by IPP union syntaxes (e.g. `keyword | name`). */
  readonly altTags?: readonly ValueTag[];
  readonly setOf: boolean;
  readonly spec: AttributeSpec;
  readonly members?: Readonly<Record<string, AttributeDefinition>>;
}

const KEYWORD_OR_NAME: readonly ValueTag[] = Object.freeze([
  ValueTag.NameWithoutLanguage,
  ValueTag.NameWithLanguage,
]);

function attr(
  tag: ValueTag,
  setOf: boolean,
  spec: AttributeSpec,
  members?: Readonly<Record<string, AttributeDefinition>>,
): AttributeDefinition {
  return members !== undefined
    ? { tag, setOf, spec, members }
    : { tag, setOf, spec };
}

function keywordOrName(
  setOf: boolean,
  spec: AttributeSpec,
): AttributeDefinition {
  return { tag: ValueTag.Keyword, altTags: KEYWORD_OR_NAME, setOf, spec };
}

// --- Shared collection member definitions ---

const MEDIA_SIZE_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "x-dimension": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "y-dimension": attr(ValueTag.Integer, false, "PWG 5100.3"),
};

const MEDIA_OVERPRINT_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "media-overprint-distance": attr(ValueTag.Integer, false, "PWG 5100.11"),
  "media-overprint-method": attr(ValueTag.Keyword, false, "PWG 5100.11"),
};

const MEDIA_SOURCE_PROPERTIES_MEMBERS: Readonly<
  Record<string, AttributeDefinition>
> = {
  "media-source-feed-direction": attr(ValueTag.Keyword, false, "PWG 5100.13"),
  "media-source-feed-orientation": attr(ValueTag.Enum, false, "PWG 5100.13"),
};

const MEDIA_COL_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "media-back-coating": keywordOrName(false, "PWG 5100.3"),
  "media-bottom-margin": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "media-color": keywordOrName(false, "PWG 5100.3"),
  "media-front-coating": keywordOrName(false, "PWG 5100.3"),
  "media-grain": keywordOrName(false, "PWG 5100.3"),
  "media-hole-count": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "media-info": attr(ValueTag.TextWithoutLanguage, false, "PWG 5100.3"),
  "media-key": keywordOrName(false, "PWG 5100.3"),
  "media-left-margin": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "media-order-count": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "media-overprint": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.11",
    MEDIA_OVERPRINT_MEMBERS,
  ),
  "media-pre-printed": keywordOrName(false, "PWG 5100.3"),
  "media-recycled": keywordOrName(false, "PWG 5100.3"),
  "media-right-margin": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "media-size": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    MEDIA_SIZE_MEMBERS,
  ),
  "media-size-name": keywordOrName(false, "PWG 5100.7"),
  "media-source": keywordOrName(false, "PWG 5100.7"),
  "media-source-properties": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.13",
    MEDIA_SOURCE_PROPERTIES_MEMBERS,
  ),
  "media-thickness": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "media-tooth": keywordOrName(false, "PWG 5100.7"),
  "media-top-margin": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "media-tracking": attr(ValueTag.Keyword, false, "PWG 5100.7"),
  "media-type": keywordOrName(false, "PWG 5100.3"),
  "media-weight-metric": attr(ValueTag.Integer, false, "PWG 5100.3"),
};

const BALING_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "baling-type": keywordOrName(false, "PWG 5100.1"),
  "baling-when": attr(ValueTag.Keyword, false, "PWG 5100.1"),
};

const BINDING_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "binding-reference-edge": attr(ValueTag.Keyword, false, "PWG 5100.1"),
  "binding-type": keywordOrName(false, "PWG 5100.1"),
};

const COATING_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "coating-sides": attr(ValueTag.Keyword, false, "PWG 5100.1"),
  "coating-type": keywordOrName(false, "PWG 5100.1"),
};

const COVERING_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "covering-name": keywordOrName(false, "PWG 5100.1"),
};

const FOLDING_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "folding-direction": attr(ValueTag.Keyword, false, "PWG 5100.1"),
  "folding-offset": attr(ValueTag.Integer, false, "PWG 5100.1"),
  "folding-reference-edge": attr(ValueTag.Keyword, false, "PWG 5100.1"),
};

const LAMINATING_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "laminating-sides": attr(ValueTag.Keyword, false, "PWG 5100.1"),
  "laminating-type": keywordOrName(false, "PWG 5100.1"),
};

const PUNCHING_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "punching-hole-diameter": attr(ValueTag.Integer, false, "PWG 5100.1"),
  "punching-locations": attr(ValueTag.Integer, true, "PWG 5100.1"),
  "punching-offset": attr(ValueTag.Integer, false, "PWG 5100.1"),
  "punching-reference-edge": attr(ValueTag.Keyword, false, "PWG 5100.1"),
};

const STITCHING_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "stitching-angle": attr(ValueTag.Integer, false, "PWG 5100.1"),
  "stitching-locations": attr(ValueTag.Integer, true, "PWG 5100.1"),
  "stitching-method": attr(ValueTag.Keyword, false, "PWG 5100.1"),
  "stitching-offset": attr(ValueTag.Integer, false, "PWG 5100.1"),
  "stitching-reference-edge": attr(ValueTag.Keyword, false, "PWG 5100.1"),
};

const TRIMMING_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "trimming-offset": attr(ValueTag.Integer, false, "PWG 5100.1"),
  "trimming-reference-edge": attr(ValueTag.Keyword, false, "PWG 5100.1"),
  "trimming-type": keywordOrName(false, "PWG 5100.1"),
  "trimming-when": attr(ValueTag.Keyword, false, "PWG 5100.1"),
};

const FINISHINGS_COL_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "finishing-template": keywordOrName(false, "PWG 5100.1"),
  baling: attr(ValueTag.BegCollection, false, "PWG 5100.1", BALING_MEMBERS),
  binding: attr(ValueTag.BegCollection, false, "PWG 5100.1", BINDING_MEMBERS),
  coating: attr(ValueTag.BegCollection, false, "PWG 5100.1", COATING_MEMBERS),
  covering: attr(ValueTag.BegCollection, false, "PWG 5100.1", COVERING_MEMBERS),
  folding: attr(ValueTag.BegCollection, true, "PWG 5100.1", FOLDING_MEMBERS),
  "imposition-template": keywordOrName(false, "PWG 5100.1"),
  laminating: attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.1",
    LAMINATING_MEMBERS,
  ),
  "media-size": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.1",
    MEDIA_SIZE_MEMBERS,
  ),
  "media-size-name": attr(ValueTag.Keyword, false, "PWG 5100.1"),
  punching: attr(ValueTag.BegCollection, false, "PWG 5100.1", PUNCHING_MEMBERS),
  stitching: attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.1",
    STITCHING_MEMBERS,
  ),
  trimming: attr(ValueTag.BegCollection, true, "PWG 5100.1", TRIMMING_MEMBERS),
};

const COVER_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "cover-type": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  media: keywordOrName(false, "RFC 8011"),
  "media-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    MEDIA_COL_MEMBERS,
  ),
};

const INSERT_SHEET_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "insert-after-page-number": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "insert-count": attr(ValueTag.Integer, false, "PWG 5100.3"),
  media: keywordOrName(false, "RFC 8011"),
  "media-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    MEDIA_COL_MEMBERS,
  ),
};

const JOB_ACCOUNTING_SHEETS_MEMBERS: Readonly<
  Record<string, AttributeDefinition>
> = {
  "job-accounting-output-bin": keywordOrName(false, "PWG 5100.3"),
  "job-accounting-sheets-type": keywordOrName(false, "PWG 5100.3"),
  media: keywordOrName(false, "RFC 8011"),
  "media-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    MEDIA_COL_MEMBERS,
  ),
};

const JOB_ERROR_SHEET_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "job-error-sheet-type": keywordOrName(false, "PWG 5100.3"),
  "job-error-sheet-when": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  media: keywordOrName(false, "RFC 8011"),
  "media-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    MEDIA_COL_MEMBERS,
  ),
};

const JOB_SHEETS_COL_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "job-sheets": keywordOrName(false, "RFC 8011"),
  media: keywordOrName(false, "RFC 8011"),
  "media-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    MEDIA_COL_MEMBERS,
  ),
};

const SEPARATOR_SHEETS_MEMBERS: Readonly<Record<string, AttributeDefinition>> =
  {
    "separator-sheets-type": attr(ValueTag.Keyword, true, "PWG 5100.3"),
    media: keywordOrName(false, "RFC 8011"),
    "media-col": attr(
      ValueTag.BegCollection,
      false,
      "PWG 5100.3",
      MEDIA_COL_MEMBERS,
    ),
  };

const OVERRIDES_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "document-copies": attr(ValueTag.RangeOfInteger, true, "PWG 5100.6"),
  "document-numbers": attr(ValueTag.RangeOfInteger, true, "PWG 5100.6"),
  pages: attr(ValueTag.RangeOfInteger, true, "PWG 5100.6"),
};

const DOCUMENT_FORMAT_DETAILS_MEMBERS: Readonly<
  Record<string, AttributeDefinition>
> = {
  "document-format": attr(ValueTag.MimeMediaType, false, "RFC 8011"),
  "document-format-device-id": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-format-version": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-natural-language": attr(
    ValueTag.NaturalLanguage,
    true,
    "PWG 5100.7",
  ),
  "document-source-application-name": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-source-application-version": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-source-os-name": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-source-os-version": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
};

const COUNT_COL_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "full-color": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "highlight-color": attr(ValueTag.Integer, false, "PWG 5100.7"),
  monochrome: attr(ValueTag.Integer, false, "PWG 5100.7"),
};

const CLIENT_INFO_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "client-name": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.7"),
  "client-patches": attr(ValueTag.TextWithoutLanguage, false, "PWG 5100.7"),
  "client-string-version": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "client-type": attr(ValueTag.Enum, false, "PWG 5100.7"),
  "client-version": attr(ValueTag.OctetString, false, "PWG 5100.7"),
};

const SAVE_INFO_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "save-document-format": attr(ValueTag.MimeMediaType, false, "PWG 5100.11"),
  "save-location": attr(ValueTag.Uri, false, "PWG 5100.11"),
  "save-name": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.11"),
};

const JOB_SAVE_DISPOSITION_MEMBERS: Readonly<
  Record<string, AttributeDefinition>
> = {
  "save-disposition": attr(ValueTag.Keyword, false, "PWG 5100.11"),
  "save-info": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.11",
    SAVE_INFO_MEMBERS,
  ),
};

const JOB_STORAGE_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "job-storage-access": attr(ValueTag.Keyword, false, "PWG 5100.11"),
  "job-storage-disposition": attr(ValueTag.Keyword, false, "PWG 5100.11"), // unverified
  "job-storage-group": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.11"), // unverified
  "job-storage-uuid": attr(ValueTag.Uri, false, "PWG 5100.11"), // unverified
};

const PDL_INIT_FILE_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "pdl-init-file-entry": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.11",
  ),
  "pdl-init-file-location": attr(ValueTag.Uri, false, "PWG 5100.11"),
  "pdl-init-file-name": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.11",
  ),
};

const PROOF_PRINT_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "proof-print-copies": attr(ValueTag.Integer, false, "PWG 5100.11"),
  media: keywordOrName(false, "RFC 8011"),
  "media-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    MEDIA_COL_MEMBERS,
  ),
};

const JOB_CONSTRAINT_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "resolver-name": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.13"),
};

const JOB_PRESET_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "preset-category": attr(ValueTag.Keyword, false, "PWG 5100.13"),
  "preset-name": keywordOrName(false, "PWG 5100.13"),
};

const CONTACT_COL_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "contact-name": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.13"),
  "contact-uri": attr(ValueTag.Uri, false, "PWG 5100.13"),
  "contact-vcard": attr(ValueTag.TextWithoutLanguage, true, "PWG 5100.13"),
};

const ICC_PROFILE_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "profile-name": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.13"),
  "profile-uri": attr(ValueTag.Uri, false, "PWG 5100.13"),
};

const XRI_SUPPORTED_MEMBERS: Readonly<Record<string, AttributeDefinition>> = {
  "xri-authentication": attr(ValueTag.Keyword, false, "PWG 5100.13"),
  "xri-security": attr(ValueTag.Keyword, false, "PWG 5100.13"),
  "xri-uri": attr(ValueTag.Uri, false, "PWG 5100.13"),
};

const SYSTEM_CONFIGURED_PRINTERS_MEMBERS: Readonly<
  Record<string, AttributeDefinition>
> = {
  "printer-id": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "printer-info": attr(ValueTag.TextWithoutLanguage, false, "RFC 8011"),
  "printer-is-accepting-jobs": attr(ValueTag.Boolean, false, "RFC 8011"),
  "printer-name": attr(ValueTag.NameWithoutLanguage, false, "RFC 8011"),
  "printer-service-type": attr(ValueTag.Keyword, false, "PWG 5100.22"),
  "printer-state": attr(ValueTag.Enum, false, "RFC 8011"),
  "printer-state-reasons": attr(ValueTag.Keyword, true, "RFC 8011"),
  "printer-xri-supported": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.13",
    XRI_SUPPORTED_MEMBERS,
  ),
};

const SYSTEM_CONFIGURED_RESOURCES_MEMBERS: Readonly<
  Record<string, AttributeDefinition>
> = {
  "resource-id": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "resource-info": attr(ValueTag.TextWithoutLanguage, false, "PWG 5100.22"),
  "resource-name": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.22"),
  "resource-state": attr(ValueTag.Enum, false, "PWG 5100.22"),
  "resource-type": attr(ValueTag.Keyword, false, "PWG 5100.22"),
};

/**
 * IPP attribute registry covering RFC 8011 §4–§5 in full, along with
 * RFC 3380, RFC 3381, PWG 5100.2, PWG 5100.5 (document status), PWG 5100.6,
 * PWG 5100.9, broad coverage of PWG 5100.1, 5100.3, 5100.7, 5100.11,
 * 5100.13, 5100.14, 5100.16, and 5100.22 (System Service), and common CUPS
 * extensions. Entries whose exact syntax or `setOf` flag has not been
 * verified against the live IANA registry carry an inline unverified comment.
 *
 * Unknown attribute names are NEVER rejected: when an attribute is not in this
 * registry, `encode` uses an explicit `{ tag, value }` wrapper if given, or
 * falls back to a deterministic tag derived from the JS value type:
 *   - `boolean`                -> `ValueTag.Boolean` (0x22)
 *   - `number`                 -> `ValueTag.Integer` (0x21)
 *   - `string`                 -> `ValueTag.TextWithoutLanguage` (0x41)
 *   - `Date`                   -> `ValueTag.DateTime` (0x31)
 *   - `Uint8Array`             -> `ValueTag.OctetString` (0x30)
 *   - `{ min, max }`           -> `ValueTag.RangeOfInteger` (0x33)
 *   - `{ x, y, units }`        -> `ValueTag.Resolution` (0x32)
 *   - `{ lang, value }`        -> `ValueTag.TextWithLanguage` (0x35)
 *   - `IppOutOfBand`           -> `value.tag` (0x10..0x17)
 *   - plain object             -> `ValueTag.BegCollection` (0x34)
 */
export const ATTRIBUTES: Readonly<Record<string, AttributeDefinition>> = {
  // =========================================================================
  // RFC 8011 §4 — Operation Attributes
  // =========================================================================
  "attributes-charset": attr(ValueTag.Charset, false, "RFC 8011"),
  "attributes-natural-language": attr(
    ValueTag.NaturalLanguage,
    false,
    "RFC 8011",
  ),
  "printer-uri": attr(ValueTag.Uri, false, "RFC 8011"),
  "job-uri": attr(ValueTag.Uri, false, "RFC 8011"),
  "job-id": attr(ValueTag.Integer, false, "RFC 8011"),
  "requesting-user-name": attr(ValueTag.NameWithoutLanguage, false, "RFC 8011"),
  "job-name": attr(ValueTag.NameWithoutLanguage, false, "RFC 8011"),
  "ipp-attribute-fidelity": attr(ValueTag.Boolean, false, "RFC 8011"),
  "document-name": attr(ValueTag.NameWithoutLanguage, false, "RFC 8011"),
  compression: attr(ValueTag.Keyword, false, "RFC 8011"),
  "document-format": attr(ValueTag.MimeMediaType, false, "RFC 8011"),
  "document-natural-language": attr(
    ValueTag.NaturalLanguage,
    false,
    "RFC 8011",
  ),
  "job-k-octets": attr(ValueTag.Integer, false, "RFC 8011"),
  "job-impressions": attr(ValueTag.Integer, false, "RFC 8011"),
  "job-media-sheets": attr(ValueTag.Integer, false, "RFC 8011"),
  "document-uri": attr(ValueTag.Uri, false, "RFC 8011"),
  "last-document": attr(ValueTag.Boolean, false, "RFC 8011"),
  limit: attr(ValueTag.Integer, false, "RFC 8011"),
  "requested-attributes": attr(ValueTag.Keyword, true, "RFC 8011"),
  "which-jobs": attr(ValueTag.Keyword, false, "RFC 8011"),
  "my-jobs": attr(ValueTag.Boolean, false, "RFC 8011"),
  message: attr(ValueTag.TextWithoutLanguage, false, "RFC 8011"),
  "status-message": attr(ValueTag.TextWithoutLanguage, false, "RFC 8011"),
  "detailed-status-message": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "RFC 8011",
  ),
  "document-access-error": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "RFC 8011",
  ),

  // =========================================================================
  // RFC 8011 §5.2 — Job Template Attributes (+ -default, -supported, -ready)
  // =========================================================================
  "job-priority": attr(ValueTag.Integer, false, "RFC 8011"),
  "job-priority-default": attr(ValueTag.Integer, false, "RFC 8011"),
  "job-priority-supported": attr(ValueTag.Integer, false, "RFC 8011"),
  "job-hold-until": keywordOrName(false, "RFC 8011"),
  "job-hold-until-default": keywordOrName(false, "RFC 8011"),
  "job-hold-until-supported": keywordOrName(true, "RFC 8011"),
  "job-sheets": keywordOrName(false, "RFC 8011"),
  "job-sheets-default": keywordOrName(false, "RFC 8011"),
  "job-sheets-supported": keywordOrName(true, "RFC 8011"),
  "multiple-document-handling": attr(ValueTag.Keyword, false, "RFC 8011"),
  "multiple-document-handling-default": attr(
    ValueTag.Keyword,
    false,
    "RFC 8011",
  ),
  "multiple-document-handling-supported": attr(
    ValueTag.Keyword,
    true,
    "RFC 8011",
  ),
  copies: attr(ValueTag.Integer, false, "RFC 8011"),
  "copies-default": attr(ValueTag.Integer, false, "RFC 8011"),
  "copies-supported": attr(ValueTag.RangeOfInteger, false, "RFC 8011"),
  finishings: attr(ValueTag.Enum, true, "RFC 8011"),
  "finishings-default": attr(ValueTag.Enum, true, "RFC 8011"),
  "finishings-supported": attr(ValueTag.Enum, true, "RFC 8011"),
  "page-ranges": attr(ValueTag.RangeOfInteger, true, "RFC 8011"),
  "page-ranges-supported": attr(ValueTag.Boolean, false, "RFC 8011"),
  sides: attr(ValueTag.Keyword, false, "RFC 8011"),
  "sides-default": attr(ValueTag.Keyword, false, "RFC 8011"),
  "sides-supported": attr(ValueTag.Keyword, true, "RFC 8011"),
  "number-up": attr(ValueTag.Integer, false, "RFC 8011"),
  "number-up-default": attr(ValueTag.Integer, false, "RFC 8011"),
  "number-up-supported": attr(ValueTag.Integer, true, "RFC 8011"),
  "orientation-requested": attr(ValueTag.Enum, false, "RFC 8011"),
  "orientation-requested-default": attr(ValueTag.Enum, false, "RFC 8011"),
  "orientation-requested-supported": attr(ValueTag.Enum, true, "RFC 8011"),
  media: keywordOrName(false, "RFC 8011"),
  "media-default": keywordOrName(false, "RFC 8011"),
  "media-supported": keywordOrName(true, "RFC 8011"),
  "media-ready": keywordOrName(true, "RFC 8011"),
  "printer-resolution": attr(ValueTag.Resolution, false, "RFC 8011"),
  "printer-resolution-default": attr(ValueTag.Resolution, false, "RFC 8011"),
  "printer-resolution-supported": attr(ValueTag.Resolution, true, "RFC 8011"),
  "print-quality": attr(ValueTag.Enum, false, "RFC 8011"),
  "print-quality-default": attr(ValueTag.Enum, false, "RFC 8011"),
  "print-quality-supported": attr(ValueTag.Enum, true, "RFC 8011"),

  // =========================================================================
  // RFC 8011 §5.3 — Job Description Attributes
  // =========================================================================
  "job-printer-uri": attr(ValueTag.Uri, false, "RFC 8011"),
  "job-more-info": attr(ValueTag.Uri, false, "RFC 8011"),
  "job-originating-user-name": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "RFC 8011",
  ),
  "job-state": attr(ValueTag.Enum, false, "RFC 8011"),
  "job-state-reasons": attr(ValueTag.Keyword, true, "RFC 8011"),
  "job-state-message": attr(ValueTag.TextWithoutLanguage, false, "RFC 8011"),
  "job-detailed-status-messages": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "RFC 8011",
  ),
  "job-document-access-errors": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "RFC 8011",
  ),
  "number-of-documents": attr(ValueTag.Integer, false, "RFC 8011"),
  "output-device-assigned": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "RFC 8011",
  ),
  "time-at-creation": attr(ValueTag.Integer, false, "RFC 8011"),
  "time-at-processing": attr(ValueTag.Integer, false, "RFC 8011"),
  "time-at-completed": attr(ValueTag.Integer, false, "RFC 8011"),
  "job-printer-up-time": attr(ValueTag.Integer, false, "RFC 8011"),
  "date-time-at-creation": attr(ValueTag.DateTime, false, "RFC 8011"),
  "date-time-at-processing": attr(ValueTag.DateTime, false, "RFC 8011"),
  "date-time-at-completed": attr(ValueTag.DateTime, false, "RFC 8011"),
  "number-of-intervening-jobs": attr(ValueTag.Integer, false, "RFC 8011"),
  "job-message-from-operator": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "RFC 8011",
  ),
  "job-k-octets-processed": attr(ValueTag.Integer, false, "RFC 8011"),
  "job-impressions-completed": attr(ValueTag.Integer, false, "RFC 8011"),
  "job-media-sheets-completed": attr(ValueTag.Integer, false, "RFC 8011"),

  // =========================================================================
  // RFC 8011 §5.4 — Printer Description Attributes
  // =========================================================================
  "printer-uri-supported": attr(ValueTag.Uri, true, "RFC 8011"),
  "uri-authentication-supported": attr(ValueTag.Keyword, true, "RFC 8011"),
  "uri-security-supported": attr(ValueTag.Keyword, true, "RFC 8011"),
  "printer-name": attr(ValueTag.NameWithoutLanguage, false, "RFC 8011"),
  "printer-location": attr(ValueTag.TextWithoutLanguage, false, "RFC 8011"),
  "printer-info": attr(ValueTag.TextWithoutLanguage, false, "RFC 8011"),
  "printer-more-info": attr(ValueTag.Uri, false, "RFC 8011"),
  "printer-driver-installer": attr(ValueTag.Uri, false, "RFC 8011"),
  "printer-make-and-model": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "RFC 8011",
  ),
  "printer-more-info-manufacturer": attr(ValueTag.Uri, false, "RFC 8011"),
  "printer-state": attr(ValueTag.Enum, false, "RFC 8011"),
  "printer-state-reasons": attr(ValueTag.Keyword, true, "RFC 8011"),
  "printer-state-message": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "RFC 8011",
  ),
  "ipp-versions-supported": attr(ValueTag.Keyword, true, "RFC 8011"),
  "operations-supported": attr(ValueTag.Enum, true, "RFC 8011"),
  "multiple-document-jobs-supported": attr(ValueTag.Boolean, false, "RFC 8011"),
  "charset-configured": attr(ValueTag.Charset, false, "RFC 8011"),
  "charset-supported": attr(ValueTag.Charset, true, "RFC 8011"),
  "natural-language-configured": attr(
    ValueTag.NaturalLanguage,
    false,
    "RFC 8011",
  ),
  "generated-natural-language-supported": attr(
    ValueTag.NaturalLanguage,
    true,
    "RFC 8011",
  ),
  "document-format-default": attr(ValueTag.MimeMediaType, false, "RFC 8011"),
  "document-format-supported": attr(ValueTag.MimeMediaType, true, "RFC 8011"),
  "printer-is-accepting-jobs": attr(ValueTag.Boolean, false, "RFC 8011"),
  "queued-job-count": attr(ValueTag.Integer, false, "RFC 8011"),
  "printer-message-from-operator": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "RFC 8011",
  ),
  "color-supported": attr(ValueTag.Boolean, false, "RFC 8011"),
  "reference-uri-schemes-supported": attr(ValueTag.UriScheme, true, "RFC 8011"),
  "pdl-override-supported": attr(ValueTag.Keyword, false, "RFC 8011"),
  "printer-up-time": attr(ValueTag.Integer, false, "RFC 8011"),
  "printer-current-time": attr(ValueTag.DateTime, false, "RFC 8011"),
  "multiple-operation-time-out": attr(ValueTag.Integer, false, "RFC 8011"),
  "compression-supported": attr(ValueTag.Keyword, true, "RFC 8011"),
  "job-k-octets-supported": attr(ValueTag.RangeOfInteger, false, "RFC 8011"),
  "job-impressions-supported": attr(ValueTag.RangeOfInteger, false, "RFC 8011"),
  "job-media-sheets-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "RFC 8011",
  ),
  "pages-per-minute": attr(ValueTag.Integer, false, "RFC 8011"),
  "pages-per-minute-color": attr(ValueTag.Integer, false, "RFC 8011"),

  // =========================================================================
  // RFC 3380 / RFC 3381 — Set Operations & Job Collation
  // =========================================================================
  "printer-settable-attributes-supported": attr(
    ValueTag.Keyword,
    true,
    "RFC 3380",
  ),
  "job-settable-attributes-supported": attr(ValueTag.Keyword, true, "RFC 3380"),
  "sheet-collate": attr(ValueTag.Keyword, false, "RFC 3381"),
  "sheet-collate-default": attr(ValueTag.Keyword, false, "RFC 3381"),
  "sheet-collate-supported": attr(ValueTag.Keyword, true, "RFC 3381"),
  "job-collation-type": attr(ValueTag.Enum, false, "RFC 3381"),

  // =========================================================================
  // PWG 5100.1 — IPP Finishings 2.0 / 2.1 / 3.0
  // =========================================================================
  "finishings-ready": attr(ValueTag.Enum, true, "PWG 5100.1"),
  "finishings-actual": attr(ValueTag.Enum, true, "PWG 5100.1"),
  "finishings-col": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.1",
    FINISHINGS_COL_MEMBERS,
  ),
  "finishings-col-default": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.1",
    FINISHINGS_COL_MEMBERS,
  ), // unverified
  "finishings-col-ready": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.1",
    FINISHINGS_COL_MEMBERS,
  ),
  "finishings-col-database": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.1",
    FINISHINGS_COL_MEMBERS,
  ),
  "finishings-col-actual": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.1",
    FINISHINGS_COL_MEMBERS,
  ),
  "finishings-col-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "job-copies": attr(ValueTag.Integer, false, "PWG 5100.1"), // unverified
  "job-copies-actual": attr(ValueTag.Integer, true, "PWG 5100.1"), // unverified
  "job-copies-default": attr(ValueTag.Integer, false, "PWG 5100.1"), // unverified
  "job-copies-supported": attr(ValueTag.RangeOfInteger, false, "PWG 5100.1"), // unverified
  "job-finishings": attr(ValueTag.Enum, true, "PWG 5100.1"),
  "job-finishings-default": attr(ValueTag.Enum, true, "PWG 5100.1"),
  "job-finishings-ready": attr(ValueTag.Enum, true, "PWG 5100.1"),
  "job-finishings-supported": attr(ValueTag.Enum, true, "PWG 5100.1"),
  "job-finishings-actual": attr(ValueTag.Enum, true, "PWG 5100.1"),
  "job-finishings-col": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.1",
    FINISHINGS_COL_MEMBERS,
  ),
  "job-finishings-col-default": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.1",
    FINISHINGS_COL_MEMBERS,
  ),
  "job-finishings-col-ready": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.1",
    FINISHINGS_COL_MEMBERS,
  ),
  "job-finishings-col-actual": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.1",
    FINISHINGS_COL_MEMBERS,
  ),
  "job-finishings-col-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "job-pages-per-set": attr(ValueTag.Integer, false, "PWG 5100.1"),
  "job-pages-per-set-supported": attr(ValueTag.Boolean, false, "PWG 5100.1"),
  "finishing-template-supported": keywordOrName(true, "PWG 5100.1"),
  "baling-type-supported": keywordOrName(true, "PWG 5100.1"),
  "baling-when-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "binding-reference-edge-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.1",
  ),
  "binding-type-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "coating-sides-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "coating-type-supported": keywordOrName(true, "PWG 5100.1"),
  "covering-name-supported": keywordOrName(true, "PWG 5100.1"),
  "folding-direction-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "folding-offset-supported": attr(ValueTag.Integer, true, "PWG 5100.1"),
  "folding-reference-edge-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.1",
  ),
  "laminating-sides-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "laminating-type-supported": keywordOrName(true, "PWG 5100.1"),
  "punching-hole-diameter-configured": attr(
    ValueTag.Integer,
    false,
    "PWG 5100.1",
  ), // unverified
  "punching-locations-supported": attr(ValueTag.Integer, true, "PWG 5100.1"),
  "punching-offset-supported": attr(ValueTag.Integer, true, "PWG 5100.1"),
  "punching-reference-edge-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.1",
  ),
  "stitching-angle-supported": attr(ValueTag.Integer, true, "PWG 5100.1"),
  "stitching-locations-supported": attr(ValueTag.Integer, true, "PWG 5100.1"),
  "stitching-method-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "stitching-offset-supported": attr(ValueTag.Integer, true, "PWG 5100.1"),
  "stitching-reference-edge-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.1",
  ),
  "trimming-offset-supported": attr(ValueTag.Integer, true, "PWG 5100.1"),
  "trimming-reference-edge-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.1",
  ),
  "trimming-type-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "trimming-when-supported": attr(ValueTag.Keyword, true, "PWG 5100.1"),
  "printer-finisher": attr(ValueTag.OctetString, true, "PWG 5100.1"),
  "printer-finisher-description": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.1",
  ),
  "printer-finisher-supplies": attr(ValueTag.OctetString, true, "PWG 5100.1"),
  "printer-finisher-supplies-description": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.1",
  ),

  // =========================================================================
  // PWG 5100.2 — IPP "output-bin" Attribute Extension
  // =========================================================================
  "output-bin": keywordOrName(false, "PWG 5100.2"),
  "output-bin-default": keywordOrName(false, "PWG 5100.2"),
  "output-bin-supported": keywordOrName(true, "PWG 5100.2"),

  // =========================================================================
  // PWG 5100.3 — IPP Production Printing Attributes - Set 1
  // =========================================================================
  "cover-back": attr(ValueTag.BegCollection, false, "PWG 5100.3", COVER_MEMBERS),
  "cover-back-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    COVER_MEMBERS,
  ),
  "cover-back-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "cover-front": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    COVER_MEMBERS,
  ),
  "cover-front-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    COVER_MEMBERS,
  ),
  "cover-front-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "date-time-at-completed-estimated": attr(
    ValueTag.DateTime,
    false,
    "PWG 5100.3",
  ),
  "date-time-at-processing-estimated": attr(
    ValueTag.DateTime,
    false,
    "PWG 5100.3",
  ),
  "force-front-side": attr(ValueTag.Integer, true, "PWG 5100.3"),
  "force-front-side-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.3",
  ),
  "image-orientation": attr(ValueTag.Enum, false, "PWG 5100.3"),
  "image-orientation-default": attr(ValueTag.Enum, false, "PWG 5100.3"),
  "image-orientation-supported": attr(ValueTag.Enum, true, "PWG 5100.3"),
  "imposition-template": keywordOrName(false, "PWG 5100.3"),
  "imposition-template-default": keywordOrName(false, "PWG 5100.3"),
  "imposition-template-supported": keywordOrName(true, "PWG 5100.3"),
  "insert-sheet": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.3",
    INSERT_SHEET_MEMBERS,
  ),
  "insert-sheet-default": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.3",
    INSERT_SHEET_MEMBERS,
  ),
  "insert-sheet-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "insert-after-page-number-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.3",
  ), // unverified
  "insert-count-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.3",
  ), // unverified
  "job-account-id": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.3"),
  "job-account-id-default": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.3",
  ),
  "job-account-id-supported": attr(ValueTag.Boolean, false, "PWG 5100.3"),
  "job-accounting-sheets": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    JOB_ACCOUNTING_SHEETS_MEMBERS,
  ),
  "job-accounting-sheets-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    JOB_ACCOUNTING_SHEETS_MEMBERS,
  ),
  "job-accounting-sheets-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "job-accounting-sheets-type-supported": keywordOrName(true, "PWG 5100.3"), // unverified
  "job-accounting-output-bin-supported": keywordOrName(true, "PWG 5100.3"), // unverified
  "job-accounting-user-id": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.3",
  ),
  "job-accounting-user-id-default": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.3",
  ),
  "job-accounting-user-id-supported": attr(
    ValueTag.Boolean,
    false,
    "PWG 5100.3",
  ),
  "job-complete-before": keywordOrName(false, "PWG 5100.3"), // unverified
  "job-complete-before-default": keywordOrName(false, "PWG 5100.3"), // unverified
  "job-complete-before-supported": keywordOrName(true, "PWG 5100.3"), // unverified
  "job-complete-before-time": attr(ValueTag.DateTime, false, "PWG 5100.3"),
  "job-complete-before-time-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.3",
  ), // unverified
  "job-cover-back": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    COVER_MEMBERS,
  ), // unverified
  "job-cover-back-actual": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.3",
    COVER_MEMBERS,
  ), // unverified
  "job-cover-back-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    COVER_MEMBERS,
  ), // unverified
  "job-cover-back-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"), // unverified
  "job-cover-front": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    COVER_MEMBERS,
  ), // unverified
  "job-cover-front-actual": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.3",
    COVER_MEMBERS,
  ), // unverified
  "job-cover-front-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    COVER_MEMBERS,
  ), // unverified
  "job-cover-front-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"), // unverified
  "job-error-sheet": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    JOB_ERROR_SHEET_MEMBERS,
  ),
  "job-error-sheet-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    JOB_ERROR_SHEET_MEMBERS,
  ),
  "job-error-sheet-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "job-error-sheet-type-supported": keywordOrName(true, "PWG 5100.3"),
  "job-error-sheet-when-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "job-message-to-operator": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.3",
  ),
  "job-message-to-operator-default": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.3",
  ),
  "job-message-to-operator-supported": attr(
    ValueTag.Boolean,
    false,
    "PWG 5100.3",
  ),
  "job-phone-number": attr(ValueTag.Uri, false, "PWG 5100.3"),
  "job-phone-number-default": attr(ValueTag.Uri, false, "PWG 5100.3"),
  "job-phone-number-scheme-supported": attr(
    ValueTag.UriScheme,
    true,
    "PWG 5100.3",
  ), // unverified
  "job-phone-number-supported": attr(ValueTag.Boolean, false, "PWG 5100.3"),
  "job-recipient-name": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.3"),
  "job-recipient-name-default": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.3",
  ),
  "job-recipient-name-supported": attr(ValueTag.Boolean, false, "PWG 5100.3"),
  "job-sheet-message": attr(ValueTag.TextWithoutLanguage, false, "PWG 5100.3"),
  "job-sheet-message-default": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.3",
  ),
  "job-sheet-message-supported": attr(ValueTag.Boolean, false, "PWG 5100.3"),
  "job-sheets-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    JOB_SHEETS_COL_MEMBERS,
  ),
  "job-sheets-col-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    JOB_SHEETS_COL_MEMBERS,
  ),
  "job-sheets-col-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "media-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    MEDIA_COL_MEMBERS,
  ),
  "media-col-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    MEDIA_COL_MEMBERS,
  ),
  "media-col-ready": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.3",
    MEDIA_COL_MEMBERS,
  ),
  "media-col-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "media-back-coating-supported": keywordOrName(true, "PWG 5100.3"),
  "media-color-supported": keywordOrName(true, "PWG 5100.3"),
  "media-front-coating-supported": keywordOrName(true, "PWG 5100.3"),
  "media-grain-supported": keywordOrName(true, "PWG 5100.3"),
  "media-hole-count-supported": attr(
    ValueTag.RangeOfInteger,
    true,
    "PWG 5100.3",
  ),
  "media-info-supported": attr(ValueTag.Boolean, false, "PWG 5100.3"), // unverified
  "media-input-tray-check": keywordOrName(false, "PWG 5100.3"),
  "media-key-supported": keywordOrName(true, "PWG 5100.3"),
  "media-order-count-supported": attr(
    ValueTag.RangeOfInteger,
    true,
    "PWG 5100.3",
  ),
  "media-pre-printed-supported": keywordOrName(true, "PWG 5100.3"),
  "media-recycled-supported": keywordOrName(true, "PWG 5100.3"),
  "media-size-supported": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.3",
    MEDIA_SIZE_MEMBERS,
  ),
  "media-type-supported": keywordOrName(true, "PWG 5100.3"),
  "media-weight-metric-supported": attr(
    ValueTag.RangeOfInteger,
    true,
    "PWG 5100.3",
  ),
  "output-device": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.3"),
  "output-device-supported": attr(
    ValueTag.NameWithoutLanguage,
    true,
    "PWG 5100.3",
  ),
  "page-delivery": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  "page-delivery-default": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  "page-delivery-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "page-order-received": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  "page-order-received-default": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  "page-order-received-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "pages-per-subset": attr(ValueTag.Integer, true, "PWG 5100.3"), // unverified
  "pages-per-subset-supported": attr(ValueTag.Boolean, false, "PWG 5100.3"), // unverified
  "presentation-direction-number-up": attr(
    ValueTag.Keyword,
    false,
    "PWG 5100.3",
  ),
  "presentation-direction-number-up-default": attr(
    ValueTag.Keyword,
    false,
    "PWG 5100.3",
  ),
  "presentation-direction-number-up-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.3",
  ),
  "separator-sheets": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    SEPARATOR_SHEETS_MEMBERS,
  ),
  "separator-sheets-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.3",
    SEPARATOR_SHEETS_MEMBERS,
  ),
  "separator-sheets-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "x-image-position": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  "x-image-position-default": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  "x-image-position-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "y-image-position": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  "y-image-position-default": attr(ValueTag.Keyword, false, "PWG 5100.3"),
  "y-image-position-supported": attr(ValueTag.Keyword, true, "PWG 5100.3"),
  "x-image-shift": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "x-image-shift-default": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "x-image-shift-supported": attr(ValueTag.RangeOfInteger, false, "PWG 5100.3"),
  "y-image-shift": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "y-image-shift-default": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "y-image-shift-supported": attr(ValueTag.RangeOfInteger, false, "PWG 5100.3"),
  "x-side1-image-shift": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "x-side1-image-shift-default": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "x-side1-image-shift-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.3",
  ),
  "x-side2-image-shift": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "x-side2-image-shift-default": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "x-side2-image-shift-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.3",
  ),
  "y-side1-image-shift": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "y-side1-image-shift-default": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "y-side1-image-shift-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.3",
  ),
  "y-side2-image-shift": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "y-side2-image-shift-default": attr(ValueTag.Integer, false, "PWG 5100.3"),
  "y-side2-image-shift-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.3",
  ),

  // =========================================================================
  // PWG 5100.5 — IPP Document Object (document status)
  // =========================================================================
  "document-number": attr(ValueTag.Integer, false, "PWG 5100.5"),
  "document-state": attr(ValueTag.Enum, false, "PWG 5100.5"),
  "document-state-message": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.5",
  ),
  "document-state-reasons": attr(ValueTag.Keyword, true, "PWG 5100.5"),

  // =========================================================================
  // PWG 5100.6 — IPP Page Overrides
  // =========================================================================
  overrides: attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.6",
    OVERRIDES_MEMBERS,
  ),
  "overrides-actual": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.6",
    OVERRIDES_MEMBERS,
  ),
  "overrides-supported": attr(ValueTag.Keyword, true, "PWG 5100.6"),

  // =========================================================================
  // PWG 5100.7 — IPP Job Extensions v1.0 / v2.0 / v2.1
  // =========================================================================
  "client-info": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.7",
    CLIENT_INFO_MEMBERS,
  ),
  "client-info-supported": attr(ValueTag.Keyword, true, "PWG 5100.7"),
  "compression-supplied": attr(ValueTag.Keyword, false, "PWG 5100.7"),
  "document-charset": attr(ValueTag.Charset, false, "PWG 5100.7"),
  "document-charset-default": attr(ValueTag.Charset, false, "PWG 5100.7"),
  "document-charset-supported": attr(ValueTag.Charset, true, "PWG 5100.7"),
  "document-charset-supplied": attr(ValueTag.Charset, false, "PWG 5100.7"),
  "document-digital-signature": attr(ValueTag.Keyword, false, "PWG 5100.7"),
  "document-digital-signature-default": attr(
    ValueTag.Keyword,
    false,
    "PWG 5100.7",
  ),
  "document-digital-signature-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.7",
  ),
  "document-format-details": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.7",
    DOCUMENT_FORMAT_DETAILS_MEMBERS,
  ),
  "document-format-details-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.7",
    DOCUMENT_FORMAT_DETAILS_MEMBERS,
  ),
  "document-format-details-supplied": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.7",
    DOCUMENT_FORMAT_DETAILS_MEMBERS,
  ),
  "document-format-details-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.7",
  ),
  "document-format-supplied": attr(ValueTag.MimeMediaType, false, "PWG 5100.7"),
  "document-format-varying-attributes": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.7",
  ),
  "document-format-version": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-format-version-default": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-format-version-supplied": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.7",
  ), // unverified
  "document-format-version-supported": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.7",
  ),
  "document-message": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.7",
  ), // unverified
  "document-metadata": attr(ValueTag.OctetString, true, "PWG 5100.7"), // unverified
  "document-name-supplied": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-natural-language-default": attr(
    ValueTag.NaturalLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-natural-language-supplied": attr(
    ValueTag.NaturalLanguage,
    false,
    "PWG 5100.7",
  ),
  "document-natural-language-supported": attr(
    ValueTag.NaturalLanguage,
    true,
    "PWG 5100.7",
  ),
  "errors-count": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "job-account-type": keywordOrName(false, "PWG 5100.7"),
  "job-account-type-default": keywordOrName(false, "PWG 5100.7"),
  "job-account-type-supported": keywordOrName(true, "PWG 5100.7"),
  "job-creation-attributes-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.7",
  ),
  "job-history-attributes-configured": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.7",
  ),
  "job-history-attributes-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.7",
  ),
  "job-history-interval-configured": attr(
    ValueTag.Integer,
    false,
    "PWG 5100.7",
  ), // unverified
  "job-history-interval-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.7",
  ), // unverified
  "job-hold-until-time": attr(ValueTag.DateTime, false, "PWG 5100.7"),
  "job-hold-until-time-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.7",
  ), // unverified
  "job-impressions-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.7",
    COUNT_COL_MEMBERS,
  ),
  "job-impressions-completed-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.7",
    COUNT_COL_MEMBERS,
  ),
  "job-mandatory-attributes": attr(ValueTag.Keyword, true, "PWG 5100.7"),
  "job-media-sheets-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.7",
    COUNT_COL_MEMBERS,
  ),
  "job-media-sheets-completed-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.7",
    COUNT_COL_MEMBERS,
  ),
  "job-originating-user-uri": attr(ValueTag.Uri, false, "PWG 5100.7"),
  "job-pages": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "job-pages-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.7",
    COUNT_COL_MEMBERS,
  ),
  "job-pages-completed": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "job-pages-completed-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.7",
    COUNT_COL_MEMBERS,
  ),
  "job-retain-until": keywordOrName(false, "PWG 5100.7"),
  "job-retain-until-default": keywordOrName(false, "PWG 5100.7"),
  "job-retain-until-interval": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "job-retain-until-interval-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.7",
  ),
  "job-retain-until-supported": keywordOrName(true, "PWG 5100.7"),
  "job-retain-until-time": attr(ValueTag.DateTime, false, "PWG 5100.7"),
  "job-retain-until-time-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.7",
  ), // unverified
  "job-sheets-completed": attr(ValueTag.Integer, false, "PWG 5100.7"), // unverified
  "media-bottom-margin-supported": attr(ValueTag.Integer, true, "PWG 5100.7"),
  "media-col-actual": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.7",
    MEDIA_COL_MEMBERS,
  ), // unverified
  "media-col-database": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.7",
    MEDIA_COL_MEMBERS,
  ),
  "media-left-margin-supported": attr(ValueTag.Integer, true, "PWG 5100.7"),
  "media-right-margin-supported": attr(ValueTag.Integer, true, "PWG 5100.7"),
  "media-source-supported": keywordOrName(true, "PWG 5100.7"),
  "media-thickness-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.7",
  ), // unverified
  "media-tooth-supported": keywordOrName(true, "PWG 5100.7"),
  "media-top-margin-supported": attr(ValueTag.Integer, true, "PWG 5100.7"),
  "media-tracking-supported": attr(ValueTag.Keyword, true, "PWG 5100.7"),
  "original-requesting-user-name": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.7",
  ),
  "print-content-optimize": attr(ValueTag.Keyword, false, "PWG 5100.7"),
  "print-content-optimize-actual": attr(ValueTag.Keyword, true, "PWG 5100.7"),
  "print-content-optimize-default": attr(ValueTag.Keyword, false, "PWG 5100.7"),
  "print-content-optimize-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.7",
  ),
  "print-rendering-intent": attr(ValueTag.Keyword, false, "PWG 5100.7"),
  "print-rendering-intent-actual": attr(ValueTag.Keyword, true, "PWG 5100.7"), // unverified
  "print-rendering-intent-default": attr(ValueTag.Keyword, false, "PWG 5100.7"),
  "print-rendering-intent-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.7",
  ),
  "print-scaling": attr(ValueTag.Keyword, false, "PWG 5100.7"),
  "print-scaling-actual": attr(ValueTag.Keyword, true, "PWG 5100.7"), // unverified
  "print-scaling-default": attr(ValueTag.Keyword, false, "PWG 5100.7"),
  "print-scaling-supported": attr(ValueTag.Keyword, true, "PWG 5100.7"),
  "printer-detailed-status-messages": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.7",
  ),
  "requesting-user-uri": attr(ValueTag.Uri, false, "PWG 5100.7"),
  "warnings-count": attr(ValueTag.Integer, false, "PWG 5100.7"),
  "which-jobs-supported": attr(ValueTag.Keyword, true, "PWG 5100.7"),

  // =========================================================================
  // PWG 5100.9 — IPP Printer State Extensions v1.0
  // =========================================================================
  "printer-alert": attr(ValueTag.OctetString, true, "PWG 5100.9"),
  "printer-alert-description": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.9",
  ),
  "printer-config-change-date-time": attr(
    ValueTag.DateTime,
    false,
    "PWG 5100.9",
  ),
  "printer-config-change-time": attr(ValueTag.Integer, false, "PWG 5100.9"),
  "printer-state-change-date-time": attr(
    ValueTag.DateTime,
    false,
    "PWG 5100.9",
  ),
  "printer-state-change-time": attr(ValueTag.Integer, false, "PWG 5100.9"),

  // =========================================================================
  // PWG 5100.11 — IPP Job and Printer Extensions - Set 2 / Enterprise v2.0
  // =========================================================================
  "feed-orientation": attr(ValueTag.Keyword, false, "PWG 5100.11"),
  "feed-orientation-default": attr(ValueTag.Keyword, false, "PWG 5100.11"),
  "feed-orientation-supported": attr(ValueTag.Keyword, true, "PWG 5100.11"),
  "font-name-requested": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.11",
  ), // unverified
  "font-name-requested-default": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.11",
  ), // unverified
  "font-name-requested-supported": attr(
    ValueTag.NameWithoutLanguage,
    true,
    "PWG 5100.11",
  ), // unverified
  "font-size-requested": attr(ValueTag.Integer, false, "PWG 5100.11"), // unverified
  "font-size-requested-default": attr(ValueTag.Integer, false, "PWG 5100.11"), // unverified
  "font-size-requested-supported": attr(ValueTag.Integer, true, "PWG 5100.11"), // unverified
  "job-cancel-after": attr(ValueTag.Integer, false, "PWG 5100.11"),
  "job-cancel-after-default": attr(ValueTag.Integer, false, "PWG 5100.11"),
  "job-cancel-after-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.11",
  ),
  "job-delay-output-until": keywordOrName(false, "PWG 5100.11"),
  "job-delay-output-until-default": keywordOrName(false, "PWG 5100.11"),
  "job-delay-output-until-supported": keywordOrName(true, "PWG 5100.11"),
  "job-delay-output-until-time": attr(ValueTag.DateTime, false, "PWG 5100.11"),
  "job-delay-output-until-time-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.11",
  ),
  "job-ids": attr(ValueTag.Integer, true, "PWG 5100.11"),
  "job-ids-supported": attr(ValueTag.Boolean, false, "PWG 5100.11"),
  "job-password": attr(ValueTag.OctetString, false, "PWG 5100.11"),
  "job-password-encryption": keywordOrName(false, "PWG 5100.11"),
  "job-password-encryption-supported": keywordOrName(true, "PWG 5100.11"),
  "job-password-length-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.11",
  ), // unverified
  "job-password-repertoire-configured": keywordOrName(false, "PWG 5100.11"), // unverified
  "job-password-repertoire-supported": keywordOrName(true, "PWG 5100.11"), // unverified
  "job-password-supported": attr(ValueTag.Integer, false, "PWG 5100.11"),
  "job-release-action": attr(ValueTag.Keyword, false, "PWG 5100.11"),
  "job-release-action-default": attr(ValueTag.Keyword, false, "PWG 5100.11"),
  "job-release-action-supported": attr(ValueTag.Keyword, true, "PWG 5100.11"),
  "job-save-disposition": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.11",
    JOB_SAVE_DISPOSITION_MEMBERS,
  ),
  "job-save-printer-make-and-model": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.11",
  ),
  "job-spooling-supported": attr(ValueTag.Keyword, false, "PWG 5100.11"),
  "job-storage": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.11",
    JOB_STORAGE_MEMBERS,
  ), // unverified
  "job-storage-access-supported": attr(ValueTag.Keyword, true, "PWG 5100.11"),
  "job-storage-disposition-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.11",
  ), // unverified
  "job-storage-group-supported": attr(
    ValueTag.NameWithoutLanguage,
    true,
    "PWG 5100.11",
  ), // unverified
  "job-storage-supported": attr(ValueTag.Keyword, true, "PWG 5100.11"), // unverified
  "max-save-info-supported": attr(ValueTag.Integer, false, "PWG 5100.11"),
  "media-overprint-distance-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.11",
  ),
  "media-overprint-method-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.11",
  ),
  "media-overprint-supported": attr(ValueTag.Keyword, true, "PWG 5100.11"),
  "parent-job-id": attr(ValueTag.Integer, false, "PWG 5100.11"), // unverified
  "parent-job-uuid": attr(ValueTag.Uri, false, "PWG 5100.11"),
  "parent-printers-supported": attr(ValueTag.Uri, true, "PWG 5100.11"), // unverified
  "pdl-init-file": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.11",
    PDL_INIT_FILE_MEMBERS,
  ),
  "pdl-init-file-default": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.11",
    PDL_INIT_FILE_MEMBERS,
  ),
  "pdl-init-file-entry-supported": attr(
    ValueTag.NameWithoutLanguage,
    true,
    "PWG 5100.11",
  ),
  "pdl-init-file-location-supported": attr(ValueTag.Uri, true, "PWG 5100.11"),
  "pdl-init-file-name-subdirectory-supported": attr(
    ValueTag.Boolean,
    false,
    "PWG 5100.11",
  ),
  "pdl-init-file-name-supported": attr(
    ValueTag.NameWithoutLanguage,
    true,
    "PWG 5100.11",
  ),
  "pdl-init-file-supported": attr(ValueTag.Keyword, true, "PWG 5100.11"),
  "printer-asset-tag": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.11",
  ), // unverified
  "printer-storage": attr(ValueTag.OctetString, true, "PWG 5100.11"), // unverified
  "printer-storage-description": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.11",
  ), // unverified
  "proof-copies": attr(ValueTag.Integer, false, "PWG 5100.11"), // unverified
  "proof-copies-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.11",
  ), // unverified
  "proof-print": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.11",
    PROOF_PRINT_MEMBERS,
  ),
  "proof-print-default": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.11",
    PROOF_PRINT_MEMBERS,
  ),
  "proof-print-supported": attr(ValueTag.Keyword, true, "PWG 5100.11"),
  "save-disposition-supported": attr(ValueTag.Keyword, true, "PWG 5100.11"),
  "save-document-format-default": attr(
    ValueTag.MimeMediaType,
    false,
    "PWG 5100.11",
  ),
  "save-document-format-supported": attr(
    ValueTag.MimeMediaType,
    true,
    "PWG 5100.11",
  ),
  "save-location-default": attr(ValueTag.Uri, false, "PWG 5100.11"),
  "save-location-supported": attr(ValueTag.Uri, true, "PWG 5100.11"),
  "save-name-subdirectory-supported": attr(
    ValueTag.Boolean,
    false,
    "PWG 5100.11",
  ),
  "subordinate-printers-supported": attr(ValueTag.Uri, true, "PWG 5100.11"), // unverified

  // =========================================================================
  // PWG 5100.13 — IPP Job and Printer Extensions - Set 3 (JPS3 / IPP Everywhere)
  // =========================================================================
  "device-uuid": attr(ValueTag.Uri, false, "PWG 5100.13"),
  "document-format-preferred": attr(
    ValueTag.MimeMediaType,
    false,
    "PWG 5100.13",
  ), // unverified
  "document-password": attr(ValueTag.OctetString, false, "PWG 5100.13"),
  "document-password-supported": attr(ValueTag.Integer, false, "PWG 5100.13"),
  "identify-actions": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "identify-actions-default": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "identify-actions-supported": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "ipp-features-supported": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "job-constraints-supported": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.13",
    JOB_CONSTRAINT_MEMBERS,
  ),
  "job-error-action": attr(ValueTag.Keyword, false, "PWG 5100.13"),
  "job-error-action-default": attr(ValueTag.Keyword, false, "PWG 5100.13"),
  "job-error-action-supported": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "job-presets-supported": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.13",
    JOB_PRESET_MEMBERS,
  ),
  "job-resolvers-supported": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.13",
    JOB_CONSTRAINT_MEMBERS,
  ),
  "jpeg-features-supported": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "jpeg-k-octets-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.13",
  ),
  "jpeg-x-dimension-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.13",
  ),
  "jpeg-y-dimension-supported": attr(
    ValueTag.RangeOfInteger,
    false,
    "PWG 5100.13",
  ),
  "label-mode-configured": attr(ValueTag.Keyword, false, "PWG 5100.13"),
  "label-mode-supported": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "media-source-feed-direction-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.13",
  ), // unverified
  "media-source-feed-orientation-supported": attr(
    ValueTag.Enum,
    true,
    "PWG 5100.13",
  ), // unverified
  "multiple-operation-time-out-action": attr(
    ValueTag.Keyword,
    false,
    "PWG 5100.13",
  ),
  "notify-subscriber-user-uri": attr(ValueTag.Uri, false, "PWG 5100.13"),
  "notify-subscription-uuid": attr(ValueTag.Uri, false, "PWG 5100.13"),
  "pdf-features-supported": attr(ValueTag.Keyword, true, "PWG 5100.13"), // unverified
  "pdf-k-octets-supported": attr(ValueTag.RangeOfInteger, false, "PWG 5100.13"),
  "pdf-versions-supported": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "preferred-attributes-supported": attr(
    ValueTag.Boolean,
    false,
    "PWG 5100.13",
  ),
  "print-color-mode": attr(ValueTag.Keyword, false, "PWG 5100.13"),
  "print-color-mode-actual": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "print-color-mode-default": attr(ValueTag.Keyword, false, "PWG 5100.13"),
  "print-color-mode-supported": attr(ValueTag.Keyword, true, "PWG 5100.13"),
  "print-darkness": attr(ValueTag.Integer, false, "PWG 5100.13"),
  "print-darkness-default": attr(ValueTag.Integer, false, "PWG 5100.13"),
  "print-darkness-supported": attr(ValueTag.Integer, false, "PWG 5100.13"),
  "print-processing-attributes-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.13",
  ),
  "print-speed": attr(ValueTag.Integer, false, "PWG 5100.13"),
  "print-speed-default": attr(ValueTag.Integer, false, "PWG 5100.13"),
  "print-speed-supported": attr(ValueTag.Integer, true, "PWG 5100.13"),
  "printer-charge-info": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.13",
  ),
  "printer-charge-info-uri": attr(ValueTag.Uri, false, "PWG 5100.13"),
  "printer-contact-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.13",
    CONTACT_COL_MEMBERS,
  ),
  "printer-device-id": attr(ValueTag.TextWithoutLanguage, false, "PWG 5100.13"),
  "printer-dns-sd-name": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.13",
  ),
  "printer-firmware-name": attr(
    ValueTag.NameWithoutLanguage,
    true,
    "PWG 5100.13",
  ),
  "printer-firmware-patches": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.13",
  ),
  "printer-firmware-string-version": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.13",
  ),
  "printer-firmware-version": attr(ValueTag.OctetString, true, "PWG 5100.13"),
  "printer-geo-location": attr(ValueTag.Uri, false, "PWG 5100.13"),
  "printer-get-attributes-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.13",
  ),
  "printer-icc-profiles": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.13",
    ICC_PROFILE_MEMBERS,
  ),
  "printer-icons": attr(ValueTag.Uri, true, "PWG 5100.13"),
  "printer-input-tray": attr(ValueTag.OctetString, true, "PWG 5100.13"),
  "printer-kind": keywordOrName(true, "PWG 5100.13"),
  "printer-mandatory-job-attributes": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.13",
  ),
  "printer-organization": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.13",
  ),
  "printer-organizational-unit": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.13",
  ),
  "printer-output-tray": attr(ValueTag.OctetString, true, "PWG 5100.13"),
  "printer-requested-client-type": attr(ValueTag.Enum, false, "PWG 5100.13"), // unverified
  "printer-service-contact-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.13",
    CONTACT_COL_MEMBERS,
  ),
  "printer-strings-languages-supported": attr(
    ValueTag.NaturalLanguage,
    true,
    "PWG 5100.13",
  ),
  "printer-strings-uri": attr(ValueTag.Uri, false, "PWG 5100.13"),
  "printer-supply": attr(ValueTag.OctetString, true, "PWG 5100.13"),
  "printer-supply-description": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.13",
  ),
  "printer-supply-info-uri": attr(ValueTag.Uri, false, "PWG 5100.13"),
  "printer-uuid": attr(ValueTag.Uri, false, "PWG 5100.13"),
  "printer-wifi-password": attr(ValueTag.OctetString, false, "PWG 5100.13"), // unverified
  "printer-wifi-security-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.13",
  ), // unverified
  "printer-wifi-ssid": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.13"), // unverified
  "printer-wifi-state": attr(ValueTag.Enum, false, "PWG 5100.13"),
  "printer-xri-supported": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.13",
    XRI_SUPPORTED_MEMBERS,
  ),
  "requesting-user-uri-schemes-supported": attr(
    ValueTag.UriScheme,
    true,
    "PWG 5100.13",
  ),

  // =========================================================================
  // PWG 5100.14 — IPP Everywhere v1.0 / v1.1 / v2.0
  // =========================================================================
  "document-privacy-attributes": attr(ValueTag.Keyword, true, "PWG 5100.14"), // unverified
  "document-privacy-scope": attr(ValueTag.Keyword, false, "PWG 5100.14"), // unverified
  "document-uuid": attr(ValueTag.Uri, false, "PWG 5100.14"), // unverified
  "job-privacy-attributes": attr(ValueTag.Keyword, true, "PWG 5100.14"), // unverified
  "job-privacy-scope": attr(ValueTag.Keyword, false, "PWG 5100.14"), // unverified
  "job-uuid": attr(ValueTag.Uri, false, "PWG 5100.14"),
  "oauth-authorization-scope": attr(
    ValueTag.NameWithoutLanguage,
    true,
    "PWG 5100.14",
  ), // unverified
  "oauth-authorization-server-uri": attr(ValueTag.Uri, false, "PWG 5100.14"), // unverified
  "printer-privacy-attributes": attr(ValueTag.Keyword, true, "PWG 5100.14"), // unverified
  "printer-privacy-policy-uri": attr(ValueTag.Uri, false, "PWG 5100.14"), // unverified
  "printer-static-resource-directory-uri": attr(
    ValueTag.Uri,
    false,
    "PWG 5100.14",
  ), // unverified
  "printer-static-resource-k-octets-free": attr(
    ValueTag.Integer,
    false,
    "PWG 5100.14",
  ), // unverified
  "printer-static-resource-k-octets-supported": attr(
    ValueTag.Integer,
    false,
    "PWG 5100.14",
  ), // unverified
  "pwg-raster-document-resolution-supported": attr(
    ValueTag.Resolution,
    true,
    "PWG 5100.14",
  ),
  "pwg-raster-document-sheet-back": attr(
    ValueTag.Keyword,
    false,
    "PWG 5100.14",
  ),
  "pwg-raster-document-type-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.14",
  ),
  "subscription-privacy-attributes": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.14",
  ), // unverified
  "subscription-privacy-scope": attr(ValueTag.Keyword, false, "PWG 5100.14"), // unverified

  // =========================================================================
  // PWG 5100.16 — IPP Transaction-Based Printing Extensions
  // =========================================================================
  "charge-info-message": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.16",
  ), // unverified
  "job-authorization-uri": attr(ValueTag.Uri, false, "PWG 5100.16"), // unverified

  // =========================================================================
  // PWG 5100.22 — IPP System Service (names and syntaxes)
  // =========================================================================
  "date-time-at-canceled": attr(ValueTag.DateTime, false, "PWG 5100.22"),
  "date-time-at-installed": attr(ValueTag.DateTime, false, "PWG 5100.22"),
  "first-printer-id": attr(ValueTag.Integer, false, "PWG 5100.22"), // unverified
  "power-calendar-policy-col": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.22",
  ), // unverified
  "power-event-policy-col": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.22",
  ), // unverified
  "power-log-col": attr(ValueTag.BegCollection, true, "PWG 5100.22"), // unverified
  "power-meters-col": attr(ValueTag.BegCollection, true, "PWG 5100.22"), // unverified
  "power-state-capabilities-col": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.22",
  ), // unverified
  "power-state-counters-col": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.22",
  ), // unverified
  "power-state-monitor-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.22",
  ), // unverified
  "power-state-transitions-col": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.22",
  ), // unverified
  "power-timeout-policy-col": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.22",
  ), // unverified
  "printer-creation-attributes-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.22",
  ),
  "printer-id": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "printer-resource-ids": attr(ValueTag.Integer, true, "PWG 5100.22"), // unverified
  "printer-service-type": attr(ValueTag.Keyword, false, "PWG 5100.22"),
  "resource-creation-attributes-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.22",
  ), // unverified
  "resource-format": attr(ValueTag.MimeMediaType, false, "PWG 5100.22"),
  "resource-format-supported": attr(
    ValueTag.MimeMediaType,
    true,
    "PWG 5100.22",
  ),
  "resource-id": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "resource-ids": attr(ValueTag.Integer, true, "PWG 5100.22"),
  "resource-info": attr(ValueTag.TextWithoutLanguage, false, "PWG 5100.22"),
  "resource-k-octets": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "resource-name": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.22"),
  "resource-settable-attributes-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.22",
  ),
  "resource-signature": attr(ValueTag.OctetString, true, "PWG 5100.22"), // unverified
  "resource-state": attr(ValueTag.Enum, false, "PWG 5100.22"),
  "resource-state-message": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.22",
  ),
  "resource-state-reasons": attr(ValueTag.Keyword, true, "PWG 5100.22"),
  "resource-states": attr(ValueTag.Enum, true, "PWG 5100.22"),
  "resource-string-version": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.22",
  ),
  "resource-type": attr(ValueTag.Keyword, false, "PWG 5100.22"),
  "resource-type-supported": attr(ValueTag.Keyword, true, "PWG 5100.22"),
  "resource-types": attr(ValueTag.Keyword, true, "PWG 5100.22"),
  "resource-use-count": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "resource-uuid": attr(ValueTag.Uri, false, "PWG 5100.22"),
  "resource-version": attr(ValueTag.OctetString, false, "PWG 5100.22"),
  "system-config-change-date-time": attr(
    ValueTag.DateTime,
    false,
    "PWG 5100.22",
  ),
  "system-config-change-time": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "system-configured-printers": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.22",
    SYSTEM_CONFIGURED_PRINTERS_MEMBERS,
  ),
  "system-configured-resources": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.22",
    SYSTEM_CONFIGURED_RESOURCES_MEMBERS,
  ),
  "system-contact-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.22",
    CONTACT_COL_MEMBERS,
  ),
  "system-current-time": attr(ValueTag.DateTime, false, "PWG 5100.22"),
  "system-default-printer-id": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "system-dns-sd-name": attr(
    ValueTag.NameWithoutLanguage,
    false,
    "PWG 5100.22",
  ),
  "system-firmware-name": attr(
    ValueTag.NameWithoutLanguage,
    true,
    "PWG 5100.22",
  ),
  "system-firmware-patches": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.22",
  ),
  "system-firmware-string-version": attr(
    ValueTag.TextWithoutLanguage,
    true,
    "PWG 5100.22",
  ),
  "system-firmware-version": attr(ValueTag.OctetString, true, "PWG 5100.22"),
  "system-geo-location": attr(ValueTag.Uri, false, "PWG 5100.22"),
  "system-impressions-completed": attr(ValueTag.Integer, false, "PWG 5100.22"), // unverified
  "system-info": attr(ValueTag.TextWithoutLanguage, false, "PWG 5100.22"),
  "system-k-octets-processed": attr(ValueTag.Integer, false, "PWG 5100.22"), // unverified
  "system-location": attr(ValueTag.TextWithoutLanguage, false, "PWG 5100.22"),
  "system-make-and-model": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.22",
  ),
  "system-mandatory-printer-attributes": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.22",
  ), // unverified
  "system-media-sheets-completed": attr(ValueTag.Integer, false, "PWG 5100.22"), // unverified
  "system-message-from-operator": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.22",
  ),
  "system-name": attr(ValueTag.NameWithoutLanguage, false, "PWG 5100.22"),
  "system-owner-col": attr(
    ValueTag.BegCollection,
    false,
    "PWG 5100.22",
    CONTACT_COL_MEMBERS,
  ), // unverified
  "system-pages-completed": attr(ValueTag.Integer, false, "PWG 5100.22"), // unverified
  "system-serial-number": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.22",
  ),
  "system-settable-attributes-supported": attr(
    ValueTag.Keyword,
    true,
    "PWG 5100.22",
  ),
  "system-state": attr(ValueTag.Enum, false, "PWG 5100.22"),
  "system-state-change-date-time": attr(
    ValueTag.DateTime,
    false,
    "PWG 5100.22",
  ),
  "system-state-change-time": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "system-state-message": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "PWG 5100.22",
  ),
  "system-state-reasons": attr(ValueTag.Keyword, true, "PWG 5100.22"),
  "system-strings-languages-supported": attr(
    ValueTag.NaturalLanguage,
    true,
    "PWG 5100.22",
  ),
  "system-strings-uri": attr(ValueTag.Uri, false, "PWG 5100.22"),
  "system-up-time": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "system-uri": attr(ValueTag.Uri, false, "PWG 5100.22"),
  "system-uuid": attr(ValueTag.Uri, false, "PWG 5100.22"),
  "system-xri-supported": attr(
    ValueTag.BegCollection,
    true,
    "PWG 5100.22",
    XRI_SUPPORTED_MEMBERS,
  ),
  "time-at-canceled": attr(ValueTag.Integer, false, "PWG 5100.22"),
  "time-at-installed": attr(ValueTag.Integer, false, "PWG 5100.22"),

  // =========================================================================
  // CUPS Extensions
  // =========================================================================
  "auth-info-required": attr(ValueTag.Keyword, true, "CUPS"),
  "device-uri": attr(ValueTag.Uri, false, "CUPS"),
  "first-index": attr(ValueTag.Integer, false, "CUPS"),
  "job-media-progress": attr(ValueTag.Integer, false, "CUPS"), // unverified
  "job-printer-state-message": attr(
    ValueTag.TextWithoutLanguage,
    false,
    "CUPS",
  ), // unverified
  "job-printer-state-reasons": attr(ValueTag.Keyword, true, "CUPS"), // unverified
  "marker-colors": attr(ValueTag.NameWithoutLanguage, true, "CUPS"),
  "marker-high-levels": attr(ValueTag.Integer, true, "CUPS"),
  "marker-levels": attr(ValueTag.Integer, true, "CUPS"),
  "marker-low-levels": attr(ValueTag.Integer, true, "CUPS"),
  "marker-message": attr(ValueTag.TextWithoutLanguage, false, "CUPS"),
  "marker-names": attr(ValueTag.NameWithoutLanguage, true, "CUPS"),
  "marker-types": keywordOrName(true, "CUPS"),
  "output-mode": attr(ValueTag.Keyword, false, "CUPS"),
  "printer-is-shared": attr(ValueTag.Boolean, false, "CUPS"),
  "printer-type": attr(ValueTag.Enum, false, "CUPS"),
  "printer-type-mask": attr(ValueTag.Enum, false, "CUPS"),
  "urf-supported": attr(ValueTag.Keyword, true, "CUPS"),
};

function buildLookupTables(
  entries: Readonly<Record<string, AttributeDefinition>>,
): {
  readonly tags: Readonly<Record<string, ValueTag>>;
  readonly allDefinitions: Readonly<Record<string, AttributeDefinition>>;
} {
  const tags: Record<string, ValueTag> = {};
  const allDefinitions: Record<string, AttributeDefinition> = {};

  // Register top-level entries first so top-level attributes always take
  // precedence over collection member attributes in flat lookups.
  for (const [name, def] of Object.entries(entries)) {
    tags[name] = def.tag;
    allDefinitions[name] = def;
  }

  const visitMembers = (
    defs: Readonly<Record<string, AttributeDefinition>>,
  ): void => {
    for (const def of Object.values(defs)) {
      if (def.members === undefined) continue;
      for (const [memberName, memberDef] of Object.entries(def.members)) {
        if (!Object.prototype.hasOwnProperty.call(tags, memberName)) {
          tags[memberName] = memberDef.tag;
        }
        const existing = Object.prototype.hasOwnProperty.call(
          allDefinitions,
          memberName,
        )
          ? allDefinitions[memberName]
          : undefined;
        if (
          existing === undefined ||
          (!Object.prototype.hasOwnProperty.call(entries, memberName) &&
            existing.altTags === undefined &&
            memberDef.altTags !== undefined)
        ) {
          allDefinitions[memberName] = memberDef;
        }
      }
      visitMembers(def.members);
    }
  };

  visitMembers(entries);
  return { tags, allDefinitions };
}

const LOOKUP = buildLookupTables(ATTRIBUTES);

/**
 * Collection-only member names that collide with a top-level IPP attribute of
 * a different syntax (e.g. Document Status `pages` is `integer`, whereas
 * `overrides.pages` is `1setOf rangeOfInteger`). At top level these names do
 * not inherit the collection member syntax.
 */
const TOP_LEVEL_AMBIGUOUS_MEMBERS = new Set<string>(["pages"]);

/**
 * Default IPP value tags for all registered top-level and collection member
 * attributes.
 */
export const ATTRIBUTE_TAGS: Readonly<Record<string, ValueTag>> = LOOKUP.tags;

/**
 * Look up an attribute definition in its encoding/decoding context.
 *
 * When `parentDef` is supplied (inside a registered collection), checks
 * `parentDef.members` first before falling back to top-level `ATTRIBUTES`
 * and the flat member table. Inside an unregistered collection
 * (`inCollection === true`), falls back to top-level `ATTRIBUTES` and then the
 * flat member table so known member names (such as `media-type`) keep their
 * registered syntax. At top level (`inCollection === false`), checks
 * `ATTRIBUTES` first and then falls back to the flat member table except for
 * ambiguous collection-only names such as `pages`.
 */
export function resolveAttribute(
  name: string,
  parentDef?: AttributeDefinition,
  inCollection: boolean = parentDef !== undefined,
): AttributeDefinition | undefined {
  if (
    parentDef?.members !== undefined &&
    Object.prototype.hasOwnProperty.call(parentDef.members, name)
  ) {
    return parentDef.members[name];
  }
  if (Object.prototype.hasOwnProperty.call(ATTRIBUTES, name)) {
    return ATTRIBUTES[name];
  }
  if (!inCollection && TOP_LEVEL_AMBIGUOUS_MEMBERS.has(name)) {
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(LOOKUP.allDefinitions, name)
    ? LOOKUP.allDefinitions[name]
    : undefined;
}

/**
 * Look up the attribute definition (tag, `altTags`, `setOf`, spec, and
 * collection `members`) for a known attribute name, or `undefined` if not in
 * the registry.
 *
 * Pass `parent` (e.g. `getAttribute("media-size-name", "finishings-col")` or
 * `getAttribute("pages", "overrides")`) to resolve a collection member under
 * its enclosing collection. Without `parent`, top-level attributes take
 * precedence over collection members.
 */
export function getAttribute(
  name: string,
  parent?: string,
): AttributeDefinition | undefined {
  if (parent !== undefined) {
    const parentDef = Object.prototype.hasOwnProperty.call(
      LOOKUP.allDefinitions,
      parent,
    )
      ? LOOKUP.allDefinitions[parent]
      : undefined;
    if (
      parentDef?.members !== undefined &&
      Object.prototype.hasOwnProperty.call(parentDef.members, name)
    ) {
      return parentDef.members[name];
    }
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(LOOKUP.allDefinitions, name)
    ? LOOKUP.allDefinitions[name]
    : undefined;
}

/**
 * Look up the default IPP value tag for a known attribute name in the flat
 * table (top-level attributes and collection members), or `undefined` if the
 * name is not in the registry.
 *
 * Note: collection-only member names that collide with a different top-level
 * syntax (currently `pages`, which is `1setOf rangeOfInteger` under
 * `overrides` but `integer` as the Document Status attribute) report their
 * collection member tag here (`0x33`), whereas `resolveAttribute("pages")`
 * returns `undefined` at top level so top-level `pages` encodes and decodes as
 * `integer` (`0x21`).
 */
export function getAttributeTag(name: string): ValueTag | undefined {
  return Object.prototype.hasOwnProperty.call(ATTRIBUTE_TAGS, name)
    ? ATTRIBUTE_TAGS[name]
    : undefined;
}
