import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ATTRIBUTES,
  ATTRIBUTE_TAGS,
  DelimiterTag,
  ENUM_TABLES,
  Finishings,
  JOB_STATE_REASONS,
  JobState,
  Operation,
  Orientation,
  PRINTER_STATE_REASONS,
  PRINTER_TYPE_BITS,
  PRINTER_WIFI_STATE_ENUM,
  PrintQuality,
  Printer,
  PrinterState,
  PrinterType,
  PrinterWifiState,
  StatusCode,
  ValueTag,
  decodeRequest,
  decodeResponse,
  encodeRequest,
  encodeResponse,
  enumName,
  enumNames,
  enumValue,
  getAttribute,
  getAttributeTag,
  printerTypeFlags,
  resolveAttribute,
  withEnumNames,
} from "../dist/index.js";
import { okOpGroup, sendIpp, withMockServer } from "./support/mock-printer.js";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n%%EOF\n");
const utf8Decoder = new TextDecoder("utf-8");

function parseFirstWireAttrTag(wire) {
  // Header is 8 bytes, followed by 1-byte group delimiter, then 1-byte value tag.
  return wire[9];
}

function parseWireGroupTags(rawBody) {
  const view = new DataView(
    rawBody.buffer,
    rawBody.byteOffset,
    rawBody.byteLength,
  );
  let pos = 8;
  const groups = [];
  let current = null;
  let lastAttr = null;

  while (pos < rawBody.byteLength) {
    const tag = rawBody[pos++];
    if (tag === DelimiterTag.EndOfAttributes) break;
    if (tag >= 0x01 && tag <= 0x0f) {
      current = new Map();
      groups.push({ tag, attrs: current });
      lastAttr = null;
      continue;
    }
    const nameLen = view.getUint16(pos, false);
    pos += 2;
    const nameBytes = rawBody.subarray(pos, pos + nameLen);
    pos += nameLen;
    const valLen = view.getUint16(pos, false);
    pos += 2;
    pos += valLen;

    if (nameLen > 0) {
      const name = utf8Decoder.decode(nameBytes);
      const list = [tag];
      current.set(name, list);
      lastAttr = list;
    } else if (lastAttr !== null) {
      lastAttr.push(tag);
    }
  }
  return groups;
}

function sampleSingleValue(def, variant = 0) {
  switch (def.tag) {
    case ValueTag.Integer:
      return variant === 0 ? 42 : 84;
    case ValueTag.Boolean:
      return variant === 0;
    case ValueTag.Enum:
      return variant === 0 ? 3 : 4;
    case ValueTag.OctetString:
      return variant === 0
        ? Uint8Array.from([0x01, 0x02, 0xfe])
        : Uint8Array.from([0xaa, 0xbb]);
    case ValueTag.DateTime:
      return variant === 0
        ? new Date("2026-07-19T14:25:36.700Z")
        : new Date("2026-08-20T09:10:11.200Z");
    case ValueTag.Resolution:
      return variant === 0
        ? { x: 600, y: 600, units: "dpi" }
        : { x: 300, y: 300, units: "dpcm" };
    case ValueTag.RangeOfInteger:
      return variant === 0 ? { min: 1, max: 10 } : { min: 2, max: 20 };
    case ValueTag.TextWithoutLanguage:
      return variant === 0 ? "Sample text" : "Second text";
    case ValueTag.NameWithoutLanguage:
      return variant === 0 ? "sample-name" : "second-name";
    case ValueTag.Keyword:
      return variant === 0 ? "sample-keyword" : "second-keyword";
    case ValueTag.Uri:
      return variant === 0
        ? "ipp://printer.local/ipp/print"
        : "ipps://printer.local/ipp/print";
    case ValueTag.UriScheme:
      return variant === 0 ? "ipp" : "ipps";
    case ValueTag.Charset:
      return variant === 0 ? "utf-8" : "us-ascii";
    case ValueTag.NaturalLanguage:
      return variant === 0 ? "en-us" : "fr-fr";
    case ValueTag.MimeMediaType:
      return variant === 0 ? "application/pdf" : "image/pwg-raster";
    case ValueTag.BegCollection: {
      const col = {};
      if (def.members) {
        for (const [memberName, memberDef] of Object.entries(def.members)) {
          col[memberName] = sampleInputForDef(memberDef, variant);
        }
      } else {
        col["x-member"] = variant === 0 ? "ok" : "ok2";
      }
      return col;
    }
    default:
      throw new Error(`Unexpected tag 0x${def.tag.toString(16)}`);
  }
}

function sampleInputForDef(def, variant = 0) {
  if (def.setOf) {
    return [sampleSingleValue(def, variant), sampleSingleValue(def, variant + 1)];
  }
  return sampleSingleValue(def, variant);
}

function expectedDecodedForDef(def, sampleInput) {
  const arr = Array.isArray(sampleInput) ? sampleInput : [sampleInput];
  return arr.map((item) => {
    if (def.tag === ValueTag.BegCollection) {
      const expectedCol = {};
      if (def.members) {
        for (const [memberName, memberDef] of Object.entries(def.members)) {
          expectedCol[memberName] = expectedDecodedForDef(
            memberDef,
            item[memberName],
          );
        }
      } else {
        expectedCol["x-member"] = [item["x-member"]];
      }
      return expectedCol;
    }
    return item;
  });
}

