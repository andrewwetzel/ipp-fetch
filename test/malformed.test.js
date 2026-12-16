import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DelimiterTag,
  IPP_NO_VALUE,
  IPP_UNSUPPORTED,
  IppDecodeError,
  StatusCode,
  ValueTag,
  decode,
  decodeResponse,
  encode,
  encodeResponse,
} from "../dist/index.js";

function assertDecodeError(bytes, expectedOffset) {
  let caught;
  try {
    decode(bytes);
  } catch (err) {
    caught = err;
  }
  assert.ok(
    caught instanceof IppDecodeError,
    `Expected IppDecodeError, got ${String(caught)}`,
  );
  assert.equal(typeof caught.offset, "number");
  assert.ok(caught.offset >= 0);
  assert.match(caught.message, new RegExp(`byte offset ${caught.offset}`));
  if (expectedOffset !== undefined) {
    assert.equal(caught.offset, expectedOffset);
  }
  return caught;
}

describe("malformed and truncated IPP buffers", () => {
  it("throws IppDecodeError for every prefix length of a full real response", () => {
    const fullResponse = encodeResponse({
      version: { major: 2, minor: 0 },
      statusCode: StatusCode.SuccessfulOk,
      requestId: 99,
      groups: [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": "utf-8",
            "attributes-natural-language": "en-us",
            "status-message": { lang: "en-us", value: "successful-ok" },
          },
        },
        {
          tag: DelimiterTag.PrinterAttributes,
          attributes: {
            "printer-name": "Office Laser",
            "printer-state": 3,
            "printer-is-accepting-jobs": true,
            "printer-current-time": new Date("2026-12-10T15:00:00.000Z"),
            "printer-resolution-default": { x: 600, y: 600, units: "dpi" },
            "copies-supported": { min: 1, max: 99 },
            "printer-alert": Uint8Array.from([0x01, 0xff, 0x00, 0x80]),
            "media-default": IPP_NO_VALUE,
            "media-col-default": {
              "media-size": { "x-dimension": 21590, "y-dimension": 27940 },
              "media-source": ["main", "bypass"],
            },
          },
        },
        {
          tag: DelimiterTag.UnsupportedAttributes,
          attributes: {
            "x-bad": IPP_UNSUPPORTED,
          },
        },
      ],
    });

    const ok = decodeResponse(fullResponse);
    assert.equal(ok.statusCode, StatusCode.SuccessfulOk);

    for (let len = 0; len < fullResponse.byteLength; len++) {
      assertDecodeError(fullResponse.subarray(0, len));
    }
  });

  it("throws IppDecodeError on garbage buffers and never hangs", () => {
    const samples = [
      new Uint8Array(0),
      new Uint8Array(7),
      new Uint8Array(64).fill(0x00),
      new Uint8Array(64).fill(0xff),
      new TextEncoder().encode("HTTP/1.1 500 Internal Server Error\r\n\r\n"),
      new TextEncoder().encode('{"error":"not ipp"}'),
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1]),
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1, 0x00, 0x03]),
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1, 0x21, 0, 1, 0x61, 0, 4, 0, 0, 0, 1, 0x03,
      ]),
      Uint8Array.from([0xff, 0, 0, 0, 0, 0, 0, 1, 0x03]),
      Uint8Array.from([2, 0x80, 0, 0, 0, 0, 0, 1, 0x03]),
    ];

    for (const sample of samples) {
      assertDecodeError(sample);
    }

    let seed = 0x12345678;
    const nextByte = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 24) & 0xff;
    };
    for (let i = 0; i < 50; i++) {
      const buf = new Uint8Array(8 + (i % 40));
      for (let j = 0; j < buf.length; j++) buf[j] = nextByte();
      buf[0] = 2;
      buf[1] = 0;
      for (let j = 8; j < buf.length; j++) {
        if (buf[j] === 0x03) buf[j] = 0x44;
      }
      assertDecodeError(buf);
    }
  });

  it("rejects framing errors (negative lengths, orphaned additional values) with exact byte offsets", () => {
    // Negative name length (0x8000 = -32768) at offset 10
    assertDecodeError(
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x44, 0x80, 0x00, 0x03]),
      10,
    );

    // Negative value length at offset 13
    assertDecodeError(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x44, 0x00, 0x01, 0x61, 0xff, 0xff, 0x03,
      ]),
      13,
    );

    // Additional value (nameLen = 0) with no preceding attribute at offset 9
    assertDecodeError(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1, 0x01, 0x21, 0x00, 0x00, 0x00, 0x04, 0, 0, 0, 1,
        0x03,
      ]),
      9,
    );
  });

  it("tolerates value-level anomalies by ignoring out-of-band payloads and falling back to { tag, raw }", () => {
    const trailingGoodAttr = [
      ValueTag.Keyword, 0, 2, 0x6f, 0x6b, 0, 3, 0x79, 0x65, 0x73, // ok = "yes"
      0x03,
    ];

    // Out-of-band tag with non-zero payload: payload ignored, subsequent attribute intact.
    const oobWithData = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.NoValue, 0, 1, 0x61, 0, 3, 0xde, 0xad, 0xbe,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(oobWithData.groups[0].attributes["a"], [IPP_NO_VALUE]);
    assert.deepEqual(oobWithData.groups[0].attributes["ok"], ["yes"]);

    // Invalid dateTime (month 13, bad direction, wrong length) -> { tag, raw } without throwing.
    const badMonthBytes = Uint8Array.from([
      0x07, 0xea, 13, 1, 0, 0, 0, 0, 0x2b, 0, 0,
    ]);
    const badMonth = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.DateTime, 0, 1, 0x61, 0, 11, ...badMonthBytes,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(badMonth.groups[0].attributes["a"], [
      { tag: ValueTag.DateTime, raw: badMonthBytes },
    ]);
    assert.deepEqual(badMonth.groups[0].attributes["ok"], ["yes"]);

    const badDirBytes = Uint8Array.from([
      0x07, 0xea, 1, 1, 0, 0, 0, 0, 0x58, 0, 0,
    ]);
    const badDir = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.DateTime, 0, 1, 0x61, 0, 11, ...badDirBytes,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(badDir.groups[0].attributes["a"], [
      { tag: ValueTag.DateTime, raw: badDirBytes },
    ]);

    const shortDateBytes = Uint8Array.from([0x07, 0xea, 3, 15, 10]);
    const shortDate = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.DateTime, 0, 1, 0x61, 0, 5, ...shortDateBytes,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(shortDate.groups[0].attributes["a"], [
      { tag: ValueTag.DateTime, raw: shortDateBytes },
    ]);
    assert.deepEqual(shortDate.groups[0].attributes["ok"], ["yes"]);

    // Impossible calendar dates (e.g. 2026-02-30, 2026-02-29, 2026-04-31) -> { tag, raw }.
    for (const [yHi, yLo, mo, da] of [
      [0x07, 0xea, 2, 30], // 2026-02-30
      [0x07, 0xea, 2, 29], // 2026-02-29 (non-leap year)
      [0x07, 0xea, 4, 31], // 2026-04-31
    ]) {
      const badCalBytes = Uint8Array.from([
        yHi, yLo, mo, da, 0, 0, 0, 0, 0x2b, 0, 0,
      ]);
      const badCal = decode(
        Uint8Array.from([
          2, 0, 0, 0, 0, 0, 0, 1,
          0x01,
          ValueTag.DateTime, 0, 1, 0x61, 0, 11, ...badCalBytes,
          ...trailingGoodAttr,
        ]),
      );
      assert.deepEqual(badCal.groups[0].attributes["a"], [
        { tag: ValueTag.DateTime, raw: badCalBytes },
      ]);
    }

    // Valid leap day (2024-02-29) still decodes as Date.
    const leapDay = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.DateTime, 0, 1, 0x61, 0, 11,
        0x07, 0xe8, 2, 29, 0, 0, 0, 0, 0x2b, 0, 0,
        0x03,
      ]),
    );
    assert.equal(
      leapDay.groups[0].attributes["a"][0].toISOString(),
      "2024-02-29T00:00:00.000Z",
    );

    // Year 0 is a leap year in the proleptic Gregorian calendar; 0000-02-29 must
    // decode directly without rolling over to 0000-03-01 via Date.UTC (1900).
    const yearZeroLeapDay = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.DateTime, 0, 1, 0x61, 0, 11,
        0x00, 0x00, 2, 29, 12, 0, 0, 0, 0x2b, 0, 0,
        0x03,
      ]),
    );
    assert.equal(
      yearZeroLeapDay.groups[0].attributes["a"][0].toISOString(),
      "0000-02-29T12:00:00.000Z",
    );

    // Year 1 is not a leap year; 0001-02-29 must fall back to { tag, raw }.
    const yearOneBadLeapBytes = Uint8Array.from([
      0x00, 0x01, 2, 29, 12, 0, 0, 0, 0x2b, 0, 0,
    ]);
    const yearOneBadLeap = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.DateTime, 0, 1, 0x61, 0, 11, ...yearOneBadLeapBytes,
        0x03,
      ]),
    );
    assert.deepEqual(yearOneBadLeap.groups[0].attributes["a"], [
      { tag: ValueTag.DateTime, raw: yearOneBadLeapBytes },
    ]);

    // Leading UTF-8 BOM (0xEF 0xBB 0xBF / U+FEFF) must not be stripped from
    // string values or attribute names (a 3-byte BOM name must not become "").
    const bomWire = Uint8Array.from([
      2, 0, 0, 0, 0, 0, 0, 1,
      0x01,
      ValueTag.TextWithoutLanguage,
      0, 3, 0xef, 0xbb, 0xbf,
      0, 6, 0xef, 0xbb, 0xbf, 0x61, 0x62, 0x63,
      0x03,
    ]);
    const bomDecoded = decode(bomWire);
    assert.deepEqual(bomDecoded.groups[0].attributes["\uFEFF"], [
      "\uFEFFabc",
    ]);

    // Boolean other than 0 or 1, and boolean of wrong length -> { tag, raw }.
    const badBool = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.Boolean, 0, 1, 0x61, 0, 1, 0x02,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(badBool.groups[0].attributes["a"], [
      { tag: ValueTag.Boolean, raw: Uint8Array.from([0x02]) },
    ]);
    assert.deepEqual(badBool.groups[0].attributes["ok"], ["yes"]);

    const longBoolBytes = Uint8Array.from([0x01, 0x00]);
    const longBool = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.Boolean, 0, 1, 0x61, 0, 2, ...longBoolBytes,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(longBool.groups[0].attributes["a"], [
      { tag: ValueTag.Boolean, raw: longBoolBytes },
    ]);

    // Wrong-length integer -> { tag, raw }.
    const shortInt = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.Integer, 0, 1, 0x61, 0, 2, 0x00, 0x01,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(shortInt.groups[0].attributes["a"], [
      { tag: ValueTag.Integer, raw: Uint8Array.from([0x00, 0x01]) },
    ]);

    // Resolution with invalid unit code 5, and resolution of wrong length -> { tag, raw }.
    const badResBytes = Uint8Array.from([0, 0, 2, 0x58, 0, 0, 2, 0x58, 5]);
    const badRes = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.Resolution, 0, 1, 0x61, 0, 9, ...badResBytes,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(badRes.groups[0].attributes["a"], [
      { tag: ValueTag.Resolution, raw: badResBytes },
    ]);

    const shortResBytes = Uint8Array.from([0, 0, 2, 0x58]);
    const shortRes = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.Resolution, 0, 1, 0x61, 0, 4, ...shortResBytes,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(shortRes.groups[0].attributes["a"], [
      { tag: ValueTag.Resolution, raw: shortResBytes },
    ]);

    // Non-positive resolution coordinates (x <= 0 or y <= 0) -> { tag, raw }.
    for (const nonPosResBytes of [
      Uint8Array.from([0, 0, 0, 0, 0, 0, 2, 0x58, 3]), // x = 0, y = 600
      Uint8Array.from([0, 0, 2, 0x58, 0xff, 0xff, 0xfe, 0xd4, 3]), // x = 600, y = -300
    ]) {
      const nonPosRes = decode(
        Uint8Array.from([
          2, 0, 0, 0, 0, 0, 0, 1,
          0x01,
          ValueTag.Resolution, 0, 1, 0x61, 0, 9, ...nonPosResBytes,
          ...trailingGoodAttr,
        ]),
      );
      assert.deepEqual(nonPosRes.groups[0].attributes["a"], [
        { tag: ValueTag.Resolution, raw: nonPosResBytes },
      ]);
    }

    // rangeOfInteger of wrong length -> { tag, raw }.
    const shortRangeBytes = Uint8Array.from([0, 0, 0, 1]);
    const shortRange = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.RangeOfInteger, 0, 1, 0x61, 0, 4, ...shortRangeBytes,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(shortRange.groups[0].attributes["a"], [
      { tag: ValueTag.RangeOfInteger, raw: shortRangeBytes },
    ]);

    // textWithLanguage under 4 bytes and with mismatched inner length -> { tag, raw }.
    const tinyLangBytes = Uint8Array.from([0x00, 0x01]);
    const tinyLang = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.TextWithLanguage, 0, 1, 0x61, 0, 2, ...tinyLangBytes,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(tinyLang.groups[0].attributes["a"], [
      { tag: ValueTag.TextWithLanguage, raw: tinyLangBytes },
    ]);

    const badLangBytes = Uint8Array.from([0, 2, 0x65, 0x6e, 0, 5]);
    const badLang = decode(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.TextWithLanguage, 0, 1, 0x61, 0, 6, ...badLangBytes,
        ...trailingGoodAttr,
      ]),
    );
    assert.deepEqual(badLang.groups[0].attributes["a"], [
      { tag: ValueTag.TextWithLanguage, raw: badLangBytes },
    ]);
    assert.deepEqual(badLang.groups[0].attributes["ok"], ["yes"]);
  });

  it("preserves malformed values through decode -> encode -> decode, including under registered collection names", () => {
    const mediaColName = Array.from(new TextEncoder().encode("media-col"));
    const fixtures = [
      // Malformed 2-byte integer under registered collection name "media-col"
      Uint8Array.from([
        2, 0, 0, 2, 0, 0, 0, 1,
        0x02,
        ValueTag.Integer, 0, mediaColName.length, ...mediaColName, 0, 2, 0x00, 0x01,
        0x03,
      ]),
      // Malformed dateTime, boolean, resolution, rangeOfInteger, and withLanguage
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x04,
        ValueTag.DateTime, 0, 1, 0x64, 0, 5, 0x07, 0xea, 3, 15, 10,
        ValueTag.DateTime, 0, 2, 0x64, 0x32, 0, 11, 0x07, 0xea, 2, 30, 0, 0, 0, 0, 0x2b, 0, 0,
        ValueTag.Boolean, 0, 1, 0x62, 0, 1, 0x02,
        ValueTag.Resolution, 0, 1, 0x72, 0, 4, 0, 0, 2, 0x58,
        ValueTag.Resolution, 0, 2, 0x72, 0x32, 0, 9, 0, 0, 0, 0, 0, 0, 2, 0x58, 3,
        ValueTag.RangeOfInteger, 0, 1, 0x67, 0, 4, 0, 0, 0, 1,
        ValueTag.TextWithLanguage, 0, 1, 0x74, 0, 2, 0x00, 0x01,
        0x03,
      ]),
    ];

    for (const wire of fixtures) {
      const first = decode(wire);
      const reencoded = encode({
        version: first.version,
        statusCode: first.code,
        requestId: first.requestId,
        groups: first.groups,
        data: first.data,
      });
      const second = decode(reencoded);
      assert.deepEqual(second, first);
      assert.deepEqual(reencoded, wire);
    }
  });

  it("rejects malformed and overly nested collections without crashing", () => {
    // Stray endCollection outside a collection
    assertDecodeError(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1, 0x01, ValueTag.EndCollection, 0, 0, 0, 0, 0x03,
      ]),
      9,
    );

    // Stray memberAttrName outside a collection
    assertDecodeError(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1, 0x01, ValueTag.MemberAttrName, 0, 0, 0, 1, 0x61,
        0x03,
      ]),
      9,
    );

    // Unterminated collection hitting end-of-attributes delimiter
    assertDecodeError(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1, 0x01, ValueTag.BegCollection, 0, 1, 0x63, 0, 0,
        0x03,
      ]),
      15,
    );

    // MemberAttrName with no value before endCollection
    assertDecodeError(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.BegCollection, 0, 1, 0x63, 0, 0,
        ValueTag.MemberAttrName, 0, 0, 0, 1, 0x6d,
        ValueTag.EndCollection, 0, 0, 0, 0,
        0x03,
      ]),
      21,
    );

    // Value before memberAttrName inside collection
    assertDecodeError(
      Uint8Array.from([
        2, 0, 0, 0, 0, 0, 0, 1,
        0x01,
        ValueTag.BegCollection, 0, 1, 0x63, 0, 0,
        ValueTag.Integer, 0, 0, 0, 4, 0, 0, 0, 1,
        ValueTag.EndCollection, 0, 0, 0, 0,
        0x03,
      ]),
      15,
    );

    // Deeply nested begCollection (40 levels > max depth 32) throws cleanly
    const deep = [2, 0, 0, 0, 0, 0, 0, 1, 0x01];
    deep.push(ValueTag.BegCollection, 0, 1, 0x63, 0, 0);
    for (let i = 0; i < 40; i++) {
      deep.push(ValueTag.MemberAttrName, 0, 0, 0, 1, 0x6d);
      deep.push(ValueTag.BegCollection, 0, 0, 0, 0);
    }
    deep.push(0x03);
    assertDecodeError(Uint8Array.from(deep));
  });
});
