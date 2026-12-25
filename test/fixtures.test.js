import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DelimiterTag,
  IPP_ADMIN_DEFINE,
  IPP_DEFAULT,
  IPP_DELETE_ATTRIBUTE,
  IPP_NOT_SETTABLE,
  IPP_NO_VALUE,
  IPP_UNKNOWN,
  IPP_UNSUPPORTED,
  IppDecodeError,
  StatusCode,
  ValueTag,
  decode,
  decodeResponse,
  getGroups,
  isOutOfBand,
} from "../dist/index.js";
import { GENERATED_FIXTURES } from "./support/fixture-builder.js";
import { loadAllFixtures, loadFixture } from "./support/fixtures.js";

describe("synthetic printer response fixtures", () => {
  it("loads at least 12 fixtures and matches builder output for generated files", () => {
    const all = loadAllFixtures();
    assert.ok(all.length >= 12, `Expected >= 12 fixtures, got ${all.length}`);
    assert.equal(all.length, 14);

    for (const spec of GENERATED_FIXTURES) {
      const committed = loadFixture(spec.name);
      const rebuilt = spec.build();
      assert.deepEqual(
        committed,
        rebuilt,
        `Fixture ${spec.name} is out of sync with test/support/fixture-builder.js`,
      );
    }
  });

  it("01: decodes CUPS Get-Printer-Attributes with 150+ distinct attributes", () => {
    const res = decodeResponse(loadFixture("01-cups-get-printer-attributes.hex"));
    assert.deepEqual(res.version, { major: 2, minor: 0 });
    assert.equal(res.statusCode, StatusCode.SuccessfulOk);
    assert.equal(res.requestId, 101);
    assert.equal(res.data.byteLength, 0);

    const printerGroups = getGroups(res, DelimiterTag.PrinterAttributes);
    assert.equal(printerGroups.length, 1);
    const attrs = printerGroups[0];
    const attrCount = Object.keys(attrs).length;
    assert.ok(
      attrCount >= 150,
      `Expected >= 150 printer attributes in CUPS fixture, got ${attrCount}`,
    );

    assert.deepEqual(attrs["printer-name"], ["office-laser"]);
    assert.deepEqual(attrs["printer-state"], [3]);
    assert.deepEqual(attrs["color-supported"], [false]);
    assert.deepEqual(attrs["copies-supported"], [{ min: 1, max: 999 }]);
    assert.deepEqual(attrs["printer-geo-location"], [IPP_UNKNOWN]);
    assert.equal(
      attrs["printer-current-time"][0].toISOString(),
      "2026-12-15T14:30:15.500Z",
    );
    assert.equal(attrs["media-supported"].length, 18);
    assert.equal(attrs["operations-supported"].length, 31);
    assert.deepEqual(attrs["marker-levels"], [78, 92]);
    assert.ok(attrs["printer-supply"][0] instanceof Uint8Array);
    assert.deepEqual(attrs["media-col-default"][0]["media-size"], [
      { "x-dimension": [21590], "y-dimension": [27940] },
    ]);
  });

  it("02: decodes IPP Everywhere printer with nested media-col-database, 1setOf resolutions, and printer-icons URIs", () => {
    const res = decodeResponse(loadFixture("02-ipp-everywhere-printer.hex"));
    assert.equal(res.statusCode, StatusCode.SuccessfulOk);
    const printer = getGroups(res, DelimiterTag.PrinterAttributes)[0];

    assert.deepEqual(printer["printer-icons"], [
      "http://printer.local/icons/printer-48.png",
      "http://printer.local/icons/printer-128.png",
      "http://printer.local/icons/printer-512.png",
    ]);
    assert.deepEqual(printer["printer-resolution-supported"], [
      { x: 300, y: 300, units: "dpi" },
      { x: 600, y: 600, units: "dpi" },
      { x: 1200, y: 600, units: "dpi" },
      { x: 236, y: 236, units: "dpcm" },
    ]);

    const db = printer["media-col-database"];
    assert.equal(db.length, 12);
    assert.deepEqual(db[0]["media-size"], [
      { "x-dimension": [21590], "y-dimension": [27940] },
    ]);
    assert.deepEqual(db[0]["media-source-properties"], [
      {
        "media-source-feed-direction": ["short-edge-first"],
        "media-source-feed-orientation": [3],
      },
    ]);
    // Last entry uses rangeOfInteger inside nested media-size collection
    assert.deepEqual(db[11]["media-size"], [
      {
        "x-dimension": [{ min: 7620, max: 21590 }],
        "y-dimension": [{ min: 12700, max: 35560 }],
      },
    ]);

    const finishings = printer["finishings-col-database"];
    assert.equal(finishings.length, 3);
    assert.deepEqual(finishings[2]["stitching"][0]["stitching-locations"], [
      7000,
      20900,
    ]);
  });

  it("03/04/05: decodes Get-Jobs with 0, 1, and 25 jobs always returning an array", () => {
    const zero = decodeResponse(loadFixture("03-get-jobs-empty.hex"));
    const zeroJobs = getGroups(zero, DelimiterTag.JobAttributes);
    assert.equal(Array.isArray(zeroJobs), true);
    assert.equal(zeroJobs.length, 0);

    const single = decodeResponse(loadFixture("04-get-jobs-single.hex"));
    const oneJob = getGroups(single, DelimiterTag.JobAttributes);
    assert.equal(Array.isArray(oneJob), true);
    assert.equal(oneJob.length, 1);
    assert.deepEqual(oneJob[0]["job-id"], [42]);
    assert.deepEqual(oneJob[0]["job-name"], ["invoice.pdf"]);
    assert.deepEqual(oneJob[0]["job-state"], [5]);
    assert.equal(
      oneJob[0]["date-time-at-creation"][0].toISOString(),
      "2026-12-15T10:20:30.400Z",
    );

    const many = decodeResponse(loadFixture("05-get-jobs-twenty-five.hex"));
    const jobs25 = getGroups(many, DelimiterTag.JobAttributes);
    assert.equal(Array.isArray(jobs25), true);
    assert.equal(jobs25.length, 25);
    assert.deepEqual(jobs25[0]["job-id"], [1001]);
    assert.deepEqual(jobs25[0]["date-time-at-processing"], [IPP_NO_VALUE]);
    assert.deepEqual(jobs25[4]["job-name"], [{ lang: "fr-fr", value: "Rapport #5" }]);
    assert.deepEqual(jobs25[24]["job-id"], [1025]);
  });

  it("06: decodes all 7 out-of-band tags and tolerates stray OOB payloads", () => {
    const res = decodeResponse(loadFixture("06-out-of-band-all-tags.hex"));
    assert.equal(res.statusCode, StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes);
    const printer = getGroups(res, DelimiterTag.PrinterAttributes)[0];

    const expected = [
      ["x-unsupported", IPP_UNSUPPORTED],
      ["x-default", IPP_DEFAULT],
      ["printer-current-time", IPP_UNKNOWN],
      ["media-default", IPP_NO_VALUE],
      ["printer-uuid", IPP_NOT_SETTABLE],
      ["x-delete", IPP_DELETE_ATTRIBUTE],
      ["job-account-id-default", IPP_ADMIN_DEFINE],
      ["x-stray-oob", IPP_NO_VALUE],
    ];
    for (const [name, singleton] of expected) {
      assert.deepEqual(printer[name], [singleton]);
      assert.equal(isOutOfBand(printer[name][0]), true);
    }
    assert.deepEqual(printer["sides-default"], ["one-sided"]);
  });

  it("07: decodes nameWithLanguage and textWithLanguage in non-ASCII languages", () => {
    const res = decodeResponse(loadFixture("07-non-ascii-name-with-language.hex"));
    const printer = getGroups(res, DelimiterTag.PrinterAttributes)[0];

    assert.deepEqual(printer["printer-name"], [
      { lang: "ja-jp", value: "オフィス・レーザー" },
    ]);
    assert.deepEqual(printer["job-name"], [
      { lang: "el-gr", value: "Αναφορά" },
    ]);
    assert.deepEqual(printer["printer-location"], [
      { lang: "ar-sa", value: "الطابق" },
    ]);
    assert.deepEqual(printer["document-name"], [
      { lang: "zh-hant", value: "中文印表機" },
    ]);
    assert.deepEqual(printer["x-localized-label"], [
      { lang: "日本語", value: "ラベル" },
    ]);
  });

  it("08: preserves unknown vendor tags verbatim at top level and inside collections", () => {
    const res = decodeResponse(loadFixture("08-unknown-vendor-tags.hex"));
    const printer = getGroups(res, DelimiterTag.PrinterAttributes)[0];

    assert.deepEqual(printer["printer-name"], ["vendor-mfp"]);
    assert.deepEqual(printer["x-vendor-blob"], [
      { tag: 0x5e, raw: Uint8Array.from([0x00, 0x80, 0xfe, 0xff, 0xca, 0xfe]) },
    ]);
    assert.deepEqual(printer["x-vendor-empty"], [
      { tag: 0x6a, raw: new Uint8Array(0) },
    ]);
    assert.deepEqual(printer["x-ext-syntax"], [
      { tag: 0x7f, raw: Uint8Array.from([0x00, 0x00, 0x01, 0x02, 0x77, 0x78]) },
    ]);
    assert.deepEqual(printer["x-reserved-14"], [
      { tag: 0x14, raw: Uint8Array.from([0xaa, 0xbb]) },
    ]);
    assert.deepEqual(printer["x-vendor-col"], [
      {
        "vendor-token": [
          { tag: 0x5f, raw: Uint8Array.from([0x01, 0x02, 0x03, 0x04]) },
        ],
      },
    ]);
  });

  it("09: decodes error status-code with status-message and unsupported-attributes", () => {
    const res = decodeResponse(loadFixture("09-error-status-with-message.hex"));
    assert.equal(res.statusCode, StatusCode.ClientErrorDocumentFormatNotSupported);
    const ops = getGroups(res, DelimiterTag.OperationAttributes)[0];
    assert.deepEqual(ops["status-message"], [
      'Unsupported document-format "image/tiff"',
    ]);
    assert.deepEqual(ops["detailed-status-message"], [
      { lang: "en-us", value: "Send PDF or PWG Raster" },
    ]);
    const unsupported = getGroups(res, DelimiterTag.UnsupportedAttributes)[0];
    assert.deepEqual(unsupported["document-format"], ["image/tiff"]);
  });

  it("10: preserves wire order across multiple additional groups (unsupported, job, document, subscription)", () => {
    const res = decodeResponse(loadFixture("10-additional-groups-unsupported.hex"));
    assert.equal(
      res.statusCode,
      StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes,
    );
    assert.deepEqual(
      res.groups.map((g) => g.tag),
      [
        DelimiterTag.OperationAttributes,
        DelimiterTag.UnsupportedAttributes,
        DelimiterTag.JobAttributes,
        DelimiterTag.DocumentAttributes,
        DelimiterTag.SubscriptionAttributes,
      ],
    );
    const unsupported = getGroups(res, DelimiterTag.UnsupportedAttributes)[0];
    assert.deepEqual(unsupported["x-staple-gold"], [IPP_UNSUPPORTED]);
    assert.deepEqual(unsupported["sides"], ["two-sided-short-edge"]);
    assert.deepEqual(unsupported["media"], ["iso_a4_210x297mm"]);
    assert.deepEqual(getGroups(res, DelimiterTag.JobAttributes)[0]["job-id"], [77]);
    assert.deepEqual(
      getGroups(res, DelimiterTag.DocumentAttributes)[0]["document-number"],
      [1],
    );
    assert.deepEqual(
      getGroups(res, DelimiterTag.SubscriptionAttributes)[0]["notify-lease-duration"],
      [3600],
    );
  });

  it("11/12/13/14: decodes legacy IPP/1.1 quirks, thermal label printer, multi-printer CUPS, and binary/date boundaries", () => {
    const legacy = decodeResponse(loadFixture("11-ipp11-legacy-laser.hex"));
    assert.deepEqual(legacy.version, { major: 1, minor: 1 });
    const lAttrs = getGroups(legacy, DelimiterTag.PrinterAttributes)[0];
    assert.equal(
      lAttrs["printer-current-time"][0].toISOString(),
      "0070-01-01T00:00:00.000Z",
    );
    assert.equal(
      lAttrs["printer-config-change-date-time"][0].toISOString(),
      "2026-06-15T09:00:00.000Z",
    );
    assert.deepEqual(lAttrs["x-quirk-short-int"], [
      { tag: ValueTag.Integer, raw: Uint8Array.from([0x01, 0x2c]) },
    ]);
    assert.deepEqual(lAttrs["x-quirk-bad-bool"], [
      { tag: ValueTag.Boolean, raw: Uint8Array.from([0x02]) },
    ]);
    assert.equal(lAttrs["x-quirk-bad-month"][0].tag, ValueTag.DateTime);
    assert.equal(lAttrs["x-quirk-bad-unit"][0].tag, ValueTag.Resolution);
    assert.deepEqual(lAttrs["sides-default"], ["one-sided"]);

    const label = decodeResponse(loadFixture("12-thermal-label-printer.hex"));
    const tAttrs = getGroups(label, DelimiterTag.PrinterAttributes)[0];
    assert.deepEqual(tAttrs["media-tracking-supported"], ["gap", "mark", "continuous"]);
    assert.deepEqual(tAttrs["media-size-supported"], [
      {
        "x-dimension": [{ min: 2540, max: 10160 }],
        "y-dimension": [{ min: 1270, max: 30000 }],
      },
    ]);
    assert.deepEqual(tAttrs["printer-resolution-supported"], [
      { x: 203, y: 203, units: "dpi" },
      { x: 300, y: 300, units: "dpi" },
    ]);

    const multi = decodeResponse(loadFixture("13-cups-get-printers-multi.hex"));
    const printers = getGroups(multi, DelimiterTag.PrinterAttributes);
    assert.equal(printers.length, 3);
    assert.deepEqual(
      printers.map((p) => p["printer-name"][0]),
      ["mono-laser", "color-inkjet", "shipping-labels"],
    );
    assert.deepEqual(printers[1]["marker-levels"], [62, 41, 18, 90]);

    const bin = decodeResponse(loadFixture("14-binary-payload-and-dates.hex"));
    const bAttrs = getGroups(bin, DelimiterTag.PrinterAttributes)[0];
    assert.deepEqual(bAttrs["printer-alert"], [
      Uint8Array.from([0x00, 0x80, 0xc0, 0xc1, 0xf5, 0xfe, 0xff, 0x03]),
    ]);
    assert.equal(
      bAttrs["printer-current-time"][0].toISOString(),
      "0000-02-29T12:00:00.000Z",
    );
    assert.equal(
      bAttrs["printer-config-change-date-time"][0].toISOString(),
      "0004-02-29T05:00:00.500Z",
    );
    assert.equal(
      bAttrs["printer-state-change-date-time"][0].toISOString(),
      "0099-12-31T18:29:59.900Z",
    );
    assert.equal(bin.data.byteLength, 64);
    assert.equal(bin.data[0], 0x25);
    assert.equal(bin.data[5], 0xff);
    assert.equal(bin.data[6], 0x03);
  });

  it("decodes every fixture cleanly from a padded non-zero byteOffset subarray", () => {
    for (const { name, bytes } of loadAllFixtures()) {
      const padded = new Uint8Array(bytes.byteLength + 19);
      padded.fill(0xaa);
      padded.set(bytes, 11);
      const slice = padded.subarray(11, 11 + bytes.byteLength);

      const direct = decode(bytes);
      const fromSlice = decode(slice);
      assert.deepEqual(fromSlice, direct, `Subarray decode mismatch on ${name}`);
      assert.notEqual(
        fromSlice.data.buffer,
        padded.buffer,
        `${name}: decoded data must not retain backing buffer`,
      );
      assert.ok(fromSlice.data.buffer.byteLength <= bytes.byteLength);
    }
  });

  it("every prefix of every fixture throws IppDecodeError or decodes cleanly", () => {
    for (const { name, bytes } of loadAllFixtures()) {
      const full = decode(bytes);
      const headerAndAttrsLen = bytes.byteLength - full.data.byteLength;

      for (let len = 0; len < bytes.byteLength; len++) {
        const prefix = bytes.subarray(0, len);
        if (len < headerAndAttrsLen) {
          let err;
          try {
            decode(prefix);
          } catch (caught) {
            err = caught;
          }
          assert.ok(
            err instanceof IppDecodeError,
            `${name} prefix ${len}/${bytes.byteLength}: expected IppDecodeError, got ${String(err)}`,
          );
          assert.ok(
            err.offset >= 0 && err.offset <= len,
            `${name} prefix ${len}: invalid offset ${err.offset}`,
          );
        } else {
          // Prefix ends after end-of-attributes-tag (0x03): must decode cleanly
          // with the correspondingly shorter trailing document data.
          const partial = decode(prefix);
          assert.equal(partial.data.byteLength, len - headerAndAttrsLen);
          assert.deepEqual(partial.groups, full.groups);
        }
      }
    }
  });
});