describe("IPP attribute registry", () => {
  it("encodes a sample value with the registered wire tag and decodes back unchanged for every registry entry", () => {
    const entries = Object.entries(ATTRIBUTES);
    assert.ok(entries.length >= 250, `expected >= 250 entries, got ${entries.length}`);

    for (const [name, def] of entries) {
      const sample = sampleInputForDef(def);
      const wire = encodeResponse({
        statusCode: StatusCode.SuccessfulOk,
        groups: [
          {
            tag: DelimiterTag.PrinterAttributes,
            attributes: { [name]: sample },
          },
        ],
      });

      assert.equal(
        parseFirstWireAttrTag(wire),
        def.tag,
        `Attribute "${name}" (${def.spec}): expected wire tag 0x${def.tag.toString(16)}`,
      );

      const decoded = decodeResponse(wire);
      const actual = decoded.groups[0].attributes[name];
      const expected = expectedDecodedForDef(def, sample);
      assert.deepEqual(
        actual,
        expected,
        `Attribute "${name}" (${def.spec}) did not round-trip unchanged`,
      );
    }
  });

  it("has no tag conflicts across top-level and nested collection member definitions and guards prototype keys", () => {
    const seen = new Map();
    const walk = (defs, pathPrefix) => {
      for (const [name, def] of Object.entries(defs)) {
        const prev = seen.get(name);
        if (prev !== undefined) {
          assert.equal(
            def.tag,
            prev.tag,
            `Tag mismatch for "${name}" at ${pathPrefix}: 0x${def.tag.toString(16)} vs 0x${prev.tag.toString(16)} (${prev.where})`,
          );
          // media-size-name is intentionally keyword-only in finishings-col
          // (PWG 5100.1) and keyword | name in media-col (PWG 5100.7).
          if (name !== "media-size-name") {
            assert.deepEqual(
              def.altTags ?? [],
              prev.altTags ?? [],
              `altTags mismatch for "${name}" at ${pathPrefix} vs ${prev.where}`,
            );
          }
        } else {
          seen.set(name, { tag: def.tag, altTags: def.altTags, where: pathPrefix });
        }
        assert.equal(ATTRIBUTE_TAGS[name], def.tag);
        assert.equal(getAttributeTag(name), def.tag);
        assert.equal(getAttribute(name)?.tag, def.tag);
        if (def.members) {
          walk(def.members, `${pathPrefix}${name}.`);
        }
      }
    };
    walk(ATTRIBUTES, "");

    for (const key of ["__proto__", "toString", "constructor", "x-unregistered"]) {
      assert.equal(getAttribute(key), undefined);
      assert.equal(getAttributeTag(key), undefined);
      assert.equal(resolveAttribute(key), undefined);
    }
  });

  it("matches the spec syntax and setOf flag for 40 hand-written spot checks across all specs", () => {
    const spotChecks = [
      // RFC 8011 §4 & §5
      ["attributes-charset", ValueTag.Charset, false, "RFC 8011"],
      ["attributes-natural-language", ValueTag.NaturalLanguage, false, "RFC 8011"],
      ["printer-uri", ValueTag.Uri, false, "RFC 8011"],
      ["document-format", ValueTag.MimeMediaType, false, "RFC 8011"],
      ["requested-attributes", ValueTag.Keyword, true, "RFC 8011"],
      ["copies-supported", ValueTag.RangeOfInteger, false, "RFC 8011"],
      ["finishings", ValueTag.Enum, true, "RFC 8011"],
      ["page-ranges", ValueTag.RangeOfInteger, true, "RFC 8011"],
      ["page-ranges-supported", ValueTag.Boolean, false, "RFC 8011"],
      ["printer-resolution-supported", ValueTag.Resolution, true, "RFC 8011"],
      ["date-time-at-creation", ValueTag.DateTime, false, "RFC 8011"],
      ["reference-uri-schemes-supported", ValueTag.UriScheme, true, "RFC 8011"],
      ["operations-supported", ValueTag.Enum, true, "RFC 8011"],
      ["printer-state", ValueTag.Enum, false, "RFC 8011"],
      // PWG 5100.1 (finishings)
      ["finishings-col", ValueTag.BegCollection, true, "PWG 5100.1"],
      ["finishings-col-supported", ValueTag.Keyword, true, "PWG 5100.1"],
      ["job-pages-per-set", ValueTag.Integer, false, "PWG 5100.1"],
      ["printer-finisher", ValueTag.OctetString, true, "PWG 5100.1"],
      // PWG 5100.2 (output-bin)
      ["output-bin", ValueTag.Keyword, false, "PWG 5100.2"],
      ["output-bin-supported", ValueTag.Keyword, true, "PWG 5100.2"],
      // PWG 5100.3 (production printing)
      ["media-col", ValueTag.BegCollection, false, "PWG 5100.3"],
      ["media-col-ready", ValueTag.BegCollection, true, "PWG 5100.3"],
      ["cover-front", ValueTag.BegCollection, false, "PWG 5100.3"],
      ["x-image-shift-supported", ValueTag.RangeOfInteger, false, "PWG 5100.3"],
      // PWG 5100.6 (page overrides)
      ["overrides", ValueTag.BegCollection, true, "PWG 5100.6"],
      ["overrides-supported", ValueTag.Keyword, true, "PWG 5100.6"],
      // PWG 5100.7 (job extensions)
      ["document-format-details", ValueTag.BegCollection, true, "PWG 5100.7"],
      ["print-scaling", ValueTag.Keyword, false, "PWG 5100.7"],
      ["job-pages-col", ValueTag.BegCollection, false, "PWG 5100.7"],
      // PWG 5100.9 (printer state extensions)
      ["printer-alert", ValueTag.OctetString, true, "PWG 5100.9"],
      ["printer-alert-description", ValueTag.TextWithoutLanguage, true, "PWG 5100.9"],
      // PWG 5100.11 (enterprise)
      ["job-password", ValueTag.OctetString, false, "PWG 5100.11"],
      ["job-save-disposition", ValueTag.BegCollection, false, "PWG 5100.11"],
      // PWG 5100.13 (JPS3 / IPP Everywhere)
      ["job-constraints-supported", ValueTag.BegCollection, true, "PWG 5100.13"],
      ["printer-icc-profiles", ValueTag.BegCollection, true, "PWG 5100.13"],
      // PWG 5100.14 (IPP Everywhere v2)
      ["pwg-raster-document-resolution-supported", ValueTag.Resolution, true, "PWG 5100.14"],
      // PWG 5100.22 (System Service)
      ["system-configured-printers", ValueTag.BegCollection, true, "PWG 5100.22"],
      ["system-state", ValueTag.Enum, false, "PWG 5100.22"],
      // CUPS
      ["printer-type", ValueTag.Enum, false, "CUPS"],
      ["marker-names", ValueTag.NameWithoutLanguage, true, "CUPS"],
    ];

    assert.equal(spotChecks.length, 40);
    for (const [name, expectedTag, expectedSetOf, expectedSpec] of spotChecks) {
      const def = ATTRIBUTES[name];
      assert.ok(def !== undefined, `Expected "${name}" in ATTRIBUTES`);
      assert.equal(def.tag, expectedTag, `${name}: tag`);
      assert.equal(def.setOf, expectedSetOf, `${name}: setOf`);
      assert.equal(def.spec, expectedSpec, `${name}: spec`);

      const wire = encodeResponse({
        statusCode: StatusCode.SuccessfulOk,
        groups: [
          {
            tag: DelimiterTag.PrinterAttributes,
            attributes: { [name]: sampleInputForDef(def) },
          },
        ],
      });
      assert.equal(parseFirstWireAttrTag(wire), expectedTag, `${name}: wire tag`);
    }
  });

  it("decodes CUPS nameWithoutLanguage and nameWithLanguage values on keyword | name attributes as plain values", () => {
    const responseWire = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      requestId: 77,
      groups: [
        okOpGroup(),
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: {
            "media-default": {
              tag: ValueTag.NameWithoutLanguage,
              value: "custom_letter_8.5x11in",
            },
            "media-supported": [
              "na_letter_8.5x11in",
              {
                tag: ValueTag.NameWithoutLanguage,
                value: "custom_badge_3x5in",
              },
              {
                tag: ValueTag.NameWithLanguage,
                value: { lang: "en-us", value: "Company Letterhead" },
              },
            ],
            "job-sheets-default": {
              tag: ValueTag.NameWithoutLanguage,
              value: "none",
            },
            "job-sheets-supported": [
              { tag: ValueTag.NameWithoutLanguage, value: "none" },
              { tag: ValueTag.NameWithoutLanguage, value: "classified" },
              { tag: ValueTag.NameWithoutLanguage, value: "confidential" },
            ],
            "output-bin-default": {
              tag: ValueTag.NameWithoutLanguage,
              value: "tray-top",
            },
            "media-col-default": {
              "media-type": {
                tag: ValueTag.NameWithoutLanguage,
                value: "custom-glossy",
              },
              "media-source": {
                tag: ValueTag.NameWithoutLanguage,
                value: "manual-feed",
              },
            },
            // Strictly keyword (not keyword | name): mismatched NameWithoutLanguage stays tagged.
            "sides-default": {
              tag: ValueTag.NameWithoutLanguage,
              value: "one-sided",
            },
          },
        },
      ],
    });

    const decoded = decodeResponse(responseWire);
    const printer = decoded.groups[1].attributes;

    assert.deepEqual(printer["media-default"], ["custom_letter_8.5x11in"]);
    assert.deepEqual(printer["media-supported"], [
      "na_letter_8.5x11in",
      "custom_badge_3x5in",
      { lang: "en-us", value: "Company Letterhead" },
    ]);
    assert.deepEqual(printer["job-sheets-default"], ["none"]);
    assert.deepEqual(printer["job-sheets-supported"], [
      "none",
      "classified",
      "confidential",
    ]);
    assert.deepEqual(printer["output-bin-default"], ["tray-top"]);
    assert.deepEqual(printer["media-col-default"], [
      {
        "media-type": ["custom-glossy"],
        "media-source": ["manual-feed"],
      },
    ]);
    assert.deepEqual(printer["sides-default"], [
      { tag: ValueTag.NameWithoutLanguage, value: "one-sided" },
    ]);

    // Verify registry records altTags for keyword | name attributes and re-encoding
    // a decoded NameWithLanguage under media-supported emits NameWithLanguage.
    for (const name of [
      "media",
      "media-default",
      "media-supported",
      "job-sheets",
      "job-sheets-default",
      "job-sheets-supported",
      "output-bin",
      "output-bin-default",
      "output-bin-supported",
      "media-type",
      "media-source",
    ]) {
      const def = getAttribute(name);
      assert.ok(def?.altTags?.includes(ValueTag.NameWithoutLanguage), `${name}: missing NameWithoutLanguage altTag`);
      assert.ok(def?.altTags?.includes(ValueTag.NameWithLanguage), `${name}: missing NameWithLanguage altTag`);
    }

    const reencoded = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      requestId: 77,
      groups: decoded.groups,
    });
    const reencodedTags = parseWireGroupTags(reencoded)[1].attrs;
    // NameWithoutLanguage under keyword | name decodes as plain string and
    // re-encodes as Keyword; NameWithLanguage preserves NameWithLanguage;
    // mismatched NameWithoutLanguage under strictly keyword sides-default
    // preserves NameWithoutLanguage via { tag, value }.
    assert.deepEqual(reencodedTags.get("media-default"), [ValueTag.Keyword]);
    assert.deepEqual(reencodedTags.get("media-supported"), [
      ValueTag.Keyword,
      ValueTag.Keyword,
      ValueTag.NameWithLanguage,
    ]);
    assert.deepEqual(reencodedTags.get("job-sheets-default"), [
      ValueTag.Keyword,
    ]);
    assert.deepEqual(reencodedTags.get("sides-default"), [
      ValueTag.NameWithoutLanguage,
    ]);

    const redecoded = decodeResponse(reencoded);
    assert.deepEqual(redecoded.groups[1].attributes["media-supported"], [
      "na_letter_8.5x11in",
      "custom_badge_3x5in",
      { lang: "en-us", value: "Company Letterhead" },
    ]);
    assert.deepEqual(redecoded.groups[1].attributes["sides-default"], [
      { tag: ValueTag.NameWithoutLanguage, value: "one-sided" },
    ]);
  });

  it("matches hard-coded IANA wire tags, setOf flags, renames, and scoped collection lookup", () => {
    const hardCodedChecks = [
      // PWG 5100.13 additions
      ["job-error-action", ValueTag.Keyword, false, "PWG 5100.13", "abort-job"],
      ["job-error-action-default", ValueTag.Keyword, false, "PWG 5100.13", "abort-job"],
      ["job-error-action-supported", ValueTag.Keyword, true, "PWG 5100.13", ["abort-job", "cancel-job"]],
      ["print-color-mode-actual", ValueTag.Keyword, true, "PWG 5100.13", ["color"]],
      ["print-processing-attributes-supported", ValueTag.Keyword, true, "PWG 5100.13", ["copies"]],
      ["requesting-user-uri-schemes-supported", ValueTag.UriScheme, true, "PWG 5100.13", ["mailto"]],
      ["device-uuid", ValueTag.Uri, false, "PWG 5100.13", "urn:uuid:12345678-1234-1234-1234-1234567890ab"],
      ["notify-subscription-uuid", ValueTag.Uri, false, "PWG 5100.13", "urn:uuid:12345678-1234-1234-1234-1234567890ac"],
      ["notify-subscriber-user-uri", ValueTag.Uri, false, "PWG 5100.13", "mailto:user@example.com"],
      ["printer-wifi-state", ValueTag.Enum, false, "PWG 5100.13", PrinterWifiState.On],
      // PWG 5100.3 additions & syntax fixes
      ["job-complete-before", ValueTag.Keyword, false, "PWG 5100.3", "evening"],
      ["job-complete-before-supported", ValueTag.Keyword, true, "PWG 5100.3", ["day-time", "evening"]],
      ["job-complete-before-time", ValueTag.DateTime, false, "PWG 5100.3", new Date("2026-07-19T14:25:36.000Z")],
      ["image-orientation", ValueTag.Enum, false, "PWG 5100.3", Orientation.Landscape],
      ["image-orientation-default", ValueTag.Enum, false, "PWG 5100.3", Orientation.Portrait],
      ["image-orientation-supported", ValueTag.Enum, true, "PWG 5100.3", [Orientation.Portrait, Orientation.Landscape]],
      ["date-time-at-completed-estimated", ValueTag.DateTime, false, "PWG 5100.3", new Date("2026-07-19T14:30:00.000Z")],
      ["date-time-at-processing-estimated", ValueTag.DateTime, false, "PWG 5100.3", new Date("2026-07-19T14:26:00.000Z")],
      ["job-phone-number-scheme-supported", ValueTag.UriScheme, true, "PWG 5100.3", ["tel"]],
      ["force-front-side-supported", ValueTag.RangeOfInteger, false, "PWG 5100.3", { min: 1, max: 100 }],
      ["media-hole-count-supported", ValueTag.RangeOfInteger, true, "PWG 5100.3", [{ min: 0, max: 5 }]],
      ["media-order-count-supported", ValueTag.RangeOfInteger, true, "PWG 5100.3", [{ min: 1, max: 10 }]],
      ["media-weight-metric-supported", ValueTag.RangeOfInteger, true, "PWG 5100.3", [{ min: 60, max: 300 }]],
      // PWG 5100.7 additions & renames
      ["document-natural-language-default", ValueTag.NaturalLanguage, false, "PWG 5100.7", "en-us"],
      ["document-natural-language-supported", ValueTag.NaturalLanguage, true, "PWG 5100.7", ["en-us", "fr-fr"]],
      ["job-history-attributes-configured", ValueTag.Keyword, true, "PWG 5100.7", ["job-id"]],
      ["job-history-attributes-supported", ValueTag.Keyword, true, "PWG 5100.7", ["job-id", "job-name"]],
      ["print-content-optimize-actual", ValueTag.Keyword, true, "PWG 5100.7", ["text"]],
      ["job-impressions-completed-col", ValueTag.BegCollection, false, "PWG 5100.7", { monochrome: 3 }],
      ["job-media-sheets-completed-col", ValueTag.BegCollection, false, "PWG 5100.7", { monochrome: 2 }],
      ["job-pages-completed-col", ValueTag.BegCollection, false, "PWG 5100.7", { monochrome: 4 }],
      ["errors-count", ValueTag.Integer, false, "PWG 5100.7", 0],
      ["warnings-count", ValueTag.Integer, false, "PWG 5100.7", 1],
      // PWG 5100.11 additions & fixes
      ["parent-job-uuid", ValueTag.Uri, false, "PWG 5100.11", "urn:uuid:12345678-1234-1234-1234-1234567890ad"],
      ["printer-asset-tag", ValueTag.NameWithoutLanguage, false, "PWG 5100.11", "ASSET-001"],
      ["printer-storage", ValueTag.OctetString, true, "PWG 5100.11", [Uint8Array.from([0x61, 0x62])]],
      ["job-storage-access-supported", ValueTag.Keyword, true, "PWG 5100.11", ["owner", "group"]],
      ["job-release-action", ValueTag.Keyword, false, "PWG 5100.11", "print"],
      ["job-release-action-default", ValueTag.Keyword, false, "PWG 5100.11", "print"],
      ["job-release-action-supported", ValueTag.Keyword, true, "PWG 5100.11", ["print", "cancel"]],
      // PWG 5100.1 fixes & additions
      ["finishings-col-default", ValueTag.BegCollection, true, "PWG 5100.1", [{ "finishing-template": "staple" }]],
      ["baling-type-supported", ValueTag.Keyword, true, "PWG 5100.1", ["band"]],
      ["coating-type-supported", ValueTag.Keyword, true, "PWG 5100.1", ["glossy"]],
      ["laminating-type-supported", ValueTag.Keyword, true, "PWG 5100.1", ["glossy"]],
      ["job-copies", ValueTag.Integer, false, "PWG 5100.1", 2],
      ["job-copies-default", ValueTag.Integer, false, "PWG 5100.1", 1],
      ["job-copies-supported", ValueTag.RangeOfInteger, false, "PWG 5100.1", { min: 1, max: 999 }],
      ["job-copies-actual", ValueTag.Integer, true, "PWG 5100.1", [2]],
      // PWG 5100.3 additions
      ["job-cover-back", ValueTag.BegCollection, false, "PWG 5100.3", { "cover-type": "no-cover" }],
      ["job-cover-front", ValueTag.BegCollection, false, "PWG 5100.3", { "cover-type": "print-front" }],
      ["pages-per-subset", ValueTag.Integer, true, "PWG 5100.3", [4]],
      ["pages-per-subset-supported", ValueTag.Boolean, false, "PWG 5100.3", true],
      // PWG 5100.5 Document Object
      ["document-number", ValueTag.Integer, false, "PWG 5100.5", 1],
      ["document-state", ValueTag.Enum, false, "PWG 5100.5", 3],
      ["document-state-message", ValueTag.TextWithoutLanguage, false, "PWG 5100.5", "Pending"],
      ["document-state-reasons", ValueTag.Keyword, true, "PWG 5100.5", ["none"]],
      // PWG 5100.11 font-* & enterprise additions
      ["font-name-requested", ValueTag.NameWithoutLanguage, false, "PWG 5100.11", "Courier"],
      ["font-name-requested-default", ValueTag.NameWithoutLanguage, false, "PWG 5100.11", "Courier"],
      ["font-name-requested-supported", ValueTag.NameWithoutLanguage, true, "PWG 5100.11", ["Courier", "Helvetica"]],
      ["font-size-requested", ValueTag.Integer, false, "PWG 5100.11", 12],
      ["font-size-requested-default", ValueTag.Integer, false, "PWG 5100.11", 10],
      ["font-size-requested-supported", ValueTag.Integer, true, "PWG 5100.11", [10, 12]],
      ["parent-job-id", ValueTag.Integer, false, "PWG 5100.11", 42],
      ["printer-storage-description", ValueTag.TextWithoutLanguage, true, "PWG 5100.11", ["Internal SSD"]],
      // PWG 5100.13 / 5100.14 / 5100.16 additions
      ["charge-info-message", ValueTag.TextWithoutLanguage, false, "PWG 5100.16", "$0.05/page"],
      ["job-authorization-uri", ValueTag.Uri, false, "PWG 5100.16", "https://auth.example/token"],
      ["media-source-feed-direction-supported", ValueTag.Keyword, true, "PWG 5100.13", ["short-edge-first"]],
      ["media-source-feed-orientation-supported", ValueTag.Enum, true, "PWG 5100.13", [Orientation.Portrait]],
      ["document-privacy-attributes", ValueTag.Keyword, true, "PWG 5100.14", ["default"]],
      ["document-privacy-scope", ValueTag.Keyword, false, "PWG 5100.14", "default"],
      // PWG 5100.22 renames
      ["power-log-col", ValueTag.BegCollection, true, "PWG 5100.22", [{ "x-id": 1 }]],
      ["power-state-monitor-col", ValueTag.BegCollection, false, "PWG 5100.22", { "x-state": 1 }],
      // CUPS relabels
      ["job-media-progress", ValueTag.Integer, false, "CUPS", 50],
      ["job-printer-state-message", ValueTag.TextWithoutLanguage, false, "CUPS", "Ready"],
      ["job-printer-state-reasons", ValueTag.Keyword, true, "CUPS", ["none"]],
    ];

    for (const [name, expectedTag, expectedSetOf, expectedSpec, sample] of hardCodedChecks) {
      const def = ATTRIBUTES[name];
      assert.ok(def !== undefined, `Expected "${name}" in ATTRIBUTES`);
      assert.equal(def.tag, expectedTag, `${name}: tag`);
      assert.equal(def.setOf, expectedSetOf, `${name}: setOf`);
      assert.equal(def.spec, expectedSpec, `${name}: spec`);

      const wire = encodeResponse({
        statusCode: StatusCode.SuccessfulOk,
        groups: [{ tag: DelimiterTag.PrinterAttributes, attributes: { [name]: sample } }],
      });
      assert.equal(parseFirstWireAttrTag(wire), expectedTag, `${name}: wire tag`);
    }

    // Old made-up / withdrawn names are absent
    for (const removed of [
      "job-impressions-col-completed",
      "job-media-sheets-col-completed",
      "job-pages-col-completed",
      "job-errors-count",
      "job-warnings-count",
      "job-finishings-col-database",
      "force-front-side-default",
      "media-input-tray-check-default",
      "media-input-tray-check-supported",
      "separator-sheets-type-supported",
      "job-impressions-completed-current-copy",
      "job-pages-completed-current-copy",
      "job-retain-until-interval-default",
      "job-save-disposition-default",
      "job-save-disposition-supported",
      "printer-service-type-supported",
      "resource-k-octets-supported",
      "system-icons",
      "system-more-info",
      "system-operations-supported",
      "system-organization",
      "system-organizational-unit",
      "system-power-log-col",
      "profile-url",
    ]) {
      assert.equal(getAttribute(removed), undefined, `Expected "${removed}" to be absent`);
    }

    // Renamed collection members
    assert.equal(getAttribute("profile-uri", "printer-icc-profiles")?.tag, ValueTag.Uri);
    assert.equal(getAttribute("job-storage-access", "job-storage")?.tag, ValueTag.Keyword);
    assert.equal(getAttribute("job-storage-access", "job-storage")?.setOf, false);

    // keyword | name attributes (printer-kind, finishings-col members) decode
    // NameWithoutLanguage as plain strings, while keyword-only attributes
    // (finishings-col/media-size-name, job-release-action) preserve { tag, value }.
    const kwNameWire = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        okOpGroup(),
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: {
            "printer-kind": [
              "document",
              { tag: ValueTag.NameWithoutLanguage, value: "Custom kind" },
            ],
            "baling-type-supported": { tag: ValueTag.NameWithoutLanguage, value: "custom-band" },
            "coating-type-supported": { tag: ValueTag.NameWithoutLanguage, value: "custom-coat" },
            "laminating-type-supported": { tag: ValueTag.NameWithoutLanguage, value: "custom-lam" },
            "finishings-col-default": {
              baling: { "baling-type": { tag: ValueTag.NameWithoutLanguage, value: "custom-band" } },
              binding: { "binding-type": { tag: ValueTag.NameWithoutLanguage, value: "custom-bind" } },
              coating: { "coating-type": { tag: ValueTag.NameWithoutLanguage, value: "custom-coat" } },
              laminating: { "laminating-type": { tag: ValueTag.NameWithoutLanguage, value: "custom-lam" } },
              trimming: { "trimming-type": { tag: ValueTag.NameWithoutLanguage, value: "custom-trim" } },
              "media-size-name": { tag: ValueTag.NameWithoutLanguage, value: "custom-finishing-size" },
            },
            "media-col-default": {
              "media-size-name": { tag: ValueTag.NameWithoutLanguage, value: "custom-media-size" },
            },
            "job-release-action-default": {
              tag: ValueTag.NameWithoutLanguage,
              value: "print",
            },
          },
        },
      ],
    });
    const kwNameDecoded = decodeResponse(kwNameWire).groups[1].attributes;
    assert.deepEqual(kwNameDecoded["printer-kind"], ["document", "Custom kind"]);
    assert.deepEqual(kwNameDecoded["baling-type-supported"], ["custom-band"]);
    assert.deepEqual(kwNameDecoded["coating-type-supported"], ["custom-coat"]);
    assert.deepEqual(kwNameDecoded["laminating-type-supported"], ["custom-lam"]);
    assert.deepEqual(kwNameDecoded["finishings-col-default"], [
      {
        baling: [{ "baling-type": ["custom-band"] }],
        binding: [{ "binding-type": ["custom-bind"] }],
        coating: [{ "coating-type": ["custom-coat"] }],
        laminating: [{ "laminating-type": ["custom-lam"] }],
        trimming: [{ "trimming-type": ["custom-trim"] }],
        // finishings-col/media-size-name is keyword only -> NameWithoutLanguage stays tagged
        "media-size-name": [
          { tag: ValueTag.NameWithoutLanguage, value: "custom-finishing-size" },
        ],
      },
    ]);
    // media-col/media-size-name is keyword | name -> NameWithoutLanguage decodes plain
    assert.deepEqual(kwNameDecoded["media-col-default"], [
      { "media-size-name": ["custom-media-size"] },
    ]);
    // job-release-action* is keyword only -> NameWithoutLanguage stays tagged
    assert.deepEqual(kwNameDecoded["job-release-action-default"], [
      { tag: ValueTag.NameWithoutLanguage, value: "print" },
    ]);

    // Scoped lookup: top-level Document Status `pages` (integer) is not shadowed
    // by `overrides.pages` (rangeOfInteger).
    const docStatusWire = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        okOpGroup(),
        {
          tag: DelimiterTag.DocumentAttributes,
          attributes: {
            pages: 12,
            overrides: {
              pages: { min: 1, max: 3 },
            },
          },
        },
      ],
    });
    const docStatusTags = parseWireGroupTags(docStatusWire)[1].attrs;
    assert.deepEqual(docStatusTags.get("pages"), [ValueTag.Integer]);
    const docStatusDecoded = decodeResponse(docStatusWire).groups[1].attributes;
    assert.deepEqual(docStatusDecoded["pages"], [12]);
    assert.deepEqual(docStatusDecoded["overrides"], [
      { pages: [{ min: 1, max: 3 }] },
    ]);

    // An integer inside overrides.pages mismatches RangeOfInteger and stays tagged.
    const badOverrideWire = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            overrides: {
              pages: { tag: ValueTag.Integer, value: 12 },
            },
          },
        },
      ],
    });
    assert.deepEqual(decodeRequest(badOverrideWire).groups[0].attributes["overrides"], [
      { pages: [{ tag: ValueTag.Integer, value: 12 }] },
    ]);
  });

  it("preserves registered tags for member names under unregistered collections and at top level (byte-identical round-trip)", () => {
    const original = encodeRequest({
      operation: Operation.PrintJob,
      requestId: 42,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "x-vendor-col": {
              "media-type": { tag: ValueTag.Keyword, value: "stationery" },
              "media-source": { tag: ValueTag.Keyword, value: "main" },
              "media-color": { tag: ValueTag.Keyword, value: "white" },
            },
            "media-type": { tag: ValueTag.Keyword, value: "stationery" },
            "media-source": { tag: ValueTag.Keyword, value: "main" },
            "media-color": { tag: ValueTag.Keyword, value: "white" },
            "finishing-template": { tag: ValueTag.Keyword, value: "staple" },
          },
        },
      ],
    });

    const decoded = decodeRequest(original);
    assert.deepEqual(decoded.groups[0].attributes["x-vendor-col"], [
      {
        "media-type": ["stationery"],
        "media-source": ["main"],
        "media-color": ["white"],
      },
    ]);
    assert.deepEqual(decoded.groups[0].attributes["media-type"], ["stationery"]);
    assert.deepEqual(decoded.groups[0].attributes["finishing-template"], ["staple"]);

    const reencoded = encodeRequest({
      operation: Operation.PrintJob,
      requestId: 42,
      groups: decoded.groups,
    });
    assert.deepEqual(reencoded, original);

    // Untagged encoding of unregistered collection member and top-level member names
    // uses the registered Keyword tag (0x44), not TextWithoutLanguage (0x41).
    const untagged = encodeRequest({
      operation: Operation.PrintJob,
      requestId: 42,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "x-vendor-col": {
              "media-type": "stationery",
              "media-source": "main",
              "media-color": "white",
            },
            "media-type": "stationery",
            "media-source": "main",
            "media-color": "white",
            "finishing-template": "staple",
          },
        },
      ],
    });
    assert.deepEqual(untagged, original);
  });

  it("encodes font-name-requested, job-copies, job-cover-*, and document-state with spec wire tags", async () => {
    const wire = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "font-name-requested": "Courier",
            "font-size-requested": 12,
            "job-copies": 2,
            "job-cover-front": { "cover-type": "print-front" },
            "job-cover-back": { "cover-type": "no-cover" },
            "document-state": 3,
          },
        },
      ],
    });
    const tags = parseWireGroupTags(wire)[0].attrs;
    assert.deepEqual(tags.get("font-name-requested"), [
      ValueTag.NameWithoutLanguage,
    ]);
    assert.deepEqual(tags.get("font-size-requested"), [ValueTag.Integer]);
    assert.deepEqual(tags.get("job-copies"), [ValueTag.Integer]);
    assert.deepEqual(tags.get("job-cover-front"), [
      ValueTag.BegCollection,
      ValueTag.MemberAttrName,
      ValueTag.Keyword,
      ValueTag.EndCollection,
    ]);
    assert.deepEqual(tags.get("job-cover-back"), [
      ValueTag.BegCollection,
      ValueTag.MemberAttrName,
      ValueTag.Keyword,
      ValueTag.EndCollection,
    ]);
    assert.deepEqual(tags.get("document-state"), [ValueTag.Enum]);

    // execute() resolves readable enum name for document-state and encodes Enum (0x23)
    const received = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        received.push({ decoded, wireGroups: parseWireGroupTags(rawBody) });
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup()],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        await printer.execute(Operation.ValidateJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: { "printer-uri": printer.uri },
          },
          {
            tag: DelimiterTag.DocumentAttributes,
            attributes: { "document-state": "pending" },
          },
        ]);
      },
    );
    assert.deepEqual(received[0].decoded.groups[1].attributes["document-state"], [3]);
    assert.deepEqual(received[0].wireGroups[1].attrs.get("document-state"), [
      ValueTag.Enum,
    ]);
  });

  it("validates every // unverified entry in src/attributes.ts resolves to a registered attribute with a valid spec", () => {
    const repoRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
    );
    const src = fs.readFileSync(
      path.join(repoRoot, "src", "attributes.ts"),
      "utf8",
    );
    const lines = src.split("\n");
    const bySpec = {};
    let total = 0;

    for (let i = 0; i < lines.length; i++) {
      if (/^\s*\*/.test(lines[i]) || !lines[i].includes("// unverified")) {
        continue;
      }
      let start = i;
      while (
        start > 0 &&
        !/^\s+(?:"[a-z0-9-]+"|[a-z0-9-]+)\s*:\s*(?:attr|keywordOrName)\(/.test(
          lines[start],
        )
      ) {
        start--;
      }
      const match =
        /^\s+"?([a-z0-9-]+)"?\s*:\s*(?:attr|keywordOrName)\(/.exec(
          lines[start],
        );
      assert.ok(
        match !== null,
        `Could not resolve attribute name for // unverified on line ${i + 1}`,
      );
      const name = match[1];
      const def = getAttribute(name);
      assert.ok(
        def !== undefined,
        `// unverified attribute "${name}" (line ${i + 1}) not found in registry`,
      );
      assert.ok(
        typeof def.spec === "string" && def.spec.length > 0,
        `// unverified attribute "${name}" missing spec`,
      );
      (bySpec[def.spec] ??= []).push(name);
      total += 1;
    }

    assert.ok(total > 0, "expected at least one // unverified entry");
    for (const [spec, names] of Object.entries(bySpec)) {
      assert.equal(
        new Set(names).size,
        names.length,
        `duplicate // unverified attribute under ${spec}`,
      );
    }
  });
});

