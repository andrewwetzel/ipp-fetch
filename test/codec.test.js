import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import vm from "node:vm";
import {
  DelimiterTag,
  IPP_ADMIN_DEFINE,
  IPP_DEFAULT,
  IPP_DELETE_ATTRIBUTE,
  IPP_NOT_SETTABLE,
  IPP_NO_VALUE,
  IPP_UNKNOWN,
  IPP_UNSUPPORTED,
  Operation,
  Printer,
  StatusCode,
  ValueTag,
  decode,
  decodeRequest,
  decodeResponse,
  encode,
  encodeRequest,
  encodeResponse,
  getGroups,
  isOutOfBand,
  isSuccessStatus,
  operationName,
  statusName,
  tagName,
} from "../dist/index.js";

function ascii(text) {
  return Array.from(text, (ch) => ch.charCodeAt(0));
}

function bytes(...parts) {
  const flat = [];
  for (const part of parts) {
    if (typeof part === "number") {
      flat.push(part);
    } else {
      for (const b of part) flat.push(b);
    }
  }
  return Uint8Array.from(flat);
}

describe("tags and operation/status registries", () => {
  it("exports RFC 8010 §3.5 delimiter, value, and out-of-band tags", () => {
    assert.equal(DelimiterTag.OperationAttributes, 0x01);
    assert.equal(DelimiterTag.JobAttributes, 0x02);
    assert.equal(DelimiterTag.EndOfAttributes, 0x03);
    assert.equal(DelimiterTag.PrinterAttributes, 0x04);
    assert.equal(DelimiterTag.UnsupportedAttributes, 0x05);
    assert.equal(DelimiterTag.SubscriptionAttributes, 0x06);
    assert.equal(DelimiterTag.EventNotificationAttributes, 0x07);
    assert.equal(DelimiterTag.ResourceAttributes, 0x08);
    assert.equal(DelimiterTag.DocumentAttributes, 0x09);
    assert.equal(DelimiterTag.SystemAttributes, 0x0a);

    assert.equal(ValueTag.Unsupported, 0x10);
    assert.equal(ValueTag.Default, 0x11);
    assert.equal(ValueTag.Unknown, 0x12);
    assert.equal(ValueTag.NoValue, 0x13);
    assert.equal(ValueTag.NotSettable, 0x15);
    assert.equal(ValueTag.DeleteAttribute, 0x16);
    assert.equal(ValueTag.AdminDefine, 0x17);
    assert.equal(ValueTag.Integer, 0x21);
    assert.equal(ValueTag.Boolean, 0x22);
    assert.equal(ValueTag.Enum, 0x23);
    assert.equal(ValueTag.OctetString, 0x30);
    assert.equal(ValueTag.DateTime, 0x31);
    assert.equal(ValueTag.Resolution, 0x32);
    assert.equal(ValueTag.RangeOfInteger, 0x33);
    assert.equal(ValueTag.BegCollection, 0x34);
    assert.equal(ValueTag.TextWithLanguage, 0x35);
    assert.equal(ValueTag.NameWithLanguage, 0x36);
    assert.equal(ValueTag.EndCollection, 0x37);
    assert.equal(ValueTag.TextWithoutLanguage, 0x41);
    assert.equal(ValueTag.NameWithoutLanguage, 0x42);
    assert.equal(ValueTag.Keyword, 0x44);
    assert.equal(ValueTag.Uri, 0x45);
    assert.equal(ValueTag.UriScheme, 0x46);
    assert.equal(ValueTag.Charset, 0x47);
    assert.equal(ValueTag.NaturalLanguage, 0x48);
    assert.equal(ValueTag.MimeMediaType, 0x49);
    assert.equal(ValueTag.MemberAttrName, 0x4a);
    assert.equal(ValueTag.Extension, 0x7f);

    assert.equal(
      tagName(DelimiterTag.PrinterAttributes),
      "printer-attributes-tag",
    );
    assert.equal(tagName(ValueTag.RangeOfInteger), "rangeOfInteger");
    assert.equal(tagName(0x5e), undefined);
  });

  it("exports v0.1 operations, CUPS operation codes, and status code names", () => {
    assert.equal(Operation.PrintJob, 0x0002);
    assert.equal(Operation.ValidateJob, 0x0004);
    assert.equal(Operation.CancelJob, 0x0008);
    assert.equal(Operation.GetJobAttributes, 0x0009);
    assert.equal(Operation.GetJobs, 0x000a);
    assert.equal(Operation.GetPrinterAttributes, 0x000b);
    assert.equal(Operation.CupsGetDefault, 0x4001);
    assert.equal(Operation.CupsGetPrinters, 0x4002);

    assert.equal(operationName(Operation.PrintJob), "Print-Job");
    assert.equal(operationName(Operation.CupsGetDefault), "CUPS-Get-Default");
    assert.equal(
      operationName(Operation.CupsGetPrinters),
      "CUPS-Get-Printers",
    );
    assert.equal(operationName(0x4099), "0x4099");

    assert.equal(statusName(StatusCode.SuccessfulOk), "successful-ok");
    assert.equal(
      statusName(StatusCode.ClientErrorAttributesOrValuesNotSupported),
      "client-error-attributes-or-values-not-supported",
    );
    assert.equal(
      statusName(StatusCode.ServerErrorVersionNotSupported),
      "server-error-version-not-supported",
    );
    assert.equal(StatusCode.ServerErrorTooManyJobs, 0x050b);
    assert.equal(StatusCode.ServerErrorTooManyDocuments, 0x050c);
    assert.equal(statusName(0x050b), "server-error-too-many-jobs");
    assert.equal(statusName(0x050c), "server-error-too-many-documents");
    assert.equal(statusName(0x05ff), "0x05ff");
    assert.equal(isSuccessStatus(StatusCode.SuccessfulOk), true);
    assert.equal(
      isSuccessStatus(StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes),
      true,
    );
    assert.equal(isSuccessStatus(StatusCode.ClientErrorBadRequest), false);
  });

  it("decodes 0x050b and 0x050c responses to server-error-too-many-jobs and server-error-too-many-documents", () => {
    const tooManyJobs = decodeResponse(
      encodeResponse({
        statusCode: StatusCode.ServerErrorTooManyJobs,
        groups: [],
      }),
    );
    assert.equal(tooManyJobs.statusCode, 0x050b);
    assert.equal(
      statusName(tooManyJobs.statusCode),
      "server-error-too-many-jobs",
    );

    const tooManyDocs = decodeResponse(
      encodeResponse({
        statusCode: StatusCode.ServerErrorTooManyDocuments,
        groups: [],
      }),
    );
    assert.equal(tooManyDocs.statusCode, 0x050c);
    assert.equal(
      statusName(tooManyDocs.statusCode),
      "server-error-too-many-documents",
    );
  });
});

