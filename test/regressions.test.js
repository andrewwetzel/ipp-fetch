import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DelimiterTag,
  IPP_NO_VALUE,
  IPP_UNKNOWN,
  IPP_UNSUPPORTED,
  IppDecodeError,
  Operation,
  StatusCode,
  ValueTag,
  decodeRequest,
  decodeResponse,
  encodeRequest,
  encodeResponse,
  getGroups,
  isOutOfBand,
} from "../dist/index.js";

function buildSingleAttrResponse(tag, name, valueBytes) {
  const enc = new TextEncoder();
  const nameBytes = enc.encode(name);
  const out = new Uint8Array(
    8 + 1 + 1 + 2 + nameBytes.length + 2 + valueBytes.length + 1,
  );
  const view = new DataView(out.buffer);
  out[0] = 2;
  out[1] = 0;
  view.setUint16(2, StatusCode.SuccessfulOk, false);
  view.setInt32(4, 1, false);
  let p = 8;
  out[p++] = DelimiterTag.PrinterAttributes;
  out[p++] = tag;
  view.setUint16(p, nameBytes.length, false);
  p += 2;
  out.set(nameBytes, p);
  p += nameBytes.length;
  view.setUint16(p, valueBytes.length, false);
  p += 2;
  out.set(valueBytes, p);
  p += valueBytes.length;
  out[p++] = DelimiterTag.EndOfAttributes;
  return out;
}