describe("enum tables and lookup helpers", () => {
  it("round-trips enumName and enumValue for every entry in every enum table", () => {
    const tableNames = Object.keys(ENUM_TABLES);
    assert.ok(tableNames.includes("operations-supported"));
    assert.ok(tableNames.includes("printer-state"));
    assert.ok(tableNames.includes("job-state"));
    assert.ok(tableNames.includes("document-state"));
    assert.ok(tableNames.includes("resource-state"));
    assert.ok(tableNames.includes("finishings"));
    assert.ok(tableNames.includes("orientation-requested"));
    assert.ok(tableNames.includes("media-source-feed-orientation"));
    assert.ok(tableNames.includes("print-quality"));
    assert.ok(tableNames.includes("client-type"));
    assert.ok(tableNames.includes("job-collation-type"));
    assert.ok(tableNames.includes("printer-wifi-state"));
    assert.equal(tableNames.includes("printer-type"), false);

    // Hard-coded spec samples per table (independent of ENUM_TABLES itself)
    const hardCodedEnumSamples = [
      ["operations-supported", 0x0002, "Print-Job"],
      ["operations-supported", 0x000b, "Get-Printer-Attributes"],
      ["operations-supported", 0x003c, "Identify-Printer"],
      ["operations-supported", 0x4002, "CUPS-Get-Printers"],
      ["printer-state", 3, "idle"],
      ["printer-state", 4, "processing"],
      ["printer-state", 5, "stopped"],
      ["job-state", 3, "pending"],
      ["job-state", 5, "processing"],
      ["job-state", 9, "completed"],
      ["document-state", 3, "pending"],
      ["document-state", 5, "processing"],
      ["document-state", 9, "completed"],
      ["resource-state", 3, "pending"],
      ["resource-state", 5, "installed"],
      ["finishings", 3, "none"],
      ["finishings", 4, "staple"],
      ["finishings", 20, "staple-top-left"],
      ["finishings", 93, "fold-half"],
      ["orientation-requested", 3, "portrait"],
      ["orientation-requested", 4, "landscape"],
      ["orientation-requested", 7, "none"],
      ["media-source-feed-orientation", 3, "portrait"],
      ["media-source-feed-orientation", 4, "landscape"],
      ["print-quality", 3, "draft"],
      ["print-quality", 4, "normal"],
      ["print-quality", 5, "high"],
      ["client-type", 3, "application"],
      ["client-type", 4, "operating-system"],
      ["job-collation-type", 3, "uncollated-sheets"],
      ["job-collation-type", 4, "collated-documents"],
      ["printer-wifi-state", 3, "off"],
      ["printer-wifi-state", 6, "cannot-join"],
      ["printer-wifi-state", 8, "on"],
    ];
    for (const [attr, code, expectedName] of hardCodedEnumSamples) {
      assert.equal(enumName(attr, code), expectedName, `enumName(${attr}, ${code})`);
      assert.equal(enumValue(attr, expectedName), code, `enumValue(${attr}, ${expectedName})`);
    }

    let totalEntries = 0;
    for (const [attr, table] of Object.entries(ENUM_TABLES)) {
      const namesList = enumNames(attr);
      assert.ok(Array.isArray(namesList) && namesList.length > 0);
      for (const [rawCode, expectedName] of Object.entries(table)) {
        const code = Number(rawCode);
        assert.equal(
          enumName(attr, code),
          expectedName,
          `enumName(${attr}, ${code})`,
        );
        assert.equal(
          enumValue(attr, expectedName),
          code,
          `enumValue(${attr}, ${expectedName})`,
        );
        assert.ok(namesList.includes(expectedName));
        totalEntries += 1;
      }
    }
    assert.ok(totalEntries >= 200, `expected >= 200 enum entries, got ${totalEntries}`);
  });

  it("resolves -default, -supported, -ready, -actual suffixes and aliases in both directions", () => {
    assert.equal(enumName("print-quality-supported", 5), "high");
    assert.equal(enumValue("print-quality-supported", "high"), 5);
    assert.equal(enumName("print-quality-default", 3), "draft");
    assert.equal(enumValue("print-quality-default", "draft"), 3);
    assert.equal(enumName("print-quality-actual", 4), "normal");

    assert.equal(enumName("orientation-requested-default", 4), "landscape");
    assert.equal(enumValue("orientation-requested-default", "landscape"), 4);
    assert.equal(enumName("orientation-requested-supported", 7), "none");
    assert.equal(enumValue("orientation-requested-supported", "none"), 7);

    assert.equal(enumName("finishings-supported", 4), "staple");
    assert.equal(enumValue("finishings-supported", "staple"), 4);
    assert.equal(enumName("finishings-default", 3), "none");
    assert.equal(enumName("finishings-ready", 20), "staple-top-left");
    assert.equal(enumName("job-finishings-supported", 8), "saddle-stitch");
    assert.equal(enumValue("job-finishings-supported", "saddle-stitch"), 8);

    assert.equal(enumName("operations-supported", Operation.PrintJob), "Print-Job");
    assert.equal(enumValue("operations-supported", "Print-Job"), Operation.PrintJob);
    assert.equal(enumName("operations-supported", 0x001d), undefined);
    assert.equal(enumName("operations-supported", 0x001f), undefined);
    assert.equal(enumName("operations-supported", 0x0021), undefined);
    assert.equal(enumName("system-state", 3), "idle");
    assert.equal(enumName("media-source-feed-orientation", 3), "portrait");
    assert.equal(enumName("image-orientation", 4), "landscape");
    assert.equal(enumValue("image-orientation-default", "landscape"), 4);
    assert.equal(enumName("image-orientation-supported", 5), "reverse-landscape");
    assert.equal(enumName("printer-wifi-state", PrinterWifiState.Off), "off");
    assert.equal(enumValue("printer-wifi-state", "on"), PrinterWifiState.On);
    assert.equal(PRINTER_WIFI_STATE_ENUM[6], "cannot-join");
  });

  it("returns undefined without throwing for unknown attributes, unknown values, or prototype keys", () => {
    assert.equal(enumName("print-quality", 999), undefined);
    assert.equal(enumName("print-quality", Number.NaN), undefined);
    assert.equal(enumName("unknown-attr", 3), undefined);
    assert.equal(enumName("__proto__", 3), undefined);
    assert.equal(enumName("toString", 3), undefined);
    assert.equal(enumName("sides", 3), undefined);
    assert.equal(enumName("job-state-reasons", 3), undefined);
    assert.equal(enumName("printer-state-reasons", 3), undefined);

    assert.equal(enumValue("print-quality", "ultra"), undefined);
    assert.equal(enumValue("print-quality", "__proto__"), undefined);
    assert.equal(enumValue("print-quality", "toString"), undefined);
    assert.equal(enumValue("unknown-attr", "high"), undefined);
    assert.equal(enumValue("__proto__", "high"), undefined);
    assert.equal(enumNames("unknown-attr"), undefined);
    assert.equal(enumNames("__proto__"), undefined);
  });

  it("decodes CUPS printer-type bitmasks via printerTypeFlags (not enumName) and exports state-reasons keywords", () => {
    const multiBitMask =
      PrinterType.Color |
      PrinterType.Duplex |
      PrinterType.Staple |
      PrinterType.Copies |
      PrinterType.Small |
      PrinterType.Variable;

    assert.deepEqual(printerTypeFlags(0), ["local"]);
    assert.deepEqual(printerTypeFlags(PrinterType.Color), ["color"]);
    assert.deepEqual(printerTypeFlags(multiBitMask), [
      "color",
      "duplex",
      "staple",
      "copies",
      "small",
      "variable",
    ]);
    assert.deepEqual(printerTypeFlags(1.5), []);
    assert.equal(PRINTER_TYPE_BITS[PrinterType.Mfp], "mfp");
    assert.equal(PrinterType.ThreeD, 0x08000000);
    assert.equal(PrinterType.Fold, 0x10000000);
    assert.deepEqual(printerTypeFlags(PrinterType.ThreeD | PrinterType.Fold), [
      "3d",
      "fold",
    ]);
    assert.equal("Implicit" in PrinterType, false);
    assert.equal("Delete" in PrinterType, false);

    // CUPS printer-type / printer-type-mask are bitmasks, not scalar enums.
    assert.equal(enumName("printer-type", PrinterType.Color), undefined);
    assert.equal(enumName("printer-type", multiBitMask), undefined);
    assert.equal(enumName("printer-type-mask", PrinterType.Duplex), undefined);
    assert.equal(enumValue("printer-type", "color"), undefined);
    assert.equal(enumNames("printer-type"), undefined);

    const mapped = withEnumNames({
      "printer-type": [PrinterType.Color, multiBitMask],
      "printer-type-mask": [multiBitMask],
      "printer-state": [PrinterState.Idle],
    });
    assert.deepEqual(mapped["printer-type"], [PrinterType.Color, multiBitMask]);
    assert.deepEqual(mapped["printer-type-mask"], [multiBitMask]);
    assert.deepEqual(mapped["printer-state"], ["idle"]);

    assert.ok(JOB_STATE_REASONS.includes("none"));
    assert.ok(JOB_STATE_REASONS.includes("job-printing"));
    assert.ok(JOB_STATE_REASONS.includes("job-completed-successfully"));
    assert.ok(JOB_STATE_REASONS.includes("job-held-for-release"));
    assert.ok(JOB_STATE_REASONS.includes("job-stored"));
    assert.equal(JOB_STATE_REASONS.includes("job-stopped"), false);
    assert.ok(PRINTER_STATE_REASONS.includes("none"));
    assert.ok(PRINTER_STATE_REASONS.includes("media-jam"));
    assert.ok(PRINTER_STATE_REASONS.includes("toner-low"));
    assert.ok(PRINTER_STATE_REASONS.includes("marker-waste-full"));
    assert.ok(PRINTER_STATE_REASONS.includes("resuming"));
    assert.ok(PRINTER_STATE_REASONS.includes("standby"));
    assert.ok(PRINTER_STATE_REASONS.includes("testing"));
    assert.ok(PRINTER_STATE_REASONS.includes("media-path-input-jam"));
    assert.equal(PRINTER_STATE_REASONS.includes("stapler-low"), false);
    assert.equal(
      PRINTER_STATE_REASONS.includes("media-path-input-media-tray-missing"),
      false,
    );
    assert.equal(PRINTER_STATE_REASONS.includes("media-path-tray-full"), false);
  });

  it("PRINTER_STATE_REASONS includes stopping, power-down, media-path-output-jam, and full finisher suffix sets", () => {
    for (const required of [
      "stopping",
      "power-down",
      "power-up",
      "media-path-output-jam",
      "media-path-input-jam",
      "media-path-input-request",
      "configuration-change",
      "unknown",
    ]) {
      assert.ok(
        PRINTER_STATE_REASONS.includes(required),
        `Expected PRINTER_STATE_REASONS to include "${required}"`,
      );
    }

    const finisherPrefixes = [
      "bander",
      "binder",
      "die-cutter",
      "folder",
      "imprinter",
      "inserter",
      "make-envelope",
      "perforater",
      "puncher",
      "separation-cutter",
      "sheet-rotator",
      "slitter",
      "stacker",
      "stapler",
      "stitcher",
      "trimmer",
      "wrapper",
    ];
    const sampleSuffixes = [
      "added",
      "cover-open",
      "jam",
      "life-almost-over",
      "over-temperature",
      "power-saver",
      "unrecoverable-storage-error",
      "warming-up",
    ];
    const reasonSet = new Set(PRINTER_STATE_REASONS);
    assert.equal(reasonSet.size, PRINTER_STATE_REASONS.length, "no duplicate reasons");
    for (const prefix of finisherPrefixes) {
      for (const suffix of sampleSuffixes) {
        const keyword = `${prefix}-${suffix}`;
        assert.ok(
          reasonSet.has(keyword),
          `Expected PRINTER_STATE_REASONS to include "${keyword}"`,
        );
      }
    }
  });

  it("withEnumNames maps known enums recursively without mutating input or dropping unknown numbers", () => {
    const raw = {
      "printer-state": [3],
      "print-quality-supported": [3, 4, 5, 99],
      "orientation-requested-default": [4],
      "finishings-supported": [3, 4, 999],
      "operations-supported": [Operation.PrintJob, 0x7777],
      "sides-supported": ["one-sided", "two-sided-long-edge"],
      "printer-state-reasons": ["none", "toner-low-warning"],
      "copies-default": [1],
      "media-col-default": [
        {
          "media-source-properties": [
            {
              "media-source-feed-direction": ["short-edge-first"],
              "media-source-feed-orientation": [4],
            },
          ],
        },
      ],
    };

    const named = withEnumNames({
      ...raw,
      "image-orientation": [4],
      "printer-wifi-state": [PrinterWifiState.On],
      "document-state": [{ tag: ValueTag.Integer, value: 5 }],
      "print-quality": [
        { tag: ValueTag.Integer, value: 4 },
        { tag: ValueTag.Integer, value: 99 },
      ],
    });
    assert.deepEqual(named["printer-state"], ["idle"]);
    assert.deepEqual(named["image-orientation"], ["landscape"]);
    assert.deepEqual(named["printer-wifi-state"], ["on"]);
    assert.deepEqual(named["document-state"], ["processing"]);
    assert.deepEqual(named["print-quality"], [
      "normal",
      { tag: ValueTag.Integer, value: 99 },
    ]);
    assert.deepEqual(named["print-quality-supported"], [
      "draft",
      "normal",
      "high",
      99,
    ]);
    assert.deepEqual(named["orientation-requested-default"], ["landscape"]);
    assert.deepEqual(named["finishings-supported"], ["none", "staple", 999]);
    assert.deepEqual(named["operations-supported"], ["Print-Job", 0x7777]);
    assert.deepEqual(named["sides-supported"], [
      "one-sided",
      "two-sided-long-edge",
    ]);
    assert.deepEqual(named["printer-state-reasons"], [
      "none",
      "toner-low-warning",
    ]);
    assert.deepEqual(named["copies-default"], [1]);
    assert.deepEqual(named["media-col-default"], [
      {
        "media-source-properties": [
          {
            "media-source-feed-direction": ["short-edge-first"],
            "media-source-feed-orientation": ["landscape"],
          },
        ],
      },
    ]);

    // Original decoded object remains untouched with numeric enum values.
    assert.deepEqual(raw["print-quality-supported"], [3, 4, 5, 99]);
    assert.deepEqual(
      raw["media-col-default"][0]["media-source-properties"][0][
        "media-source-feed-orientation"
      ],
      [4],
    );
  });
});