describe("RFC 8010-style byte-exact fixtures", () => {
  it("encodes and decodes a Print-Job request with document data byte-for-byte", () => {
    const doc = new TextEncoder().encode("%!PS\n");
    const expected = bytes(
      0x01, 0x01, // version 1.1
      0x00, 0x02, // Print-Job
      0x00, 0x00, 0x00, 0x01, // request-id = 1
      0x01, // operation-attributes-tag
      0x47, 0x00, 0x12, ascii("attributes-charset"), 0x00, 0x05, ascii("utf-8"),
      0x48, 0x00, 0x1b, ascii("attributes-natural-language"), 0x00, 0x05, ascii("en-us"),
      0x45, 0x00, 0x0b, ascii("printer-uri"), 0x00, 0x23, ascii("ipp://printer.example.com/ipp/print"),
      0x42, 0x00, 0x14, ascii("requesting-user-name"), 0x00, 0x04, ascii("John"),
      0x42, 0x00, 0x08, ascii("job-name"), 0x00, 0x06, ascii("foobar"),
      0x22, 0x00, 0x16, ascii("ipp-attribute-fidelity"), 0x00, 0x01, 0x01,
      0x02, // job-attributes-tag
      0x21, 0x00, 0x06, ascii("copies"), 0x00, 0x04, 0x00, 0x00, 0x00, 0x14,
      0x44, 0x00, 0x05, ascii("sides"), 0x00, 0x13, ascii("two-sided-long-edge"),
      0x03, // end-of-attributes-tag
      doc,
    );

    const encoded = encodeRequest({
      version: { major: 1, minor: 1 },
      operation: Operation.PrintJob,
      requestId: 1,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "printer-uri": "ipp://printer.example.com/ipp/print",
            "requesting-user-name": "John",
            "job-name": "foobar",
            "ipp-attribute-fidelity": true,
          },
        },
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            copies: 20,
            sides: "two-sided-long-edge",
          },
        },
      ],
      data: doc,
    });

    assert.deepEqual(encoded, expected);

    const decoded = decodeRequest(encoded);
    assert.deepEqual(decoded.version, { major: 1, minor: 1 });
    assert.equal(decoded.operation, Operation.PrintJob);
    assert.equal(decoded.requestId, 1);
    assert.equal(decoded.groups.length, 2);
    assert.deepEqual(decoded.groups[0].attributes["printer-uri"], [
      "ipp://printer.example.com/ipp/print",
    ]);
    assert.deepEqual(decoded.groups[0].attributes["ipp-attribute-fidelity"], [
      true,
    ]);
    assert.deepEqual(decoded.groups[1].attributes["copies"], [20]);
    assert.deepEqual(decoded.groups[1].attributes["sides"], [
      "two-sided-long-edge",
    ]);
    assert.deepEqual(decoded.data, doc);
  });

  it("encodes and decodes a Print-Job request with nameWithLanguage, rangeOfInteger, and 1setOf enum byte-for-byte", () => {
    const expected = bytes(
      0x01, 0x01, // version 1.1
      0x00, 0x02, // Print-Job
      0x00, 0x00, 0x00, 0x02, // request-id = 2
      0x01, // operation-attributes-tag
      0x47, 0x00, 0x12, ascii("attributes-charset"), 0x00, 0x05, ascii("utf-8"),
      0x48, 0x00, 0x1b, ascii("attributes-natural-language"), 0x00, 0x05, ascii("en-us"),
      0x45, 0x00, 0x0b, ascii("printer-uri"), 0x00, 0x23, ascii("ipp://printer.example.com/ipp/print"),
      0x36, 0x00, 0x08, ascii("job-name"), 0x00, 0x0f,
        0x00, 0x05, ascii("fr-ca"),
        0x00, 0x06, ascii("foobar"),
      0x02, // job-attributes-tag
      0x33, 0x00, 0x0b, ascii("page-ranges"), 0x00, 0x08,
        0x00, 0x00, 0x00, 0x01,
        0x00, 0x00, 0x00, 0x04,
      0x23, 0x00, 0x0a, ascii("finishings"), 0x00, 0x04, 0x00, 0x00, 0x00, 0x04,
      0x23, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x05,
      0x03, // end-of-attributes-tag
    );

    const encoded = encodeRequest({
      version: { major: 1, minor: 1 },
      operation: Operation.PrintJob,
      requestId: 2,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "printer-uri": "ipp://printer.example.com/ipp/print",
            "job-name": { lang: "fr-ca", value: "foobar" },
          },
        },
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "page-ranges": { min: 1, max: 4 },
            finishings: [4, 5],
          },
        },
      ],
    });

    assert.deepEqual(encoded, expected);

    const decoded = decodeRequest(encoded);
    assert.deepEqual(decoded.groups[0].attributes["job-name"], [
      { lang: "fr-ca", value: "foobar" },
    ]);
    assert.deepEqual(decoded.groups[1].attributes["page-ranges"], [
      { min: 1, max: 4 },
    ]);
    assert.deepEqual(decoded.groups[1].attributes["finishings"], [4, 5]);
  });

  it("encodes and decodes a successful Print-Job response byte-for-byte", () => {
    const expected = bytes(
      0x01, 0x01, // version 1.1
      0x00, 0x00, // successful-ok
      0x00, 0x00, 0x00, 0x01, // request-id = 1
      0x01, // operation-attributes-tag
      0x47, 0x00, 0x12, ascii("attributes-charset"), 0x00, 0x05, ascii("utf-8"),
      0x48, 0x00, 0x1b, ascii("attributes-natural-language"), 0x00, 0x05, ascii("en-us"),
      0x41, 0x00, 0x0e, ascii("status-message"), 0x00, 0x0d, ascii("successful-ok"),
      0x02, // job-attributes-tag
      0x45, 0x00, 0x07, ascii("job-uri"), 0x00, 0x27, ascii("ipp://printer.example.com/ipp/print/123"),
      0x21, 0x00, 0x06, ascii("job-id"), 0x00, 0x04, 0x00, 0x00, 0x00, 0x7b,
      0x23, 0x00, 0x09, ascii("job-state"), 0x00, 0x04, 0x00, 0x00, 0x00, 0x03,
      0x44, 0x00, 0x11, ascii("job-state-reasons"), 0x00, 0x04, ascii("none"),
      0x03, // end-of-attributes-tag
    );

    const encoded = encodeResponse({
      version: { major: 1, minor: 1 },
      statusCode: StatusCode.SuccessfulOk,
      requestId: 1,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "status-message": "successful-ok",
          },
        },
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "job-uri": "ipp://printer.example.com/ipp/print/123",
            "job-id": 123,
            "job-state": 3,
            "job-state-reasons": "none",
          },
        },
      ],
    });

    assert.deepEqual(encoded, expected);

    const decoded = decodeResponse(encoded);
    assert.equal(decoded.statusCode, StatusCode.SuccessfulOk);
    assert.deepEqual(decoded.groups[1].attributes["job-id"], [123]);
    assert.deepEqual(decoded.groups[1].attributes["job-state"], [3]);
    assert.equal(decoded.data.byteLength, 0);
  });

  it("encodes and decodes a failed Print-Job response with unsupported-attributes-tag byte-for-byte", () => {
    const expected = bytes(
      0x01, 0x01, // version 1.1
      0x04, 0x0b, // client-error-attributes-or-values-not-supported
      0x00, 0x00, 0x00, 0x01, // request-id = 1
      0x01, // operation-attributes-tag
      0x47, 0x00, 0x12, ascii("attributes-charset"), 0x00, 0x05, ascii("utf-8"),
      0x48, 0x00, 0x1b, ascii("attributes-natural-language"), 0x00, 0x05, ascii("en-us"),
      0x41, 0x00, 0x0e, ascii("status-message"), 0x00, 0x2f,
        ascii("client-error-attributes-or-values-not-supported"),
      0x05, // unsupported-attributes-tag
      0x10, 0x00, 0x06, ascii("copies"), 0x00, 0x00, // unsupported out-of-band
      0x44, 0x00, 0x05, ascii("sides"), 0x00, 0x13, ascii("two-sided-long-edge"),
      0x03, // end-of-attributes-tag
    );

    const encoded = encodeResponse({
      version: { major: 1, minor: 1 },
      statusCode: StatusCode.ClientErrorAttributesOrValuesNotSupported,
      requestId: 1,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "status-message":
              "client-error-attributes-or-values-not-supported",
          },
        },
        {
          tag: DelimiterTag.UnsupportedAttributes,
          attributes: {
            copies: IPP_UNSUPPORTED,
            sides: "two-sided-long-edge",
          },
        },
      ],
    });

    assert.deepEqual(encoded, expected);

    const decoded = decodeResponse(encoded);
    const unsupportedGroups = getGroups(
      decoded,
      DelimiterTag.UnsupportedAttributes,
    );
    assert.equal(unsupportedGroups.length, 1);
    assert.deepEqual(unsupportedGroups[0]["copies"], [IPP_UNSUPPORTED]);
    assert.deepEqual(unsupportedGroups[0]["sides"], ["two-sided-long-edge"]);
  });
});