describe("ipp regression suite", () => {
  it("ipp #66: dateTime encodes 1-based month and decodes positive/negative UTC offsets accurately", () => {
    // 2026-03-15 10:30:45.6 UTC-05:00 => 2026-03-15T15:30:45.600Z
    const estWire = buildSingleAttrResponse(
      ValueTag.DateTime,
      "printer-current-time",
      [0x07, 0xea, 3, 15, 10, 30, 45, 6, 0x2d, 5, 0],
    );
    const estDecoded = decodeResponse(estWire);
    const estDate = estDecoded.groups[0].attributes["printer-current-time"][0];
    assert.equal(estDate.toISOString(), "2026-03-15T15:30:45.600Z");

    // 2026-12-31 23:45:00.0 UTC+05:30 => 2026-12-31T18:15:00.000Z
    const istWire = buildSingleAttrResponse(
      ValueTag.DateTime,
      "printer-current-time",
      [0x07, 0xea, 12, 31, 23, 45, 0, 0, 0x2b, 5, 30],
    );
    const istDecoded = decodeResponse(istWire);
    const istDate = istDecoded.groups[0].attributes["printer-current-time"][0];
    assert.equal(istDate.toISOString(), "2026-12-31T18:15:00.000Z");

    // Round-trip encode uses 1-based month (January = 1) and "+00:00"
    const janDate = new Date("2026-01-05T08:09:10.400Z");
    const encoded = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: { "printer-current-time": janDate },
        },
      ],
    });
    const dtOffset = 8 + 1 + 1 + 2 + "printer-current-time".length + 2;
    assert.deepEqual(
      Array.from(encoded.subarray(dtOffset, dtOffset + 11)),
      [0x07, 0xea, 1, 5, 8, 9, 10, 4, 0x2b, 0, 0],
    );
    const roundTripped = decodeResponse(encoded);
    assert.equal(
      roundTripped.groups[0].attributes["printer-current-time"][0].toISOString(),
      janDate.toISOString(),
    );
  });

  it("ipp #11: textWithLanguage and nameWithLanguage encode and decode as { lang, value }", () => {
    const encoded = encodeResponse({
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "status-message": { lang: "fr-fr", value: "Impression réussie" },
          },
        },
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "job-name": { lang: "en-gb", value: "Quarterly Report" },
          },
        },
      ],
    });

    const decoded = decodeResponse(encoded);
    assert.deepEqual(decoded.groups[0].attributes["status-message"], [
      { lang: "fr-fr", value: "Impression réussie" },
    ]);
    assert.deepEqual(decoded.groups[1].attributes["job-name"], [
      { lang: "en-gb", value: "Quarterly Report" },
    ]);
  });

  it("ipp parser.js: repeated groups always decode as an array for 0, 1, or many jobs", () => {
    const makeGetJobsResponse = (jobIds) =>
      decodeResponse(
        encodeResponse({
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            {
              tag: DelimiterTag.OperationAttributes,
              attributes: {
                "attributes-charset": "utf-8",
                "attributes-natural-language": "en-us",
              },
            },
            ...jobIds.map((id) => ({
              tag: DelimiterTag.JobAttributes,
              attributes: { "job-id": id, "job-state": 3 },
            })),
          ],
        }),
      );

    const zero = getGroups(makeGetJobsResponse([]), DelimiterTag.JobAttributes);
    assert.equal(Array.isArray(zero), true);
    assert.equal(zero.length, 0);

    const one = getGroups(makeGetJobsResponse([10]), DelimiterTag.JobAttributes);
    assert.equal(Array.isArray(one), true);
    assert.equal(one.length, 1);
    assert.deepEqual(one[0]["job-id"], [10]);

    const many = getGroups(
      makeGetJobsResponse([10, 11, 12]),
      DelimiterTag.JobAttributes,
    );
    assert.equal(Array.isArray(many), true);
    assert.equal(many.length, 3);
    assert.deepEqual(
      many.map((g) => g["job-id"][0]),
      [10, 11, 12],
    );
  });

  it("ipp #55: octetString attributes and document data stay raw Uint8Array without UTF-8 corruption", () => {
    const invalidUtf8 = Uint8Array.from([
      0x80, 0x81, 0xc0, 0xc1, 0xf5, 0xfe, 0xff, 0x00,
    ]);
    const docBytes = Uint8Array.from([
      0x1b, 0x25, 0x2d, 0x31, 0x32, 0x33, 0x34, 0x35, 0x58, 0xff, 0x80,
    ]);

    const encoded = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "printer-uri": "ipp://printer.local/ipp/print",
          },
        },
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "job-password": invalidUtf8,
          },
        },
      ],
      data: docBytes,
    });

    const decoded = decodeRequest(encoded);
    const pw = decoded.groups[1].attributes["job-password"][0];
    assert.equal(pw instanceof Uint8Array, true);
    assert.deepEqual(pw, invalidUtf8);
    assert.equal(decoded.data instanceof Uint8Array, true);
    assert.deepEqual(decoded.data, docBytes);
  });

  it("ipp #59 and #90: collections support 1setOf arrays and rangeOfInteger members", () => {
    const encoded = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "printer-uri": "ipp://printer.local/ipp/print",
          },
        },
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            overrides: {
              pages: [
                { min: 1, max: 3 },
                { min: 5, max: 7 },
              ],
              "media-col": {
                "media-size": {
                  "x-dimension": { min: 10000, max: 21590 },
                  "y-dimension": { min: 14800, max: 29700 },
                },
                "media-source": ["main", "alternate"],
              },
            },
          },
        },
      ],
    });

    const decoded = decodeRequest(encoded);
    assert.deepEqual(decoded.groups[1].attributes["overrides"], [
      {
        pages: [
          { min: 1, max: 3 },
          { min: 5, max: 7 },
        ],
        "media-col": [
          {
            "media-size": [
              {
                "x-dimension": [{ min: 10000, max: 21590 }],
                "y-dimension": [{ min: 14800, max: 29700 }],
              },
            ],
            "media-source": ["main", "alternate"],
          },
        ],
      },
    ]);
  });

  it("ipp #43: tags a collection, its members and its end exactly as RFC 8010 §3.1.6 lays them out", () => {
    const ascii = (text) => Array.from(text, (ch) => ch.charCodeAt(0));
    const encoded = encodeRequest({
      operation: Operation.PrintJob,
      requestId: 1,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "media-col": {
              "media-size": { "x-dimension": 21000, "y-dimension": 29700 },
              "media-type": ["stationery", "labels"],
            },
          },
        },
      ],
    });
    const expected = [
      [2, 0, 0x00, 0x02, 0, 0, 0, 1], // IPP/2.0, Print-Job, request 1
      [0x02], // job-attributes-tag
      [0x34, 0, 9, ...ascii("media-col"), 0, 0], // begCollection
      [0x4a, 0, 0, 0, 10, ...ascii("media-size")], // memberAttrName
      [0x34, 0, 0, 0, 0], // begCollection, nested
      [0x4a, 0, 0, 0, 11, ...ascii("x-dimension")],
      [0x21, 0, 0, 0, 4, 0x00, 0x00, 0x52, 0x08], // integer 21000
      [0x4a, 0, 0, 0, 11, ...ascii("y-dimension")],
      [0x21, 0, 0, 0, 4, 0x00, 0x00, 0x74, 0x04], // integer 29700
      [0x37, 0, 0, 0, 0], // endCollection
      [0x4a, 0, 0, 0, 10, ...ascii("media-type")],
      [0x44, 0, 0, 0, 10, ...ascii("stationery")], // keyword
      [0x44, 0, 0, 0, 6, ...ascii("labels")], // additional value
      [0x37, 0, 0, 0, 0], // endCollection
      [0x03], // end-of-attributes-tag
    ].flat();
    assert.deepEqual(Array.from(encoded), expected);
    assert.deepEqual(decodeRequest(encoded).groups[0].attributes["media-col"], [
      {
        "media-size": [{ "x-dimension": [21000], "y-dimension": [29700] }],
        "media-type": ["stationery", "labels"],
      },
    ]);
  });

  it("ipp #26, #48, and #104: out-of-band tags decode as exported typed values, never undefined", () => {
    const encoded = encodeResponse({
      statusCode: StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes,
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
            "printer-current-time": IPP_UNKNOWN,
            "media-default": IPP_NO_VALUE,
            "x-unsupported-attr": IPP_UNSUPPORTED,
          },
        },
      ],
    });

    const decoded = decodeResponse(encoded);
    const printer = decoded.groups[1].attributes;
    assert.notEqual(printer["printer-current-time"][0], undefined);
    assert.notEqual(printer["media-default"][0], undefined);
    assert.notEqual(printer["x-unsupported-attr"][0], undefined);

    assert.deepEqual(printer["printer-current-time"], [IPP_UNKNOWN]);
    assert.deepEqual(printer["media-default"], [IPP_NO_VALUE]);
    assert.deepEqual(printer["x-unsupported-attr"], [IPP_UNSUPPORTED]);
    assert.equal(isOutOfBand(printer["printer-current-time"][0]), true);
    assert.equal(isOutOfBand(printer["media-default"][0]), true);
    assert.equal(isOutOfBand(printer["x-unsupported-attr"][0]), true);
  });

  it("ipp #78: unknown attribute names never throw and encode via explicit { tag, value } or JS type defaults", () => {
    const raw = Uint8Array.from([1, 2, 3]);
    const now = new Date("2026-06-01T12:00:00.000Z");

    const encoded = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "printer-uri": "ipp://printer.local/ipp/print",
          },
        },
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "vendor-flag": true,
            "vendor-count": 7,
            "vendor-note": "custom text",
            "vendor-keyword": { tag: ValueTag.Keyword, value: "custom-mode" },
            "vendor-enum": { tag: ValueTag.Enum, value: 42 },
            "vendor-bytes": raw,
            "vendor-time": now,
            "vendor-range": { min: 2, max: 9 },
            "vendor-res": { x: 300, y: 300, units: "dpi" },
            "vendor-col": { "vendor-sub": "nested" },
          },
        },
      ],
    });

    const decoded = decodeRequest(encoded);
    const job = decoded.groups[1].attributes;
    assert.deepEqual(job["vendor-flag"], [true]);
    assert.deepEqual(job["vendor-count"], [7]);
    assert.deepEqual(job["vendor-note"], ["custom text"]);
    assert.deepEqual(job["vendor-keyword"], ["custom-mode"]);
    assert.deepEqual(job["vendor-enum"], [42]);
    assert.deepEqual(job["vendor-bytes"], [raw]);
    assert.equal(job["vendor-time"][0].toISOString(), now.toISOString());
    assert.deepEqual(job["vendor-range"], [{ min: 2, max: 9 }]);
    assert.deepEqual(job["vendor-res"], [{ x: 300, y: 300, units: "dpi" }]);
    assert.deepEqual(job["vendor-col"], [{ "vendor-sub": ["nested"] }]);

    // Verify explicit { tag, value } emitted the exact wire tag bytes rather than defaults.
    const findAttrTag = (buf, attrName) => {
      const nameBytes = new TextEncoder().encode(attrName);
      for (let i = 9; i + 2 + nameBytes.length <= buf.length; i++) {
        if (buf[i] === 0 && buf[i + 1] === nameBytes.length) {
          let match = true;
          for (let j = 0; j < nameBytes.length; j++) {
            if (buf[i + 2 + j] !== nameBytes[j]) {
              match = false;
              break;
            }
          }
          if (match) return buf[i - 1];
        }
      }
      return undefined;
    };
    assert.equal(findAttrTag(encoded, "vendor-keyword"), ValueTag.Keyword);
    assert.equal(findAttrTag(encoded, "vendor-enum"), ValueTag.Enum);
    assert.equal(
      findAttrTag(encoded, "vendor-note"),
      ValueTag.TextWithoutLanguage,
    );
  });

  it("ipp #81: resolution enforces { x, y, units } and rejects string values instead of silently encoding garbage", () => {
    assert.throws(
      () =>
        encodeRequest({
          operation: Operation.PrintJob,
          groups: [
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "printer-resolution": "600dpi",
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
                "printer-resolution": { x: 0, y: 600, units: "dpi" },
              },
            },
          ],
        }),
      RangeError,
    );

    const valid = encodeRequest({
      operation: Operation.PrintJob,
      groups: [
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "printer-resolution": { x: 1200, y: 600, units: "dpi" },
          },
        },
      ],
    });
    const decoded = decodeRequest(valid);
    assert.deepEqual(decoded.groups[0].attributes["printer-resolution"], [
      { x: 1200, y: 600, units: "dpi" },
    ]);
  });

  it("ipp #72: page-ranges enforces { min, max } and rejects string or tuple shapes", () => {
    assert.throws(
      () =>
        encodeRequest({
          operation: Operation.PrintJob,
          groups: [
            {
              tag: DelimiterTag.JobAttributes,
              attributes: { "page-ranges": "1-3" },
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
              attributes: { "page-ranges": [1, 3] },
            },
          ],
        }),
      TypeError,
    );
  });

  it("ipp #100: malformed response throws IppDecodeError naming the byte offset", () => {
    const htmlErrorPage = new TextEncoder().encode(
      "<html><body>502 Bad Gateway</body></html>",
    );
    assert.throws(
      () => decodeResponse(htmlErrorPage),
      (err) => {
        assert.ok(err instanceof IppDecodeError);
        assert.equal(typeof err.offset, "number");
        assert.match(err.message, /byte offset \d+/);
        return true;
      },
    );
  });
});