describe("readable enum names in and out with Printer", () => {
  it("PrintOptions and execute encode readable enum names as numeric Enum tags", async () => {
    const received = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        received.push({ decoded, wireGroups: parseWireGroupTags(rawBody) });
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "job-id": 1,
                "job-uri": "ipp://127.0.0.1/jobs/1",
                "job-state": JobState.Pending,
                "job-state-reasons": "none",
              },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        // 1. PrintOptions with readable names
        await printer.print(PDF_BYTES, {
          printQuality: "high",
          orientation: "landscape",
          finishings: ["staple", "punch"],
        });

        // 2. ValidateOptions with single finishing name
        await printer.validate({
          printQuality: "draft",
          orientation: "reverse-portrait",
          finishings: "saddle-stitch",
        });

        // 3. Raw execute with readable names (including nested collection overrides,
        // image-orientation, printer-wifi-state, and newly registered keyword attributes)
        await printer.execute(
          Operation.PrintJob,
          [
            {
              tag: DelimiterTag.OperationAttributes,
              attributes: {
                "printer-uri": printer.uri,
                "document-format": "application/pdf",
              },
            },
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "print-quality": "normal",
                "orientation-requested": "reverse-landscape",
                finishings: ["staple-top-left", Finishings.FoldHalf],
                "job-error-action": "abort-job",
                "job-complete-before": "evening",
                "image-orientation": "landscape",
                "image-orientation-default": Orientation.Portrait,
                "printer-wifi-state": "on",
                overrides: {
                  pages: { min: 1, max: 1 },
                  "print-quality": "high",
                },
              },
            },
          ],
          PDF_BYTES,
        );

        // Verify PrintOptions wire encoding & decoded numbers
        const r0Attrs = received[0].decoded.groups[1].attributes;
        const r0Tags = received[0].wireGroups[1].attrs;
        assert.deepEqual(r0Attrs["print-quality"], [PrintQuality.High]);
        assert.deepEqual(r0Attrs["orientation-requested"], [
          Orientation.Landscape,
        ]);
        assert.deepEqual(r0Attrs["finishings"], [
          Finishings.Staple,
          Finishings.Punch,
        ]);
        assert.deepEqual(r0Tags.get("print-quality"), [ValueTag.Enum]);
        assert.deepEqual(r0Tags.get("orientation-requested"), [ValueTag.Enum]);
        assert.deepEqual(r0Tags.get("finishings"), [
          ValueTag.Enum,
          ValueTag.Enum,
        ]);

        // Verify ValidateOptions
        const r1Attrs = received[1].decoded.groups[1].attributes;
        assert.deepEqual(r1Attrs["print-quality"], [PrintQuality.Draft]);
        assert.deepEqual(r1Attrs["orientation-requested"], [
          Orientation.ReversePortrait,
        ]);
        assert.deepEqual(r1Attrs["finishings"], [Finishings.SaddleStitch]);

        // Verify execute
        const r2Attrs = received[2].decoded.groups[1].attributes;
        const r2Tags = received[2].wireGroups[1].attrs;
        assert.deepEqual(r2Attrs["print-quality"], [PrintQuality.Normal]);
        assert.deepEqual(r2Attrs["orientation-requested"], [
          Orientation.ReverseLandscape,
        ]);
        assert.deepEqual(r2Attrs["finishings"], [
          Finishings.StapleTopLeft,
          Finishings.FoldHalf,
        ]);
        assert.deepEqual(r2Attrs["overrides"], [
          {
            pages: [{ min: 1, max: 1 }],
            "print-quality": [PrintQuality.High],
          },
        ]);
        assert.deepEqual(r2Tags.get("print-quality"), [ValueTag.Enum]);
        assert.deepEqual(r2Tags.get("orientation-requested"), [ValueTag.Enum]);
        assert.deepEqual(r2Tags.get("finishings"), [
          ValueTag.Enum,
          ValueTag.Enum,
        ]);
        assert.deepEqual(r2Attrs["job-error-action"], ["abort-job"]);
        assert.deepEqual(r2Tags.get("job-error-action"), [ValueTag.Keyword]);
        assert.deepEqual(r2Attrs["job-complete-before"], ["evening"]);
        assert.deepEqual(r2Tags.get("job-complete-before"), [ValueTag.Keyword]);
        assert.deepEqual(r2Attrs["image-orientation"], [Orientation.Landscape]);
        assert.deepEqual(r2Tags.get("image-orientation"), [ValueTag.Enum]);
        assert.deepEqual(r2Attrs["image-orientation-default"], [
          Orientation.Portrait,
        ]);
        assert.deepEqual(r2Tags.get("image-orientation-default"), [
          ValueTag.Enum,
        ]);
        assert.deepEqual(r2Attrs["printer-wifi-state"], [PrinterWifiState.On]);
        assert.deepEqual(r2Tags.get("printer-wifi-state"), [ValueTag.Enum]);
      },
    );
  });

  it("PrintOptions and execute pass unknown enum numbers through unchanged", async () => {
    const received = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        received.push({ decoded, wireGroups: parseWireGroupTags(rawBody) });
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup()],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        await printer.print(PDF_BYTES, {
          printQuality: 99,
          orientation: 42,
          finishings: [4, 777],
        });

        await printer.execute(Operation.ValidateJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: { "printer-uri": printer.uri },
          },
          {
            tag: DelimiterTag.JobAttributes,
            attributes: {
              "print-quality": 123,
              "orientation-requested": 88,
              finishings: [999],
            },
          },
        ]);

        assert.deepEqual(received[0].decoded.groups[1].attributes["print-quality"], [
          99,
        ]);
        assert.deepEqual(
          received[0].decoded.groups[1].attributes["orientation-requested"],
          [42],
        );
        assert.deepEqual(received[0].decoded.groups[1].attributes["finishings"], [
          4,
          777,
        ]);
        assert.deepEqual(received[0].wireGroups[1].attrs.get("print-quality"), [
          ValueTag.Enum,
        ]);

        assert.deepEqual(received[1].decoded.groups[1].attributes["print-quality"], [
          123,
        ]);
        assert.deepEqual(
          received[1].decoded.groups[1].attributes["orientation-requested"],
          [88],
        );
        assert.deepEqual(received[1].decoded.groups[1].attributes["finishings"], [
          999,
        ]);
      },
    );
  });

  it("PrintOptions and execute throw a clear error naming the attribute and known names for unknown enum names", async () => {
    let fetchCalls = 0;
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async () => {
        fetchCalls += 1;
        throw new Error("should not reach network");
      },
    });

    await assert.rejects(
      () => printer.print(PDF_BYTES, { printQuality: "ultra" }),
      (err) => {
        assert.ok(err instanceof RangeError);
        assert.match(err.message, /print-quality/);
        assert.match(err.message, /ultra/);
        assert.match(err.message, /draft/);
        assert.match(err.message, /normal/);
        assert.match(err.message, /high/);
        return true;
      },
    );

    await assert.rejects(
      () => printer.validate({ orientation: "diagonal" }),
      (err) => {
        assert.ok(err instanceof RangeError);
        assert.match(err.message, /orientation-requested/);
        assert.match(err.message, /portrait/);
        assert.match(err.message, /landscape/);
        return true;
      },
    );

    await assert.rejects(
      () => printer.print(PDF_BYTES, { finishings: ["staple", "glitter"] }),
      (err) => {
        assert.ok(err instanceof RangeError);
        assert.match(err.message, /finishings/);
        assert.match(err.message, /glitter/);
        assert.match(err.message, /staple/);
        return true;
      },
    );

    await assert.rejects(
      () =>
        printer.execute(Operation.PrintJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: { "printer-uri": printer.uri },
          },
          {
            tag: DelimiterTag.JobAttributes,
            attributes: { "print-quality": "super-draft" },
          },
        ]),
      (err) => {
        assert.ok(err instanceof RangeError);
        assert.match(err.message, /print-quality/);
        assert.match(err.message, /super-draft/);
        assert.match(err.message, /draft/);
        return true;
      },
    );

    assert.equal(fetchCalls, 0);
  });

  it("Printer.attributes, job, and jobs keep numeric enums by default and map known enums to readable names with enumNames: true", async () => {
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        if (decoded.operation === Operation.GetPrinterAttributes) {
          sendIpp(res, {
            requestId: decoded.requestId,
            statusCode: StatusCode.SuccessfulOk,
            groups: [
              okOpGroup(),
              {
                tag: DelimiterTag.PrinterAttributes,
                attributes: {
                  "printer-state": PrinterState.Idle,
                  "printer-state-reasons": ["none", "toner-low-warning"],
                  "operations-supported": [
                    Operation.PrintJob,
                    Operation.GetPrinterAttributes,
                    0x7777,
                  ],
                  "print-quality-default": PrintQuality.Normal,
                  "print-quality-supported": [
                    PrintQuality.Draft,
                    PrintQuality.Normal,
                    PrintQuality.High,
                    99,
                  ],
                  "orientation-requested-default": Orientation.Portrait,
                  "orientation-requested-supported": [
                    Orientation.Portrait,
                    Orientation.Landscape,
                  ],
                  "finishings-supported": [
                    Finishings.None,
                    Finishings.Staple,
                    Finishings.Punch,
                  ],
                  "sides-supported": ["one-sided", "two-sided-long-edge"],
                },
              },
            ],
          });
          return;
        }
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "job-id": 7,
                "job-uri": "ipp://127.0.0.1/jobs/7",
                "job-state": JobState.Processing,
                "job-state-reasons": ["job-printing"],
                "print-quality": PrintQuality.High,
              },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        // Default: numbers preserved
        const numericAttrs = await printer.attributes();
        assert.equal(numericAttrs.state, PrinterState.Idle);
        assert.equal(numericAttrs.stateName, "idle");
        assert.deepEqual(numericAttrs.attributes["printer-state"], [3]);
        assert.deepEqual(numericAttrs.attributes["print-quality-default"], [4]);
        assert.deepEqual(numericAttrs.attributes["print-quality-supported"], [
          3,
          4,
          5,
          99,
        ]);
        assert.deepEqual(
          numericAttrs.attributes["orientation-requested-default"],
          [3],
        );
        assert.deepEqual(numericAttrs.attributes["finishings-supported"], [
          3,
          4,
          5,
        ]);
        assert.deepEqual(numericAttrs.attributes["operations-supported"], [
          Operation.PrintJob,
          Operation.GetPrinterAttributes,
          0x7777,
        ]);

        // Opt-in enumNames: true
        const namedAttrs = await printer.attributes({ enumNames: true });
        assert.equal(namedAttrs.state, PrinterState.Idle);
        assert.deepEqual(namedAttrs.operationsSupported, [
          Operation.PrintJob,
          Operation.GetPrinterAttributes,
          0x7777,
        ]);
        assert.deepEqual(namedAttrs.attributes["printer-state"], ["idle"]);
        assert.deepEqual(namedAttrs.attributes["print-quality-default"], [
          "normal",
        ]);
        assert.deepEqual(namedAttrs.attributes["print-quality-supported"], [
          "draft",
          "normal",
          "high",
          99,
        ]);
        assert.deepEqual(
          namedAttrs.attributes["orientation-requested-default"],
          ["portrait"],
        );
        assert.deepEqual(
          namedAttrs.attributes["orientation-requested-supported"],
          ["portrait", "landscape"],
        );
        assert.deepEqual(namedAttrs.attributes["finishings-supported"], [
          "none",
          "staple",
          "punch",
        ]);
        assert.deepEqual(namedAttrs.attributes["operations-supported"], [
          "Print-Job",
          "Get-Printer-Attributes",
          0x7777,
        ]);
        assert.deepEqual(namedAttrs.attributes["sides-supported"], [
          "one-sided",
          "two-sided-long-edge",
        ]);
        assert.deepEqual(namedAttrs.attributes["printer-state-reasons"], [
          "none",
          "toner-low-warning",
        ]);
        // Raw response remains numeric
        assert.deepEqual(
          namedAttrs.response.groups[1].attributes["print-quality-supported"],
          [3, 4, 5, 99],
        );

        // Also works with requested-attributes array + options object
        const subsetNamed = await printer.attributes(
          ["print-quality-supported"],
          { enumNames: true },
        );
        assert.deepEqual(subsetNamed.attributes["print-quality-supported"], [
          "draft",
          "normal",
          "high",
          99,
        ]);

        // Job and jobs opt-in enumNames
        const numericJob = await printer.job(7);
        assert.deepEqual(numericJob.attributes["job-state"], [5]);
        assert.deepEqual(numericJob.attributes["print-quality"], [5]);

        const namedJob = await printer.job(7, { enumNames: true });
        assert.equal(namedJob.state, JobState.Processing);
        assert.deepEqual(namedJob.attributes["job-state"], ["processing"]);
        assert.deepEqual(namedJob.attributes["print-quality"], ["high"]);
        assert.deepEqual(namedJob.attributes["job-state-reasons"], [
          "job-printing",
        ]);

        const namedJobs = await printer.jobs({ enumNames: true });
        assert.deepEqual(namedJobs[0].attributes["job-state"], ["processing"]);
      },
    );
  });

  it("PrintOptions and decode pass arbitrary sides, media, and state-reasons keywords cleanly with Keyword wire tags", async () => {
    const received = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        received.push({ decoded, wireGroups: parseWireGroupTags(rawBody) });
        if (decoded.operation === Operation.GetPrinterAttributes) {
          sendIpp(res, {
            requestId: decoded.requestId,
            statusCode: StatusCode.SuccessfulOk,
            groups: [
              okOpGroup(),
              {
                tag: DelimiterTag.PrinterAttributes,
                attributes: {
                  "printer-state": { tag: ValueTag.Integer, value: 3 },
                  "printer-state-reasons": [
                    "toner-low-warning",
                    "x-vendor-calibrating-report",
                  ],
                  "sides-supported": ["one-sided", "x-vendor-booklet-duplex"],
                  "media-supported": [
                    "na_letter_8.5x11in",
                    {
                      tag: ValueTag.NameWithoutLanguage,
                      value: "custom_badge_3x5in",
                    },
                  ],
                },
              },
            ],
          });
          return;
        }
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "job-id": 9,
                "job-state": JobState.Pending,
                "job-state-reasons": ["job-incoming", "x-vendor-queued"],
              },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        const job = await printer.print(PDF_BYTES, {
          sides: "x-vendor-booklet-duplex",
          media: "custom_badge_3x5in",
          colorMode: "process-bi-level",
        });

        const jobAttrs = received[0].decoded.groups[1].attributes;
        const jobTags = received[0].wireGroups[1].attrs;
        assert.deepEqual(jobAttrs["sides"], ["x-vendor-booklet-duplex"]);
        assert.deepEqual(jobAttrs["media"], ["custom_badge_3x5in"]);
        assert.deepEqual(jobAttrs["print-color-mode"], ["process-bi-level"]);
        assert.deepEqual(jobTags.get("sides"), [ValueTag.Keyword]);
        assert.deepEqual(jobTags.get("media"), [ValueTag.Keyword]);
        assert.deepEqual(jobTags.get("print-color-mode"), [ValueTag.Keyword]);
        assert.deepEqual(job.stateReasons, ["job-incoming", "x-vendor-queued"]);

        // Convenience fields unwrap mismatched wire tags while raw attributes preserve them.
        const attrs = await printer.attributes({ enumNames: true });
        assert.equal(attrs.state, PrinterState.Idle);
        assert.equal(attrs.stateName, "idle");
        assert.deepEqual(attrs.stateReasons, [
          "toner-low-warning",
          "x-vendor-calibrating-report",
        ]);
        assert.deepEqual(attrs.sidesSupported, [
          "one-sided",
          "x-vendor-booklet-duplex",
        ]);
        assert.deepEqual(attrs.mediaSupported, [
          "na_letter_8.5x11in",
          "custom_badge_3x5in",
        ]);
        assert.deepEqual(attrs.attributes["media-supported"], [
          "na_letter_8.5x11in",
          "custom_badge_3x5in",
        ]);
        assert.deepEqual(attrs.attributes["printer-state"], ["idle"]);
        assert.deepEqual(attrs.response.groups[1].attributes["printer-state"], [
          { tag: ValueTag.Integer, value: 3 },
        ]);
      },
    );
  });
});