describe("round-trips for every IPP syntax", () => {
  it("round-trips integers, enums, booleans, strings, ranges, resolutions, dates, octets, withLanguage, collections, out-of-band, and unknown tags", () => {
    const rawOctets = Uint8Array.from([
      0x00, 0x80, 0xfe, 0xff, 0x41, 0xc3, 0x28,
    ]);
    const unknownRaw = Uint8Array.from([0xde, 0xad, 0xbe, 0xef]);
    const timestamp = new Date("2026-07-19T14:25:36.700Z");
    const payload = Uint8Array.from([
      0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0xfe,
    ]);

    const encoded = encode({
      operation: Operation.GetPrinterAttributes,
      requestId: 42,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "printer-uri": "ipp://192.168.1.10/ipp/print",
            "requesting-user-name": "alice",
            "document-format": "application/pdf",
            "reference-uri-schemes-supported": "ipp",
            "ipp-attribute-fidelity": false,
          },
        },
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: {
            "printer-up-time": [-2147483648, 0, 2147483647],
            "printer-state": 3,
            "color-supported": [true, false],
            "copies-supported": { min: 1, max: 999 },
            "printer-resolution-supported": [
              { x: 600, y: 600, units: "dpi" },
              { x: 118, y: 236, units: "dpcm" },
            ],
            "printer-current-time": timestamp,
            "printer-info": { lang: "de-de", value: "Bürodrucker" },
            "printer-name": { lang: "ja-jp", value: "プリンター" },
            "printer-alert": rawOctets,
            "media-col-default": {
              "media-size": {
                "x-dimension": 21590,
                "y-dimension": 27940,
              },
              "media-source": "main",
              "media-top-margin": 423,
            },
            "oob-all": [
              IPP_UNSUPPORTED,
              IPP_DEFAULT,
              IPP_UNKNOWN,
              IPP_NO_VALUE,
              IPP_NOT_SETTABLE,
              IPP_DELETE_ATTRIBUTE,
              IPP_ADMIN_DEFINE,
            ],
            "x-vendor-tag": { tag: 0x5f, raw: unknownRaw },
          },
        },
      ],
      data: payload,
    });

    // Decode from a subarray with non-zero byteOffset to verify DataView offsets.
    const padded = new Uint8Array(encoded.byteLength + 10);
    padded.set(encoded, 7);
    const slice = padded.subarray(7, 7 + encoded.byteLength);

    const decoded = decode(slice);
    assert.deepEqual(decoded.version, { major: 2, minor: 0 });
    assert.equal(decoded.code, Operation.GetPrinterAttributes);
    assert.equal(decoded.requestId, 42);
    assert.deepEqual(decoded.data, payload);

    const printer = getGroups(decoded, DelimiterTag.PrinterAttributes)[0];
    assert.deepEqual(printer["printer-up-time"], [-2147483648, 0, 2147483647]);
    assert.deepEqual(printer["printer-state"], [3]);
    assert.deepEqual(printer["color-supported"], [true, false]);
    assert.deepEqual(printer["copies-supported"], [{ min: 1, max: 999 }]);
    assert.deepEqual(printer["printer-resolution-supported"], [
      { x: 600, y: 600, units: "dpi" },
      { x: 118, y: 236, units: "dpcm" },
    ]);
    assert.equal(
      printer["printer-current-time"][0].toISOString(),
      timestamp.toISOString(),
    );
    assert.deepEqual(printer["printer-info"], [
      { lang: "de-de", value: "Bürodrucker" },
    ]);
    assert.deepEqual(printer["printer-name"], [
      { lang: "ja-jp", value: "プリンター" },
    ]);
    assert.deepEqual(printer["printer-alert"], [rawOctets]);
    assert.deepEqual(printer["media-col-default"], [
      {
        "media-size": [{ "x-dimension": [21590], "y-dimension": [27940] }],
        "media-source": ["main"],
        "media-top-margin": [423],
      },
    ]);
    assert.deepEqual(printer["oob-all"], [
      IPP_UNSUPPORTED,
      IPP_DEFAULT,
      IPP_UNKNOWN,
      IPP_NO_VALUE,
      IPP_NOT_SETTABLE,
      IPP_DELETE_ATTRIBUTE,
      IPP_ADMIN_DEFINE,
    ]);
    for (const oob of printer["oob-all"]) {
      assert.equal(isOutOfBand(oob), true);
    }
    assert.deepEqual(printer["x-vendor-tag"], [
      { tag: 0x5f, raw: unknownRaw },
    ]);

    // Re-encoding produces identical wire bytes here because every attribute
    // name in this fixture is either registered or uses its default/explicit tag
    // (decode preserves syntax, not the exact string tag for unregistered names).
    const reencoded = encode({
      version: decoded.version,
      operation: decoded.code,
      requestId: decoded.requestId,
      groups: decoded.groups,
      data: decoded.data,
    });
    assert.deepEqual(reencoded, encoded);
  });

  it("handles 1setOf collections and nested collections with consistent array shapes", () => {
    const encoded = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
          },
        },
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: {
            "media-col-ready": [
              {
                "media-size": { "x-dimension": 21590, "y-dimension": 27940 },
                "media-source": "tray-1",
              },
              {
                "media-size": { "x-dimension": 21000, "y-dimension": 29700 },
                "media-source": "tray-2",
              },
            ],
          },
        },
      ],
    });

    const decoded = decodeResponse(encoded);
    const printer = getGroups(decoded, DelimiterTag.PrinterAttributes)[0];
    assert.deepEqual(printer["media-col-ready"], [
      {
        "media-size": [{ "x-dimension": [21590], "y-dimension": [27940] }],
        "media-source": ["tray-1"],
      },
      {
        "media-size": [{ "x-dimension": [21000], "y-dimension": [29700] }],
        "media-source": ["tray-2"],
      },
    ]);
  });

  it("handles mixed-tag 1setOf values and reserved JS property names safely", () => {
    const encoded = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: {
            "number-up-supported": [1, 2, { min: 4, max: 16 }],
            toString: "safe-value",
            constructor: 123,
          },
        },
      ],
    });

    const decoded = decodeResponse(encoded);
    const printer = decoded.groups[0].attributes;
    assert.deepEqual(printer["number-up-supported"], [
      1,
      2,
      { min: 4, max: 16 },
    ]);
    assert.deepEqual(printer["toString"], ["safe-value"]);
    assert.deepEqual(printer["constructor"], [123]);
  });

  it("rejects structural collection tags and non-empty out-of-band payloads on raw encode paths", () => {
    for (const badTag of [
      ValueTag.BegCollection,
      ValueTag.EndCollection,
      ValueTag.MemberAttrName,
    ]) {
      assert.throws(
        () =>
          encodeRequest({
            operation: Operation.PrintJob,
            groups: [
              {
                tag: DelimiterTag.JobAttributes,
                attributes: { x: { tag: badTag, raw: new Uint8Array(0) } },
              },
            ],
          }),
        TypeError,
      );
    }

    for (const badTag of [ValueTag.EndCollection, ValueTag.MemberAttrName]) {
      assert.throws(
        () =>
          encodeRequest({
            operation: Operation.PrintJob,
            groups: [
              {
                tag: DelimiterTag.JobAttributes,
                attributes: { x: { tag: badTag, value: new Uint8Array(0) } },
              },
            ],
          }),
        TypeError,
      );
    }

    assert.throws(
      () =>
        encodeRequest({
          operation: Operation.PrintJob,
          groups: [
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                x: { tag: ValueTag.NoValue, raw: Uint8Array.from([0x01]) },
              },
            },
          ],
        }),
      TypeError,
    );

    assert.throws(
      () =>
        encodeRequest({
          operation: Operation.PrintJob,
          groups: [
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                x: {
                  tag: ValueTag.Unsupported,
                  value: Uint8Array.from([0x01]),
                },
              },
            },
          ],
        }),
      TypeError,
    );

    // Empty raw payload for an out-of-band tag is allowed and decodes cleanly.
    const valid = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: { x: { tag: ValueTag.NoValue, raw: new Uint8Array(0) } },
        },
      ],
    });
    const decoded = decodeRequest(valid);
    assert.deepEqual(decoded.groups[0].attributes["x"], [IPP_NO_VALUE]);
  });

  it("rejects non-plain objects under unknown attribute names and accepts null-prototype collections", () => {
    for (const bad of [
      new ArrayBuffer(4),
      new Map(),
      new DataView(new ArrayBuffer(4)),
      new Uint16Array(2),
    ]) {
      assert.throws(
        () =>
          encodeRequest({
            operation: Operation.PrintJob,
            groups: [
              {
                tag: DelimiterTag.JobAttributes,
                attributes: { "x-custom": bad },
              },
            ],
          }),
        TypeError,
      );
    }

    const nullProto = Object.create(null);
    nullProto["x-member"] = 42;
    const encoded = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: { "x-custom": nullProto },
        },
      ],
    });
    const decoded = decodeRequest(encoded);
    assert.deepEqual(decoded.groups[0].attributes["x-custom"], [
      { "x-member": [42] },
    ]);
  });

  it("lets registered collection attributes override structural shape detection", () => {
    const encoded = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "media-col": [
              { min: 1, max: 2 },
              { lang: "en-us", value: "tray" },
              { x: 600, y: 600, units: "dpi" },
              { tag: 1, value: 2 },
            ],
          },
        },
      ],
    });

    const decoded = decodeRequest(encoded);
    assert.deepEqual(decoded.groups[0].attributes["media-col"], [
      { min: [1], max: [2] },
      { lang: ["en-us"], value: ["tray"] },
      { x: [600], y: [600], units: ["dpi"] },
      { tag: [1], value: [2] },
    ]);
  });

  it("round-trips { tag, raw } values under registered collection names without turning them into collections", () => {
    const raw = Uint8Array.from([0xab, 0xcd]);
    const encoded = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "media-col": { tag: 0x5f, raw },
            "media-size": { tag: 0x5f, raw },
          },
        },
      ],
    });

    const decoded = decodeRequest(encoded);
    assert.deepEqual(decoded.groups[0].attributes["media-col"], [
      { tag: 0x5f, raw },
    ]);
    assert.deepEqual(decoded.groups[0].attributes["media-size"], [
      { tag: 0x5f, raw },
    ]);
  });

  it("unwraps explicit { tag: BegCollection, value } wrapper under registered collection names", () => {
    const encoded = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "media-col": {
              tag: ValueTag.BegCollection,
              value: {
                "media-source": "main",
                "media-size": {
                  tag: ValueTag.BegCollection,
                  value: { "x-dimension": 21590, "y-dimension": 27940 },
                },
              },
            },
          },
        },
      ],
    });

    const decoded = decodeRequest(encoded);
    assert.deepEqual(decoded.groups[0].attributes["media-col"], [
      {
        "media-source": ["main"],
        "media-size": [{ "x-dimension": [21590], "y-dimension": [27940] }],
      },
    ]);

    for (const badWrapped of [[1, 2], "not-a-collection", 42, null]) {
      assert.throws(
        () =>
          encodeRequest({
            operation: Operation.PrintJob,
            groups: [
              {
                tag: DelimiterTag.JobAttributes,
                attributes: {
                  "media-col": {
                    tag: ValueTag.BegCollection,
                    value: badWrapped,
                  },
                },
              },
            ],
          }),
        TypeError,
      );
    }
  });

  it("supports require('ipp-fetch') via package.json default export condition", () => {
    const require = createRequire(import.meta.url);
    const mod = require("ipp-fetch");
    assert.equal(typeof mod.encode, "function");
    assert.equal(typeof mod.decode, "function");
    assert.equal(mod.Operation.PrintJob, Operation.PrintJob);
  });

  it("reads text and names in the message's attributes-charset (RFC 8010 §3.9)", () => {
    const attribute = (tag, name, value) =>
      bytes(tag, 0, name.length, ascii(name), 0, value.length, value);
    const message = (charset) =>
      bytes(
        [1, 1, 0, 0, 0, 0, 0, 1, DelimiterTag.OperationAttributes],
        attribute(ValueTag.Charset, "attributes-charset", ascii(charset)),
        attribute(ValueTag.NaturalLanguage, "attributes-natural-language", ascii("fr")),
        attribute(ValueTag.TextWithoutLanguage, "status-message", [0x70, 0xe9]),
        DelimiterTag.JobAttributes,
        attribute(ValueTag.NameWithoutLanguage, "job-name", [0xe9, 0x74]),
        attribute(ValueTag.NameWithLanguage, "job-originating-user-name", [
          0, 2, ...ascii("fr"), 0, 3, 0x7a, 0x6f, 0xe9,
        ]),
        DelimiterTag.EndOfAttributes,
      );

    const latin1 = decodeResponse(message("iso-8859-1"));
    assert.deepEqual(latin1.groups[0].attributes["status-message"], ["pé"]);
    assert.deepEqual(latin1.groups[1].attributes["job-name"], ["ét"]);
    assert.deepEqual(latin1.groups[1].attributes["job-originating-user-name"], [
      { lang: "fr", value: "zoé" },
    ]);

    // A charset the runtime can't read falls back to UTF-8 instead of failing.
    for (const charset of ["utf-8", "UTF-8", "us-ascii", "x-made-up"]) {
      const decoded = decodeResponse(message(charset));
      assert.deepEqual(decoded.groups[1].attributes["job-name"], ["\ufffdt"]);
    }
  });

  it("refuses to label its UTF-8 text with another charset", () => {
    const groups = (charset) => [
      {
        tag: DelimiterTag.OperationAttributes,
        attributes: { "attributes-charset": charset, "status-message": "pé" },
      },
    ];
    for (const charset of [
      "iso-8859-1",
      ["utf-16"],
      ["utf-8", "iso-8859-1"],
      { tag: ValueTag.Charset, value: "windows-1252" },
    ]) {
      const isRefused = (err) =>
        err instanceof RangeError && /attributes-charset.*UTF-8/.test(err.message);
      assert.throws(
        () => encodeRequest({ operation: Operation.PrintJob, groups: groups(charset) }),
        isRefused,
      );
      assert.throws(
        () => encodeResponse({ statusCode: 0, groups: groups(charset) }),
        isRefused,
      );
    }
    for (const charset of ["utf-8", "UTF-8", "us-ascii", ["utf-8"]]) {
      const response = encodeResponse({ statusCode: 0, groups: groups(charset) });
      assert.deepEqual(
        decodeResponse(response).groups[0].attributes["status-message"],
        ["pé"],
      );
    }

    // A job's own attributes-charset says what its creator used, not this message.
    const job = { "job-id": 1, "attributes-charset": "iso-8859-1" };
    const listed = encodeResponse({
      statusCode: 0,
      groups: [...groups("utf-8"), { tag: DelimiterTag.JobAttributes, attributes: job }],
    });
    assert.deepEqual(
      decodeResponse(listed).groups[1].attributes["attributes-charset"],
      ["iso-8859-1"],
    );
  });

  it("writes any string as UTF-8, up to the 32767 bytes a length can hold", () => {
    const nameFor = (text) => `x-${Array.from(text).slice(0, 5).join("")}`;
    const roundTrip = (text) =>
      decodeResponse(
        encodeResponse({
          statusCode: 0,
          groups: [
            {
              tag: DelimiterTag.JobAttributes,
              attributes: { "job-name": text, [nameFor(text)]: 1 },
            },
          ],
        }),
      ).groups[0].attributes;

    for (const text of [
      "",
      "plain",
      "abc\u00e9def",
      "\u65e5\u672c\u8a9e",
      "ok \u{1f5a8}\ufe0f done",
      "x".repeat(32767),
      "\u00e9".repeat(16383),
    ]) {
      const attributes = roundTrip(text);
      assert.deepEqual(attributes["job-name"], [text]);
      assert.deepEqual(attributes[nameFor(text)], [1]);
    }
    assert.deepEqual(roundTrip("a\ud800b")["job-name"], ["a\ufffdb"]);

    for (const [text, length] of [
      ["x".repeat(32768), 32768],
      ["\u00e9".repeat(16384), 32768],
      ["\u00e9".repeat(40000), 80000],
    ]) {
      assert.throws(
        () => roundTrip(text),
        (err) =>
          err instanceof RangeError &&
          err.message.includes(`"job-name" value: byte length ${length}`),
      );
    }
  });

  it("returns an array over exactly the message, document included", () => {
    for (const data of [undefined, new Uint8Array(0), new Uint8Array(5000).fill(9)]) {
      const encoded = encodeRequest({
        operation: Operation.PrintJob,
        groups: [],
        ...(data !== undefined ? { data } : {}),
      });
      assert.equal(encoded.byteLength, 9 + (data?.byteLength ?? 0));
      assert.equal(encoded.buffer.byteLength, encoded.byteLength);
      assert.deepEqual(decodeRequest(encoded).data, data ?? new Uint8Array(0));
    }
  });

  it("enforces RFC 8011 requestId range 1..2^31-1 on requests and allows 0 on responses", () => {
    for (const badId of [0, -1, -2147483648, 1.5, Number.NaN, 0x80000000]) {
      assert.throws(
        () =>
          encodeRequest({
            operation: Operation.GetJobs,
            requestId: badId,
            groups: [],
          }),
        RangeError,
      );
    }

    const minOk = decodeRequest(
      encodeRequest({ operation: Operation.GetJobs, requestId: 1, groups: [] }),
    );
    assert.equal(minOk.requestId, 1);

    const maxOk = decodeRequest(
      encodeRequest({
        operation: Operation.GetJobs,
        requestId: 0x7fffffff,
        groups: [],
      }),
    );
    assert.equal(maxOk.requestId, 0x7fffffff);

    const zeroResp = decodeResponse(
      encodeResponse({
        statusCode: StatusCode.ClientErrorBadRequest,
        requestId: 0,
        groups: [],
      }),
    );
    assert.equal(zeroResp.statusCode, StatusCode.ClientErrorBadRequest);
    assert.equal(zeroResp.requestId, 0);
  });

  it("copies raw, octetString, and data buffers even when input is a Uint8Array subclass whose slice returns a view", () => {
    class ViewSliceUint8Array extends Uint8Array {
      slice(start, end) {
        return this.subarray(start, end);
      }
    }

    const octet = Uint8Array.from([0x11, 0x22, 0x33, 0x44]);
    const unknownRaw = Uint8Array.from([0xde, 0xad, 0xbe, 0xef]);
    const doc = Uint8Array.from([0x25, 0x50, 0x44, 0x46]);

    const encoded = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: {
            "printer-alert": octet,
            "x-vendor": { tag: 0x5f, raw: unknownRaw },
          },
        },
      ],
      data: doc,
    });

    const viewBacked = new ViewSliceUint8Array(encoded.byteLength);
    viewBacked.set(encoded);

    const decoded = decodeResponse(viewBacked);
    // Zeroing the caller's input buffer must not mutate any decoded byte arrays.
    viewBacked.fill(0);

    const printer = decoded.groups[0].attributes;
    assert.deepEqual(printer["printer-alert"], [octet]);
    assert.deepEqual(printer["x-vendor"], [{ tag: 0x5f, raw: unknownRaw }]);
    assert.deepEqual(decoded.data, doc);
  });

  it("wraps ArrayBuffer and DataView payloads and rejects non-binary data values", () => {
    const raw = Uint8Array.from([1, 2, 3, 4, 5, 6]);

    // ArrayBuffer (e.g. from await response.arrayBuffer()) round-trips intact.
    const abReq = decodeRequest(
      encodeRequest({
        operation: Operation.PrintJob,
        groups: [],
        data: raw.buffer.slice(0),
      }),
    );
    assert.deepEqual(abReq.data, raw);

    // Sliced DataView round-trips its exact byte range rather than zeros.
    const dv = new DataView(raw.buffer, 2, 3);
    const dvResp = decodeResponse(
      encodeResponse({
        statusCode: StatusCode.SuccessfulOk,
        groups: [],
        data: dv,
      }),
    );
    assert.deepEqual(dvResp.data, Uint8Array.from([3, 4, 5]));

    // Strings (non-empty and empty) and non-binary objects throw TypeError.
    for (const badData of [
      "%!PS\n",
      "",
      [1, 2, 3],
      null,
      { byteLength: 4 },
      { [Symbol.toStringTag]: "ArrayBuffer", byteLength: 4 },
    ]) {
      assert.throws(
        () =>
          encodeRequest({
            operation: Operation.PrintJob,
            groups: [],
            data: badData,
          }),
        TypeError,
      );
    }
  });

  it("decodes ArrayBuffer, sliced ArrayBufferView, SharedArrayBuffer, and cross-realm buffers", () => {
    const doc = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const reqWire = encodeRequest({
      operation: Operation.PrintJob,
      requestId: 7,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "printer-uri": "ipp://192.168.1.10/ipp/print",
          },
        },
      ],
      data: doc,
    });
    const respWire = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      requestId: 7,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "status-message": "successful-ok",
          },
        },
      ],
    });

    // 1. Plain ArrayBuffer (e.g. await res.arrayBuffer())
    const abCopy = respWire.slice().buffer;
    assert.equal(decode(abCopy).code, StatusCode.SuccessfulOk);
    assert.equal(decodeResponse(abCopy).statusCode, StatusCode.SuccessfulOk);
    assert.equal(
      decodeRequest(reqWire.slice().buffer).operation,
      Operation.PrintJob,
    );

    // 2. Sliced DataView and typed array over exact byte range (with junk padding)
    const padded = new Uint8Array(5 + reqWire.byteLength + 7);
    padded.fill(0xee);
    padded.set(reqWire, 5);
    const dv = new DataView(padded.buffer, 5, reqWire.byteLength);
    const decodedFromDv = decodeRequest(dv);
    assert.equal(decodedFromDv.operation, Operation.PrintJob);
    assert.equal(decodedFromDv.requestId, 7);
    assert.deepEqual(decodedFromDv.data, doc);

    // Sliced Int8Array over exact byte range
    const i8 = new Int8Array(padded.buffer, 5, reqWire.byteLength);
    assert.deepEqual(decodeRequest(i8).data, doc);

    // 3. SharedArrayBuffer directly and via sliced DataView, for both decode and encode
    const sab = new SharedArrayBuffer(respWire.byteLength);
    new Uint8Array(sab).set(respWire);
    const decodedFromSab = decodeResponse(sab);
    assert.equal(decodedFromSab.statusCode, StatusCode.SuccessfulOk);
    assert.deepEqual(
      decodedFromSab.groups[0].attributes["status-message"],
      ["successful-ok"],
    );

    const paddedSab = new SharedArrayBuffer(4 + reqWire.byteLength + 4);
    new Uint8Array(paddedSab).fill(0xaa);
    new Uint8Array(paddedSab, 4, reqWire.byteLength).set(reqWire);
    const decodedFromSabView = decodeRequest(
      new DataView(paddedSab, 4, reqWire.byteLength),
    );
    assert.deepEqual(decodedFromSabView.data, doc);

    const sabDoc = new SharedArrayBuffer(doc.byteLength);
    new Uint8Array(sabDoc).set(doc);
    const encodedWithSab = encodeRequest({
      operation: Operation.PrintJob,
      groups: [],
      data: sabDoc,
    });
    assert.deepEqual(decodeRequest(encodedWithSab).data, doc);

    // 4. Cross-realm ArrayBuffer and cross-realm DataView (e.g. vm, Jest)
    const otherAb = vm.runInNewContext(
      `(() => {
        const src = ${JSON.stringify(Array.from(respWire))};
        const ab = new ArrayBuffer(src.length);
        new Uint8Array(ab).set(src);
        return ab;
      })()`,
    );
    assert.equal(otherAb instanceof ArrayBuffer, false);
    const decodedFromOtherAb = decodeResponse(otherAb);
    assert.equal(decodedFromOtherAb.statusCode, StatusCode.SuccessfulOk);
    assert.deepEqual(
      decodedFromOtherAb.groups[0].attributes["status-message"],
      ["successful-ok"],
    );

    const otherDataAb = vm.runInNewContext(
      `(() => {
        const src = ${JSON.stringify(Array.from(doc))};
        const ab = new ArrayBuffer(src.length);
        new Uint8Array(ab).set(src);
        return ab;
      })()`,
    );
    assert.equal(otherDataAb instanceof ArrayBuffer, false);
    const encodedWithOtherAb = encodeRequest({
      operation: Operation.PrintJob,
      groups: [],
      data: otherDataAb,
    });
    assert.deepEqual(decodeRequest(encodedWithOtherAb).data, doc);

    const otherDv = vm.runInNewContext(
      `(() => {
        const src = ${JSON.stringify(Array.from(reqWire))};
        const ab = new ArrayBuffer(3 + src.length + 3);
        const u8 = new Uint8Array(ab);
        u8.fill(0xff);
        u8.set(src, 3);
        return new DataView(ab, 3, src.length);
      })()`,
    );
    assert.equal(otherDv instanceof DataView, false);
    assert.deepEqual(decodeRequest(otherDv).data, doc);

    // 5. Non-binary values throw TypeError (not IppDecodeError)
    for (const bad of [
      "not-bytes",
      42,
      null,
      undefined,
      [2, 0, 0, 0, 0, 0, 0, 1, 3],
      { byteLength: 9 },
      { [Symbol.toStringTag]: "ArrayBuffer", byteLength: 9 },
    ]) {
      assert.throws(() => decode(bad), TypeError);
      assert.throws(() => decodeRequest(bad), TypeError);
      assert.throws(() => decodeResponse(bad), TypeError);
    }
  });

  it("preserves mismatched wire tags on registered attributes as { tag, value } across decode -> encode", () => {
    const resOctets = Uint8Array.from([0x01, 0x02, 0x03, 0x04]);
    const wire = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      requestId: 55,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "document-format": {
              tag: ValueTag.Keyword,
              value: "application/pdf",
            },
          },
        },
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: {
            "printer-state": { tag: ValueTag.Integer, value: 3 },
            "printer-resolution-default": [
              { tag: ValueTag.OctetString, value: resOctets },
              { tag: ValueTag.Keyword, value: "high" },
            ],
            "media-col": { tag: ValueTag.Keyword, value: "none" },
            copies: {
              tag: ValueTag.BegCollection,
              value: { "x-note": "col-under-scalar" },
            },
            "media-col-default": {
              "media-size": {
                "x-dimension": { tag: ValueTag.Keyword, value: "auto" },
                "y-dimension": 27940,
              },
            },
          },
        },
      ],
    });

    const decoded = decodeResponse(wire);
    const opAttrs = decoded.groups[0].attributes;
    const printerAttrs = decoded.groups[1].attributes;

    assert.deepEqual(opAttrs["document-format"], [
      { tag: ValueTag.Keyword, value: "application/pdf" },
    ]);
    assert.deepEqual(printerAttrs["printer-state"], [
      { tag: ValueTag.Integer, value: 3 },
    ]);
    assert.deepEqual(printerAttrs["printer-resolution-default"], [
      { tag: ValueTag.OctetString, value: resOctets },
      { tag: ValueTag.Keyword, value: "high" },
    ]);
    assert.deepEqual(printerAttrs["media-col"], [
      { tag: ValueTag.Keyword, value: "none" },
    ]);
    assert.deepEqual(printerAttrs["copies"], [
      { tag: ValueTag.BegCollection, value: { "x-note": ["col-under-scalar"] } },
    ]);
    assert.deepEqual(printerAttrs["media-col-default"], [
      {
        "media-size": [
          {
            "x-dimension": [{ tag: ValueTag.Keyword, value: "auto" }],
            "y-dimension": [27940],
          },
        ],
      },
    ]);

    const reencoded = encodeResponse({
      version: decoded.version,
      statusCode: decoded.statusCode,
      requestId: decoded.requestId,
      groups: decoded.groups,
      data: decoded.data,
    });
    assert.deepEqual(reencoded, wire);
    assert.deepEqual(decodeResponse(reencoded), decoded);
  });

  it("rejects fractional and non-integer attribute group delimiter tags", () => {
    for (const badTag of [3.5, 1.5, 2.5, Number.NaN]) {
      assert.throws(
        () =>
          encodeRequest({
            operation: Operation.PrintJob,
            groups: [
              {
                tag: badTag,
                attributes: { "job-name": "bad" },
              },
            ],
          }),
        RangeError,
        `expected encodeRequest to reject group tag ${badTag}`,
      );
      assert.throws(
        () =>
          encodeResponse({
            statusCode: StatusCode.SuccessfulOk,
            groups: [
              {
                tag: badTag,
                attributes: { "status-message": "bad" },
              },
            ],
          }),
        RangeError,
        `expected encodeResponse to reject group tag ${badTag}`,
      );
    }
  });

  it("encodes cross-realm plain objects, Uint8Array, and Date values", () => {
    const xr = vm.runInNewContext(`({
      range: { min: 1, max: 3 },
      resolution: { x: 600, y: 600, units: "dpi" },
      withLang: { lang: "en-us", value: "from-vm" },
      mediaCol: {
        "media-size": { "x-dimension": 21590, "y-dimension": 27940 },
        "media-source": "main",
      },
      taggedKeyword: { tag: 0x44, value: "custom-mode" },
      unknownVal: { tag: 0x5f, raw: new Uint8Array([0xde, 0xad]) },
      customTaggedBytes: { tag: 0x5e, value: new Uint8Array([0x05, 0x06]) },
      octet: new Uint8Array([0x01, 0x02, 0x03, 0x04]),
      date: new Date("2026-07-19T14:25:36.700Z"),
      unregisteredCol: { "x-member": 42 },
      badMap: new Map(),
      badU16: new Uint16Array([1, 2]),
      badDv: new DataView(new ArrayBuffer(4)),
      badAb: new ArrayBuffer(4),
      badClass: new (class Custom {})(),
      spoofDate: { [Symbol.toStringTag]: "Date", getTime() { return 0; } },
      spoofU8: { [Symbol.toStringTag]: "Uint8Array", byteLength: 4 },
    })`);

    assert.equal(xr.octet instanceof Uint8Array, false);
    assert.equal(xr.date instanceof Date, false);
    assert.equal(Object.getPrototypeOf(xr.range) === Object.prototype, false);

    const encoded = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "printer-uri": "ipp://printer.local/ipp/print",
            "job-name": xr.withLang,
          },
        },
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "page-ranges": xr.range,
            "printer-resolution": xr.resolution,
            "media-col": xr.mediaCol,
            "job-password": xr.octet,
            "x-date": xr.date,
            "x-tagged": xr.taggedKeyword,
            "x-unknown": xr.unknownVal,
            "x-custom-bytes": xr.customTaggedBytes,
            "x-col": xr.unregisteredCol,
          },
        },
      ],
    });

    const decoded = decodeRequest(encoded);
    assert.deepEqual(decoded.groups[0].attributes["job-name"], [
      { lang: "en-us", value: "from-vm" },
    ]);
    const job = decoded.groups[1].attributes;
    assert.deepEqual(job["page-ranges"], [{ min: 1, max: 3 }]);
    assert.deepEqual(job["printer-resolution"], [
      { x: 600, y: 600, units: "dpi" },
    ]);
    assert.deepEqual(job["media-col"], [
      {
        "media-size": [{ "x-dimension": [21590], "y-dimension": [27940] }],
        "media-source": ["main"],
      },
    ]);
    assert.deepEqual(job["job-password"], [
      Uint8Array.from([0x01, 0x02, 0x03, 0x04]),
    ]);
    assert.equal(job["x-date"][0].toISOString(), "2026-07-19T14:25:36.700Z");
    assert.deepEqual(job["x-tagged"], ["custom-mode"]);
    assert.deepEqual(job["x-unknown"], [
      { tag: 0x5f, raw: Uint8Array.from([0xde, 0xad]) },
    ]);
    assert.deepEqual(job["x-custom-bytes"], [
      { tag: 0x5e, raw: Uint8Array.from([0x05, 0x06]) },
    ]);
    assert.deepEqual(job["x-col"], [{ "x-member": [42] }]);

    // Cross-realm non-plain objects and spoofed tags are still rejected.
    for (const bad of [
      xr.badMap,
      xr.badU16,
      xr.badDv,
      xr.badAb,
      xr.badClass,
    ]) {
      assert.throws(
        () =>
          encodeRequest({
            operation: Operation.PrintJob,
            groups: [
              { tag: DelimiterTag.JobAttributes, attributes: { "x-bad": bad } },
            ],
          }),
        TypeError,
      );
    }
    assert.throws(
      () =>
        encodeRequest({
          operation: Operation.PrintJob,
          groups: [
            {
              tag: DelimiterTag.PrinterAttributes,
              attributes: { "printer-current-time": xr.spoofDate },
            },
          ],
        }),
      TypeError,
    );
    assert.throws(
      () =>
        encodeRequest({
          operation: Operation.PrintJob,
          groups: [
            {
              tag: DelimiterTag.JobAttributes,
              attributes: { "job-password": xr.spoofU8 },
            },
          ],
        }),
      TypeError,
    );
  });

  it("Printer.print accepts cross-realm plain objects, Uint8Array, and Date via enum resolution", async () => {
    const xr = vm.runInNewContext(`({
      pageRanges: { min: 1, max: 2 },
      jobAttributes: {
        "media-col": {
          "media-size": { "x-dimension": 21590, "y-dimension": 27940 },
          "media-source": "main",
        },
        "job-password": new Uint8Array([0xaa, 0xbb]),
        "x-date": new Date("2026-07-19T14:25:36.700Z"),
        "print-quality": "high",
      },
    })`);
    let sent;
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async (_url, init) => {
        sent = decodeRequest(init.body);
        const wire = encodeResponse({
          requestId: sent.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            {
              tag: DelimiterTag.OperationAttributes,
              attributes: {
                "attributes-charset": "utf-8",
                "attributes-natural-language": "en-us",
              },
            },
            {
              tag: DelimiterTag.JobAttributes,
              attributes: { "job-id": 1, "job-state": 3 },
            },
          ],
        });
        return new Response(wire, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        });
      },
    });
    const job = await printer.print(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), {
      pageRanges: xr.pageRanges,
      jobAttributes: xr.jobAttributes,
    });
    assert.equal(job.id, 1);
    const jobAttrs = sent.groups[1].attributes;
    assert.deepEqual(jobAttrs["page-ranges"], [{ min: 1, max: 2 }]);
    assert.deepEqual(jobAttrs["print-quality"], [5]);
    assert.deepEqual(jobAttrs["job-password"], [Uint8Array.from([0xaa, 0xbb])]);
    assert.equal(jobAttrs["x-date"][0].toISOString(), "2026-07-19T14:25:36.700Z");
  });
});
