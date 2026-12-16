/**
 * Independent RFC 8010 binary IPP wire builder for generating realistic,
 * synthetic printer-response fixtures without importing src/encode.ts.
 *
 * Run `node test/support/fixture-builder.js --write` to regenerate the
 * builder-produced `.hex` files under fixtures/.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES_DIR, formatHex } from "./fixtures.js";

const utf8 = new TextEncoder();

// RFC 8010 delimiter and value tags
const D = {
  OPERATION: 0x01,
  JOB: 0x02,
  END: 0x03,
  PRINTER: 0x04,
  UNSUPPORTED: 0x05,
  SUBSCRIPTION: 0x06,
  DOCUMENT: 0x09,
};

const T = {
  UNSUPPORTED: 0x10,
  DEFAULT: 0x11,
  UNKNOWN: 0x12,
  NO_VALUE: 0x13,
  NOT_SETTABLE: 0x15,
  DELETE_ATTR: 0x16,
  ADMIN_DEFINE: 0x17,
  INTEGER: 0x21,
  BOOLEAN: 0x22,
  ENUM: 0x23,
  OCTET_STRING: 0x30,
  DATE_TIME: 0x31,
  RESOLUTION: 0x32,
  RANGE: 0x33,
  BEG_COL: 0x34,
  TEXT_LANG: 0x35,
  NAME_LANG: 0x36,
  END_COL: 0x37,
  TEXT: 0x41,
  NAME: 0x42,
  KEYWORD: 0x44,
  URI: 0x45,
  URI_SCHEME: 0x46,
  CHARSET: 0x47,
  NAT_LANG: 0x48,
  MIME: 0x49,
  MEMBER_NAME: 0x4a,
};

class WireWriter {
  constructor() {
    this.chunks = [];
  }

  u8(v) {
    this.chunks.push(v & 0xff);
    return this;
  }

  u16(v) {
    this.chunks.push((v >>> 8) & 0xff, v & 0xff);
    return this;
  }

  i32(v) {
    this.chunks.push(
      (v >>> 24) & 0xff,
      (v >>> 16) & 0xff,
      (v >>> 8) & 0xff,
      v & 0xff,
    );
    return this;
  }

  raw(bytes) {
    for (let i = 0; i < bytes.length; i++) {
      this.chunks.push(bytes[i] & 0xff);
    }
    return this;
  }

  header(major, minor, statusCode, requestId) {
    return this.u8(major).u8(minor).u16(statusCode).i32(requestId);
  }

  group(delimiterTag) {
    return this.u8(delimiterTag);
  }

  end() {
    return this.u8(D.END);
  }

  record(tag, name, valueBytes) {
    const nameBytes = name.length === 0 ? new Uint8Array(0) : utf8.encode(name);
    this.u8(tag).u16(nameBytes.byteLength).raw(nameBytes);
    this.u16(valueBytes.length).raw(valueBytes);
    return this;
  }

  str(tag, name, values) {
    const list = Array.isArray(values) ? values : [values];
    for (let i = 0; i < list.length; i++) {
      this.record(tag, i === 0 ? name : "", utf8.encode(list[i]));
    }
    return this;
  }

  int(tag, name, values) {
    const list = Array.isArray(values) ? values : [values];
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      const b = [
        (n >>> 24) & 0xff,
        (n >>> 16) & 0xff,
        (n >>> 8) & 0xff,
        n & 0xff,
      ];
      this.record(tag, i === 0 ? name : "", b);
    }
    return this;
  }

  bool(name, values) {
    const list = Array.isArray(values) ? values : [values];
    for (let i = 0; i < list.length; i++) {
      this.record(T.BOOLEAN, i === 0 ? name : "", [list[i] ? 1 : 0]);
    }
    return this;
  }

  range(name, ranges) {
    const list = Array.isArray(ranges[0]) ? ranges : [ranges];
    for (let i = 0; i < list.length; i++) {
      const [lo, hi] = list[i];
      this.record(T.RANGE, i === 0 ? name : "", [
        (lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff,
        (hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff,
      ]);
    }
    return this;
  }

  resolution(name, list) {
    for (let i = 0; i < list.length; i++) {
      const [x, y, unit] = list[i];
      this.record(T.RESOLUTION, i === 0 ? name : "", [
        (x >>> 24) & 0xff, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff,
        (y >>> 24) & 0xff, (y >>> 16) & 0xff, (y >>> 8) & 0xff, y & 0xff,
        unit === "dpi" ? 3 : 4,
      ]);
    }
    return this;
  }

  dateTime(name, year, month, day, hour, minute, second, deci, dirChar, tzH, tzM) {
    return this.record(T.DATE_TIME, name, [
      (year >>> 8) & 0xff,
      year & 0xff,
      month,
      day,
      hour,
      minute,
      second,
      deci,
      dirChar.charCodeAt(0),
      tzH,
      tzM,
    ]);
  }

  withLang(tag, name, lang, text) {
    const l = utf8.encode(lang);
    const t = utf8.encode(text);
    const buf = new Uint8Array(2 + l.byteLength + 2 + t.byteLength);
    buf[0] = (l.byteLength >>> 8) & 0xff;
    buf[1] = l.byteLength & 0xff;
    buf.set(l, 2);
    const off = 2 + l.byteLength;
    buf[off] = (t.byteLength >>> 8) & 0xff;
    buf[off + 1] = t.byteLength & 0xff;
    buf.set(t, off + 2);
    return this.record(tag, name, buf);
  }

  oob(tag, name, strayBytes = []) {
    return this.record(tag, name, strayBytes);
  }

  octets(name, items) {
    const list = Array.isArray(items[0]) || items[0] instanceof Uint8Array ? items : [items];
    for (let i = 0; i < list.length; i++) {
      this.record(T.OCTET_STRING, i === 0 ? name : "", list[i]);
    }
    return this;
  }

  collection(name, writeMembers) {
    this.record(T.BEG_COL, name, []);
    writeMembers(this);
    this.record(T.END_COL, "", []);
    return this;
  }

  member(memberName, writeValues) {
    this.record(T.MEMBER_NAME, "", utf8.encode(memberName));
    writeValues(this);
    return this;
  }

  finish() {
    return Uint8Array.from(this.chunks);
  }
}

/**
 * 01: CUPS 2.4 Get-Printer-Attributes with 160+ distinct printer attributes.
 */
export function buildCupsGetPrinterAttributes() {
  const w = new WireWriter();
  w.header(2, 0, 0x0000, 101);
  w.group(D.OPERATION)
    .str(T.CHARSET, "attributes-charset", "utf-8")
    .str(T.NAT_LANG, "attributes-natural-language", "en-us");

  w.group(D.PRINTER)
    .str(T.URI, "printer-uri-supported", [
      "ipp://192.168.1.10:631/printers/office-laser",
      "ipps://192.168.1.10:631/printers/office-laser",
    ])
    .str(T.KEYWORD, "uri-security-supported", ["none", "tls"])
    .str(T.KEYWORD, "uri-authentication-supported", ["requesting-user-name", "basic"])
    .str(T.NAME, "printer-name", "office-laser")
    .str(T.TEXT, "printer-location", "Building 2, Room 210")
    .str(T.TEXT, "printer-info", "Synthetic Office Laser M400")
    .str(T.URI, "printer-more-info", "http://192.168.1.10:631/printers/office-laser")
    .str(T.TEXT, "printer-make-and-model", "Synthetic Laser M400 Series")
    .str(T.URI, "printer-more-info-manufacturer", "https://printer.example/support/m400")
    .int(T.ENUM, "printer-state", 3)
    .str(T.KEYWORD, "printer-state-reasons", ["none"])
    .str(T.TEXT, "printer-state-message", "Ready to print")
    .str(T.KEYWORD, "ipp-versions-supported", ["1.0", "1.1", "2.0"])
    .int(T.ENUM, "operations-supported", [
      0x0002, 0x0004, 0x0005, 0x0006, 0x0008, 0x0009, 0x000a, 0x000b,
      0x000c, 0x000d, 0x000e, 0x0010, 0x0011, 0x0012, 0x0014, 0x0015,
      0x0016, 0x0017, 0x0018, 0x0019, 0x001a, 0x001b, 0x001c, 0x0038,
      0x0039, 0x003c, 0x4001, 0x4002, 0x4005, 0x4007, 0x400d,
    ])
    .bool("multiple-document-jobs-supported", true)
    .str(T.CHARSET, "charset-configured", "utf-8")
    .str(T.CHARSET, "charset-supported", ["us-ascii", "utf-8"])
    .str(T.NAT_LANG, "natural-language-configured", "en-us")
    .str(T.NAT_LANG, "generated-natural-language-supported", ["en-us", "de-de", "fr-fr", "ja-jp"])
    .str(T.MIME, "document-format-default", "application/octet-stream")
    .str(T.MIME, "document-format-preferred", "application/pdf")
    .str(T.MIME, "document-format-supported", [
      "application/octet-stream",
      "application/pdf",
      "application/postscript",
      "application/vnd.cups-pdf",
      "application/vnd.cups-postscript",
      "application/vnd.cups-raster",
      "image/jpeg",
      "image/png",
      "image/pwg-raster",
      "image/urf",
      "text/plain",
    ])
    .bool("printer-is-accepting-jobs", true)
    .bool("printer-is-shared", true)
    .bool("printer-is-temporary", false)
    .str(T.URI, "device-uri", "ipp://printer.local:631/ipp/print")
    .str(T.KEYWORD, "auth-info-required", "none")
    .int(T.ENUM, "printer-type", 0x0080901c)
    .int(T.INTEGER, "queued-job-count", 0)
    .str(T.TEXT, "printer-message-from-operator", "")
    .bool("color-supported", false)
    .str(T.URI_SCHEME, "reference-uri-schemes-supported", ["http", "https"])
    .str(T.KEYWORD, "pdl-override-supported", "attempted")
    .int(T.INTEGER, "printer-up-time", 1734350400)
    .dateTime("printer-current-time", 2026, 12, 15, 9, 30, 15, 5, "-", 5, 0)
    .int(T.INTEGER, "multiple-operation-time-out", 900)
    .str(T.KEYWORD, "multiple-operation-time-out-action", "abort-job")
    .str(T.KEYWORD, "compression-supported", ["none", "gzip"])
    .range("job-k-octets-supported", [0, 1048576])
    .range("job-impressions-supported", [1, 9999])
    .range("job-media-sheets-supported", [1, 9999])
    .int(T.INTEGER, "pages-per-minute", 40)
    .str(T.URI, "printer-uuid", "urn:uuid:00000000-0000-4000-8000-000000000001")
    .str(T.NAME, "printer-dns-sd-name", "Synthetic Office Laser M400")
    .str(T.URI, "printer-icons", [
      "http://192.168.1.10:631/icons/office-laser.png",
    ])
    .oob(T.UNKNOWN, "printer-geo-location")
    .str(T.TEXT, "printer-organization", "Synthetic Printing Lab")
    .str(T.TEXT, "printer-organizational-unit", "QA Bench")
    .octets("printer-alert", [utf8.encode("code=other;index=1;severity=other;group=generalPrinter")])
    .str(T.TEXT, "printer-alert-description", ["Toner low threshold not reached"])
    .str(T.TEXT, "printer-device-id", "MFG:Synthetic;MDL:Laser M400;CMD:PDF,PWG,URF;CLS:PRINTER;")
    .str(T.KEYWORD, "printer-kind", ["document", "envelope", "postcard"])
    .str(T.NAME, "printer-firmware-name", "M400-FW")
    .str(T.TEXT, "printer-firmware-string-version", "2.4.1-synth")
    .octets("printer-firmware-version", [[0x02, 0x04, 0x01, 0x00]])
    .str(T.TEXT, "printer-firmware-patches", "")
    .dateTime("printer-config-change-date-time", 2026, 12, 1, 8, 0, 0, 0, "-", 5, 0)
    .int(T.INTEGER, "printer-config-change-time", 1733058000)
    .dateTime("printer-state-change-date-time", 2026, 12, 15, 9, 0, 0, 0, "-", 5, 0)
    .int(T.INTEGER, "printer-state-change-time", 1734348600)
    .str(T.NAT_LANG, "printer-strings-languages-supported", ["en", "de", "fr", "ja"])
    .str(T.URI, "printer-strings-uri", "http://192.168.1.10:631/strings/office-laser.strings")
    .octets("printer-input-tray", [
      utf8.encode("type=sheetFeedAutoRemovableTray;mediafeed=279400;mediaxfeed=215900;maxcapacity=250;level=200;status=0;name=tray-1;"),
      utf8.encode("type=sheetFeedManual;mediafeed=279400;mediaxfeed=215900;maxcapacity=50;level=-2;status=0;name=by-pass-tray;"),
    ])
    .octets("printer-output-tray", [
      utf8.encode("type=removableBin;maxcapacity=150;remaining=-3;status=0;stackingorder=firstToLast;pagedelivery=faceDown;name=face-down;"),
    ])
    .octets("printer-supply", [
      utf8.encode("index=1;class=supplyThatIsConsumed;type=toner;unit=percent;maxcapacity=100;level=78;colorantname=black;"),
      utf8.encode("index=2;class=supplyThatIsConsumed;type=opc;unit=percent;maxcapacity=100;level=92;colorantname=black;"),
    ])
    .str(T.TEXT, "printer-supply-description", ["Black Toner Cartridge", "Imaging Drum Unit"])
    .str(T.URI, "printer-supply-info-uri", "http://192.168.1.10/supplies")
    .str(T.NAME, "marker-names", ["Black Toner", "Imaging Drum"])
    .str(T.NAME, "marker-colors", ["#000000", "#000000"])
    .str(T.KEYWORD, "marker-types", ["toner", "opc"])
    .int(T.INTEGER, "marker-levels", [78, 92])
    .int(T.INTEGER, "marker-high-levels", [100, 100])
    .int(T.INTEGER, "marker-low-levels", [10, 5])
    .str(T.TEXT, "marker-message", "Supplies normal")
    .int(T.INTEGER, "marker-change-time", 1734340000)
    .str(T.KEYWORD, "ipp-features-supported", ["ipp-everywhere", "airprint"])
    .str(T.KEYWORD, "urf-supported", ["CP1", "IS1-4", "MT1-2-3-4-5-6", "RS600", "DM1", "V1.4", "W8"])
    .resolution("pwg-raster-document-resolution-supported", [[300, 300, "dpi"], [600, 600, "dpi"]])
    .str(T.KEYWORD, "pwg-raster-document-sheet-back", "normal")
    .str(T.KEYWORD, "pwg-raster-document-type-supported", ["sgray_8", "sgray_16"])
    .range("jpeg-k-octets-supported", [0, 65536])
    .range("jpeg-x-dimension-supported", [0, 65535])
    .range("jpeg-y-dimension-supported", [0, 65535])
    .range("pdf-k-octets-supported", [0, 524288])
    .str(T.KEYWORD, "pdf-versions-supported", ["adobe-1.3", "adobe-1.4", "adobe-1.5", "adobe-1.6", "adobe-1.7", "iso-19005-1_2005"])
    .str(T.KEYWORD, "which-jobs-supported", ["completed", "not-completed", "aborted", "all", "canceled", "pending", "pending-held", "processing", "processing-stopped"])
    .str(T.KEYWORD, "identify-actions-default", "flash")
    .str(T.KEYWORD, "identify-actions-supported", ["display", "flash", "sound"])
    .str(T.KEYWORD, "job-creation-attributes-supported", [
      "copies", "finishings", "finishings-col", "ipp-attribute-fidelity", "job-hold-until",
      "job-name", "job-priority", "job-sheets", "media", "media-col", "multiple-document-handling",
      "number-up", "orientation-requested", "output-bin", "page-ranges", "print-color-mode",
      "print-content-optimize", "print-quality", "print-rendering-intent", "print-scaling",
      "printer-resolution", "sides",
    ])
    .str(T.KEYWORD, "printer-settable-attributes-supported", ["printer-geo-location", "printer-info", "printer-location", "printer-organization"])
    .str(T.KEYWORD, "job-settable-attributes-supported", ["copies", "job-hold-until", "job-name", "job-priority", "sides"])
    // Job template defaults & supported (RFC 8011 + PWG 5100 + CUPS)
    .int(T.INTEGER, "copies-default", 1)
    .range("copies-supported", [1, 999])
    .int(T.ENUM, "finishings-default", 3)
    .int(T.ENUM, "finishings-supported", [3, 4, 20])
    .str(T.KEYWORD, "finishings-col-supported", ["finishing-template"])
    .collection("finishings-col-default", (c) => {
      c.member("finishing-template", (m) => m.str(T.KEYWORD, "", "none"));
    })
    .int(T.INTEGER, "job-priority-default", 50)
    .int(T.INTEGER, "job-priority-supported", 100)
    .str(T.KEYWORD, "job-hold-until-default", "no-hold")
    .str(T.KEYWORD, "job-hold-until-supported", ["no-hold", "indefinite", "day-time", "evening", "night", "second-shift", "third-shift", "weekend"])
    .str(T.KEYWORD, "job-sheets-default", ["none", "none"])
    .str(T.KEYWORD, "job-sheets-supported", ["none", "classified", "confidential", "secret", "standard", "topsecret", "unclassified"])
    .str(T.KEYWORD, "multiple-document-handling-default", "separate-documents-uncollated-copies")
    .str(T.KEYWORD, "multiple-document-handling-supported", [
      "separate-documents-uncollated-copies",
      "separate-documents-collated-copies",
      "single-document",
      "single-document-new-sheet",
    ])
    .bool("page-ranges-supported", true)
    .str(T.KEYWORD, "sides-default", "two-sided-long-edge")
    .str(T.KEYWORD, "sides-supported", ["one-sided", "two-sided-long-edge", "two-sided-short-edge"])
    .int(T.INTEGER, "number-up-default", 1)
    .int(T.INTEGER, "number-up-supported", [1, 2, 4, 6, 9, 16])
    .str(T.KEYWORD, "presentation-direction-number-up-default", "toright-tobottom")
    .str(T.KEYWORD, "presentation-direction-number-up-supported", [
      "toright-tobottom", "tobottom-toright", "toleft-tobottom", "tobottom-toleft",
    ])
    .int(T.ENUM, "orientation-requested-default", 3)
    .int(T.ENUM, "orientation-requested-supported", [3, 4, 5, 6])
    .str(T.KEYWORD, "media-default", "na_letter_8.5x11in")
    .str(T.KEYWORD, "media-ready", ["na_letter_8.5x11in"])
    .str(T.KEYWORD, "media-supported", [
      "na_letter_8.5x11in", "na_legal_8.5x14in", "na_executive_7.25x10.5in",
      "na_invoice_5.5x8.5in", "na_foolscap_8.5x13in", "na_number-10_4.125x9.5in",
      "na_monarch_3.875x7.5in", "iso_a4_210x297mm", "iso_a5_148x210mm",
      "iso_a6_105x148mm", "iso_b5_176x250mm", "iso_c5_162x229mm",
      "iso_dl_110x220mm", "jis_b5_182x257mm", "jpn_hagaki_100x148mm",
      "om_folio_210x330mm", "na_index-4x6_4x6in", "na_5x7_5x7in",
    ])
    .str(T.KEYWORD, "media-col-supported", [
      "media-bottom-margin", "media-left-margin", "media-right-margin",
      "media-size", "media-size-name", "media-source", "media-top-margin", "media-type",
    ])
    .collection("media-col-default", (c) => {
      c.member("media-size", (m) =>
        m.collection("", (s) => {
          s.member("x-dimension", (x) => x.int(T.INTEGER, "", 21590));
          s.member("y-dimension", (y) => y.int(T.INTEGER, "", 27940));
        }),
      );
      c.member("media-bottom-margin", (m) => m.int(T.INTEGER, "", 423));
      c.member("media-left-margin", (m) => m.int(T.INTEGER, "", 423));
      c.member("media-right-margin", (m) => m.int(T.INTEGER, "", 423));
      c.member("media-top-margin", (m) => m.int(T.INTEGER, "", 423));
      c.member("media-source", (m) => m.str(T.KEYWORD, "", "tray-1"));
      c.member("media-type", (m) => m.str(T.KEYWORD, "", "stationery"));
    })
    .collection("media-col-ready", (c) => {
      c.member("media-size", (m) =>
        m.collection("", (s) => {
          s.member("x-dimension", (x) => x.int(T.INTEGER, "", 21590));
          s.member("y-dimension", (y) => y.int(T.INTEGER, "", 27940));
        }),
      );
      c.member("media-source", (m) => m.str(T.KEYWORD, "", "tray-1"));
      c.member("media-type", (m) => m.str(T.KEYWORD, "", "stationery"));
    })
    .int(T.INTEGER, "media-bottom-margin-supported", [0, 423])
    .int(T.INTEGER, "media-left-margin-supported", [0, 423])
    .int(T.INTEGER, "media-right-margin-supported", [0, 423])
    .int(T.INTEGER, "media-top-margin-supported", [0, 423])
    .str(T.KEYWORD, "media-source-supported", ["auto", "tray-1", "by-pass-tray"])
    .str(T.KEYWORD, "media-type-supported", [
      "stationery", "stationery-lightweight", "stationery-heavyweight",
      "stationery-bond", "stationery-letterhead", "stationery-preprinted",
      "stationery-recycled", "envelope", "labels", "cardstock",
    ])
    .resolution("printer-resolution-default", [[600, 600, "dpi"]])
    .resolution("printer-resolution-supported", [
      [300, 300, "dpi"],
      [600, 600, "dpi"],
      [1200, 1200, "dpi"],
    ])
    .int(T.ENUM, "print-quality-default", 4)
    .int(T.ENUM, "print-quality-supported", [3, 4, 5])
    .str(T.KEYWORD, "print-color-mode-default", "monochrome")
    .str(T.KEYWORD, "print-color-mode-supported", ["auto", "auto-monochrome", "monochrome"])
    .str(T.KEYWORD, "print-content-optimize-default", "auto")
    .str(T.KEYWORD, "print-content-optimize-supported", ["auto", "graphics", "photo", "text", "text-and-graphics"])
    .str(T.KEYWORD, "print-rendering-intent-default", "auto")
    .str(T.KEYWORD, "print-rendering-intent-supported", ["auto", "perceptual", "relative"])
    .str(T.KEYWORD, "print-scaling-default", "auto")
    .str(T.KEYWORD, "print-scaling-supported", ["auto", "auto-fit", "fill", "fit", "none"])
    .str(T.KEYWORD, "output-bin-default", "face-down")
    .str(T.KEYWORD, "output-bin-supported", ["face-down", "top"])
    .str(T.KEYWORD, "page-delivery-default", "reverse-order-face-down")
    .str(T.KEYWORD, "page-delivery-supported", ["reverse-order-face-down", "same-order-face-up"])
    .str(T.KEYWORD, "sheet-collate-default", "collated")
    .str(T.KEYWORD, "sheet-collate-supported", ["collated", "uncollated"])
    .str(T.KEYWORD, "job-error-action-default", "abort-job")
    .str(T.KEYWORD, "job-error-action-supported", ["abort-job", "cancel-job", "continue-job", "suspend-job"])
    .str(T.KEYWORD, "job-error-sheet-type-supported", ["none", "standard"])
    .str(T.KEYWORD, "job-password-encryption-supported", ["none", "sha2-256"])
    .int(T.INTEGER, "job-password-length-supported", 4)
    .str(T.KEYWORD, "job-password-repertoire-configured", "iana_us-ascii_digits")
    .str(T.KEYWORD, "job-password-repertoire-supported", ["iana_us-ascii_digits"])
    .bool("job-password-supported", true)
    .str(T.KEYWORD, "job-retain-until-default", "none")
    .str(T.KEYWORD, "job-retain-until-supported", ["none", "indefinite", "end-of-day"])
    .range("job-retain-until-interval-supported", [0, 86400])
    .str(T.KEYWORD, "job-account-id-default", "")
    .bool("job-account-id-supported", true)
    .str(T.KEYWORD, "job-accounting-user-id-default", "")
    .bool("job-accounting-user-id-supported", true)
    .str(T.KEYWORD, "job-sheets-col-supported", ["job-sheets", "media", "media-col"])
    .bool("job-pages-per-set-supported", true)
    .int(T.INTEGER, "job-delay-output-until-time-supported", 86400)
    .str(T.KEYWORD, "job-delay-output-until-default", "no-delay-output")
    .str(T.KEYWORD, "job-delay-output-until-supported", ["no-delay-output", "indefinite", "day-time", "evening"])
    .str(T.KEYWORD, "job-mandatory-attributes-supported", ["copies", "media", "sides"])
    .str(T.KEYWORD, "job-spooling-supported", "spool")
    .str(T.KEYWORD, "feed-orientation-default", "short-edge-first")
    .str(T.KEYWORD, "feed-orientation-supported", ["short-edge-first", "long-edge-first"])
    .str(T.KEYWORD, "overrides-supported", ["document-numbers", "media", "media-col", "pages"])
    .str(T.KEYWORD, "page-order-received-default", "1-to-n-order")
    .str(T.KEYWORD, "page-order-received-supported", ["1-to-n-order", "n-to-1-order"])
    .str(T.KEYWORD, "pdf-fit-to-page-default", "false")
    .bool("pdf-fit-to-page-supported", true)
    .str(T.KEYWORD, "document-charset-default", "utf-8")
    .str(T.KEYWORD, "document-charset-supported", ["utf-8", "us-ascii"])
    .str(T.NAT_LANG, "document-natural-language-default", "en-us")
    .str(T.NAT_LANG, "document-natural-language-supported", ["en-us"])
    .str(T.KEYWORD, "document-format-varying-attributes", ["copies", "sides", "print-quality"])
    .str(T.KEYWORD, "ippget-event-life", "60")
    .str(T.KEYWORD, "notify-events-default", ["job-completed"])
    .str(T.KEYWORD, "notify-events-supported", [
      "job-completed", "job-config-changed", "job-created", "job-progress",
      "job-state-changed", "printer-config-changed", "printer-state-changed",
    ])
    .int(T.INTEGER, "notify-lease-duration-default", 86400)
    .range("notify-lease-duration-supported", [0, 2147483647])
    .int(T.INTEGER, "notify-max-events-supported", 100)
    .str(T.KEYWORD, "notify-pull-method-supported", "ippget")
    .str(T.URI_SCHEME, "notify-schemes-supported", ["ippget", "mailto", "rss"])
    .str(T.KEYWORD, "job-impressions-col-supported", ["blank", "full-color", "monochrome"])
    .int(T.INTEGER, "printer-charge-info-uri-supported", 0)
    .str(T.KEYWORD, "printer-id", "1")
    .int(T.INTEGER, "printer-job-k-limit", 0)
    .int(T.INTEGER, "printer-job-page-limit", 0)
    .int(T.INTEGER, "printer-job-quota-period", 0)
    .str(T.KEYWORD, "printer-op-policy", "default")
    .str(T.KEYWORD, "printer-op-policy-supported", ["authenticated", "default", "kerberos"])
    .str(T.KEYWORD, "printer-error-policy", "stop-printer")
    .str(T.KEYWORD, "printer-error-policy-supported", ["abort-job", "retry-current-job", "retry-job", "stop-printer"])
    .str(T.KEYWORD, "cups-version", "2.4.11")
    .str(T.KEYWORD, "job-cancel-after-default", "10800")
    .range("job-cancel-after-supported", [0, 2147483647])
    .int(T.INTEGER, "job-k-limit", 0)
    .int(T.INTEGER, "job-page-limit", 0)
    .int(T.INTEGER, "job-quota-period", 0)
    .int(T.INTEGER, "number-up-layout-default", 0)
    .str(T.KEYWORD, "number-up-layout-supported", ["btlr", "btrl", "lrbt", "lrtb", "rlbt", "rltb", "tblr", "tbrl"])
    .str(T.KEYWORD, "page-border-default", "none")
    .str(T.KEYWORD, "page-border-supported", ["double", "double-thick", "none", "single", "single-thick"])
    .str(T.KEYWORD, "page-set-default", "all")
    .str(T.KEYWORD, "page-set-supported", ["all", "even", "odd"])
    .int(T.INTEGER, "port-monitor", 0)
    .str(T.KEYWORD, "port-monitor-supported", ["none"])
    .str(T.KEYWORD, "printer-commands", ["AutoConfigure", "Clean", "PrintSelfTestPage"])
    .str(T.KEYWORD, "server-is-sharing-printers", "true")
    .str(T.KEYWORD, "media-needed-supported", ["true", "false"])
    .str(T.KEYWORD, "print-accuracy-supported", ["x-accuracy", "y-accuracy"])
    .str(T.KEYWORD, "printer-wifi-state", "not-applicable")
    .int(T.INTEGER, "printer-wifi-signal-strength", 0)
    .str(T.KEYWORD, "mopria-certified", "2.1")
    .str(T.KEYWORD, "pwg-raster-document-sheet-back-supported", ["normal", "manual-tumble", "rotated", "flipped"])
    .str(T.KEYWORD, "urf-document-format-supported", ["image/urf"])
    .int(T.INTEGER, "max-stitching-locations-supported", 2)
    .str(T.KEYWORD, "x-cups-media-col-cache", "enabled")
    .str(T.KEYWORD, "x-cups-color-management", "icc")
    .int(T.INTEGER, "x-cups-job-history-limit", 500);

  w.end();
  return w.finish();
}

/**
 * 02: IPP Everywhere (PWG 5100.14) color MFP with nested media-col-database,
 * 1setOf resolutions (dpi & dpcm), printer-icons URIs, finishings-col-database.
 */
export function buildIppEverywherePrinter() {
  const w = new WireWriter();
  w.header(2, 0, 0x0000, 202);
  w.group(D.OPERATION)
    .str(T.CHARSET, "attributes-charset", "utf-8")
    .str(T.NAT_LANG, "attributes-natural-language", "en-us");

  const mediaDbEntries = [
    { x: 21590, y: 27940, source: "main", type: "stationery", margin: 423, feed: "short-edge-first", orient: 3 },
    { x: 21590, y: 27940, source: "main", type: "stationery-heavyweight", margin: 423, feed: "short-edge-first", orient: 3 },
    { x: 21590, y: 27940, source: "main", type: "photographic-glossy", margin: 0, feed: "short-edge-first", orient: 3 },
    { x: 21000, y: 29700, source: "main", type: "stationery", margin: 423, feed: "short-edge-first", orient: 3 },
    { x: 21000, y: 29700, source: "main", type: "stationery-recycled", margin: 423, feed: "short-edge-first", orient: 3 },
    { x: 21590, y: 35560, source: "tray-2", type: "stationery", margin: 423, feed: "short-edge-first", orient: 3 },
    { x: 14800, y: 21000, source: "tray-2", type: "stationery", margin: 423, feed: "short-edge-first", orient: 3 },
    { x: 10160, y: 15240, source: "photo", type: "photographic-glossy", margin: 0, feed: "short-edge-first", orient: 3 },
    { x: 10160, y: 15240, source: "photo", type: "photographic-matte", margin: 0, feed: "short-edge-first", orient: 3 },
    { x: 10477, y: 24130, source: "by-pass-tray", type: "envelope", margin: 635, feed: "short-edge-first", orient: 4 },
    { x: 11000, y: 22000, source: "by-pass-tray", type: "envelope", margin: 635, feed: "short-edge-first", orient: 4 },
    { x: [7620, 21590], y: [12700, 35560], source: "by-pass-tray", type: "stationery", margin: 423, feed: "short-edge-first", orient: 3 },
  ];

  w.group(D.PRINTER)
    .str(T.URI, "printer-uri-supported", [
      "ipp://printer.local/ipp/print",
      "ipps://printer.local/ipp/print",
    ])
    .str(T.KEYWORD, "uri-security-supported", ["none", "tls"])
    .str(T.KEYWORD, "uri-authentication-supported", ["none", "none"])
    .str(T.NAME, "printer-name", "Synthetic ColorMFP 500")
    .str(T.TEXT, "printer-make-and-model", "Synthetic ColorMFP 500 Everywhere")
    .str(T.URI, "printer-uuid", "urn:uuid:00000000-0000-4000-8000-000000000002")
    .int(T.ENUM, "printer-state", 3)
    .str(T.KEYWORD, "printer-state-reasons", ["none"])
    .bool("printer-is-accepting-jobs", true)
    .bool("color-supported", true)
    .str(T.KEYWORD, "ipp-versions-supported", ["1.1", "2.0"])
    .str(T.KEYWORD, "ipp-features-supported", ["ipp-everywhere", "airprint", "wfds"])
    .str(T.URI, "printer-icons", [
      "http://printer.local/icons/printer-48.png",
      "http://printer.local/icons/printer-128.png",
      "http://printer.local/icons/printer-512.png",
    ])
    .str(T.MIME, "document-format-supported", [
      "application/pdf",
      "image/jpeg",
      "image/pwg-raster",
      "image/urf",
      "application/octet-stream",
    ])
    .resolution("printer-resolution-default", [[600, 600, "dpi"]])
    .resolution("printer-resolution-supported", [
      [300, 300, "dpi"],
      [600, 600, "dpi"],
      [1200, 600, "dpi"],
      [236, 236, "dpcm"],
    ])
    .resolution("pwg-raster-document-resolution-supported", [
      [300, 300, "dpi"],
      [600, 600, "dpi"],
      [118, 118, "dpcm"],
    ])
    .str(T.KEYWORD, "pwg-raster-document-type-supported", ["sgray_8", "srgb_8", "srgb_16"])
    .str(T.KEYWORD, "urf-supported", ["CP1", "IS1-4-5", "MT1-2-3-5", "RS300-600", "SRGB24", "W8", "DM1"])
    .str(T.KEYWORD, "print-color-mode-supported", ["auto", "color", "monochrome"])
    .str(T.KEYWORD, "sides-supported", ["one-sided", "two-sided-long-edge", "two-sided-short-edge"]);

  // 1setOf collection: media-col-database (12 entries, nested media-size + media-source-properties)
  for (let i = 0; i < mediaDbEntries.length; i++) {
    const e = mediaDbEntries[i];
    w.collection(i === 0 ? "media-col-database" : "", (c) => {
      c.member("media-size", (m) =>
        m.collection("", (sz) => {
          sz.member("x-dimension", (x) =>
            Array.isArray(e.x) ? x.range("", [e.x]) : x.int(T.INTEGER, "", e.x),
          );
          sz.member("y-dimension", (y) =>
            Array.isArray(e.y) ? y.range("", [e.y]) : y.int(T.INTEGER, "", e.y),
          );
        }),
      );
      c.member("media-source", (m) => m.str(T.KEYWORD, "", e.source));
      c.member("media-type", (m) => m.str(T.KEYWORD, "", e.type));
      c.member("media-bottom-margin", (m) => m.int(T.INTEGER, "", e.margin));
      c.member("media-left-margin", (m) => m.int(T.INTEGER, "", e.margin));
      c.member("media-right-margin", (m) => m.int(T.INTEGER, "", e.margin));
      c.member("media-top-margin", (m) => m.int(T.INTEGER, "", e.margin));
      c.member("media-source-properties", (m) =>
        m.collection("", (sp) => {
          sp.member("media-source-feed-direction", (fd) => fd.str(T.KEYWORD, "", e.feed));
          sp.member("media-source-feed-orientation", (fo) => fo.int(T.ENUM, "", e.orient));
        }),
      );
    });
  }

  // finishings-col-database with nested stitching collection & 1setOf integer
  const finishings = [
    { template: "none", locations: null },
    { template: "staple-top-left", locations: [2150] },
    { template: "staple-dual-left", locations: [7000, 20900] },
  ];
  for (let i = 0; i < finishings.length; i++) {
    const f = finishings[i];
    w.collection(i === 0 ? "finishings-col-database" : "", (c) => {
      c.member("finishing-template", (m) => m.str(T.KEYWORD, "", f.template));
      if (f.locations !== null) {
        c.member("stitching", (m) =>
          m.collection("", (st) => {
            st.member("stitching-reference-edge", (re) => re.str(T.KEYWORD, "", "left"));
            st.member("stitching-offset", (off) => off.int(T.INTEGER, "", 1200));
            st.member("stitching-locations", (loc) => loc.int(T.INTEGER, "", f.locations));
          }),
        );
      }
    });
  }

  w.end();
  return w.finish();
}

/**
 * 05: Get-Jobs with 25 jobs across all IPP job states.
 */
export function buildGetJobsTwentyFive() {
  const w = new WireWriter();
  w.header(2, 0, 0x0000, 505);
  w.group(D.OPERATION)
    .str(T.CHARSET, "attributes-charset", "utf-8")
    .str(T.NAT_LANG, "attributes-natural-language", "en-us");

  const users = ["alice", "bob", "carol", "dave", "erin"];
  const states = [3, 4, 5, 6, 7, 8, 9];
  const reasonsByState = {
    3: "job-incoming",
    4: "job-hold-until-specified",
    5: "job-printing",
    6: "printer-stopped",
    7: "job-canceled-by-user",
    8: "aborted-by-system",
    9: "job-completed-successfully",
  };

  for (let i = 1; i <= 25; i++) {
    const jobId = 1000 + i;
    const state = states[(i - 1) % states.length];
    const user = users[(i - 1) % users.length];
    const sheets = state === 9 ? (i % 12) + 1 : state === 5 ? 2 : 0;

    w.group(D.JOB)
      .int(T.INTEGER, "job-id", jobId)
      .str(T.URI, "job-uri", `ipp://192.168.1.10/ipp/print/jobs/${jobId}`)
      .str(T.URI, "job-uuid", `urn:uuid:00000000-0000-4000-8000-${String(jobId).padStart(12, "0")}`)
      .str(T.NAME, "job-originating-user-name", user)
      .int(T.ENUM, "job-state", state)
      .str(T.KEYWORD, "job-state-reasons", [reasonsByState[state]])
      .int(T.INTEGER, "job-priority", 50 + (i % 5) * 10)
      .int(T.INTEGER, "job-k-octets", 16 * i)
      .int(T.INTEGER, "job-impressions", (i % 12) + 1)
      .int(T.INTEGER, "job-media-sheets-completed", sheets)
      .dateTime("date-time-at-creation", 2026, 12, 15, 8, i, 0, 0, "-", 5, 0);

    if (i % 5 === 0) {
      w.withLang(T.NAME_LANG, "job-name", "fr-fr", `Rapport #${i}`);
    } else {
      w.str(T.NAME, "job-name", `document-${String(i).padStart(2, "0")}.pdf`);
    }

    if (state >= 5) {
      w.dateTime("date-time-at-processing", 2026, 12, 15, 8, i, 5, 0, "-", 5, 0);
    } else {
      w.oob(T.NO_VALUE, "date-time-at-processing");
    }

    if (state >= 7) {
      w.dateTime("date-time-at-completed", 2026, 12, 15, 8, i, 45, 2, "-", 5, 0);
    } else {
      w.oob(T.NO_VALUE, "date-time-at-completed");
    }
  }

  w.end();
  return w.finish();
}

/**
 * 11: Legacy IPP/1.1 workgroup laser with real-world firmware quirks
 * (wrong-length int, out-of-range boolean, invalid dateTime month 13,
 * bad resolution unit 5, year-70 RTC clock, +05:30 offset).
 */
export function buildIpp11LegacyLaser() {
  const w = new WireWriter();
  w.header(1, 1, 0x0000, 11);
  w.group(D.OPERATION)
    .str(T.CHARSET, "attributes-charset", "utf-8")
    .str(T.NAT_LANG, "attributes-natural-language", "en-us")
    .str(T.TEXT, "status-message", "successful-ok");

  w.group(D.PRINTER)
    .str(T.URI, "printer-uri-supported", "ipp://192.168.1.10/ipp/port1")
    .str(T.NAME, "printer-name", "Synthetic Legacy 1100")
    .int(T.ENUM, "printer-state", 4)
    .str(T.KEYWORD, "printer-state-reasons", ["toner-low-warning", "media-low-report"])
    .str(T.KEYWORD, "ipp-versions-supported", ["1.0", "1.1"])
    .int(T.ENUM, "operations-supported", [0x0002, 0x0004, 0x0008, 0x0009, 0x000a, 0x000b])
    .str(T.MIME, "document-format-supported", ["application/postscript", "application/octet-stream"])
    .bool("printer-is-accepting-jobs", true)
    // Valid year-70 RTC date and valid +05:30 date
    .dateTime("printer-current-time", 70, 1, 1, 0, 0, 0, 0, "+", 0, 0)
    .dateTime("printer-config-change-date-time", 2026, 6, 15, 14, 30, 0, 0, "+", 5, 30)
    // Real-world legacy firmware value anomalies (must decode as { tag, raw })
    .record(T.INTEGER, "x-quirk-short-int", [0x01, 0x2c])
    .record(T.BOOLEAN, "x-quirk-bad-bool", [0x02])
    .record(T.DATE_TIME, "x-quirk-bad-month", [0x07, 0xea, 13, 1, 0, 0, 0, 0, 0x2b, 0, 0])
    .record(T.RESOLUTION, "x-quirk-bad-unit", [0, 0, 2, 0x58, 0, 0, 2, 0x58, 5])
    .str(T.KEYWORD, "sides-default", "one-sided");

  w.end();
  return w.finish();
}

/**
 * 12: Thermal shipping/label printer (PWG 5100.7) Get-Printer-Attributes.
 */
export function buildThermalLabelPrinter() {
  const w = new WireWriter();
  w.header(2, 0, 0x0000, 12);
  w.group(D.OPERATION)
    .str(T.CHARSET, "attributes-charset", "utf-8")
    .str(T.NAT_LANG, "attributes-natural-language", "en-us");

  w.group(D.PRINTER)
    .str(T.URI, "printer-uri-supported", "ipp://192.168.1.10/ipp/print")
    .str(T.NAME, "printer-name", "Synthetic LabelPro 460")
    .str(T.TEXT, "printer-make-and-model", "Synthetic LabelPro 460 Thermal")
    .int(T.ENUM, "printer-state", 3)
    .str(T.KEYWORD, "printer-state-reasons", ["none"])
    .str(T.KEYWORD, "printer-kind", ["label", "roll"])
    .bool("color-supported", false)
    .bool("printer-is-accepting-jobs", true)
    .str(T.MIME, "document-format-supported", ["application/pdf", "image/pwg-raster", "image/png"])
    .resolution("printer-resolution-default", [[203, 203, "dpi"]])
    .resolution("printer-resolution-supported", [
      [203, 203, "dpi"],
      [300, 300, "dpi"],
    ])
    .str(T.KEYWORD, "label-mode-configured", "tear-off")
    .str(T.KEYWORD, "label-mode-supported", ["tear-off", "peel-off", "cutter"])
    .str(T.KEYWORD, "media-tracking-supported", ["gap", "mark", "continuous"])
    .int(T.INTEGER, "print-darkness-default", 50)
    .int(T.INTEGER, "print-darkness-supported", 100)
    .int(T.INTEGER, "print-speed-default", 10160)
    .int(T.INTEGER, "print-speed-supported", [5080, 10160, 15240])
    .str(T.KEYWORD, "media-supported", [
      "na_index-4x6_4x6in",
      "oe_address-label_1.125x3.5in",
      "roll_current_4x6in",
    ])
    .collection("media-size-supported", (c) => {
      c.member("x-dimension", (x) => x.range("", [[2540, 10160]]));
      c.member("y-dimension", (y) => y.range("", [[1270, 30000]]));
    })
    .collection("media-col-ready", (c) => {
      c.member("media-size", (m) =>
        m.collection("", (sz) => {
          sz.member("x-dimension", (x) => x.int(T.INTEGER, "", 10160));
          sz.member("y-dimension", (y) => y.int(T.INTEGER, "", 15240));
        }),
      );
      c.member("media-source", (m) => m.str(T.KEYWORD, "", "main-roll"));
      c.member("media-type", (m) => m.str(T.KEYWORD, "", "labels"));
      c.member("media-tracking", (m) => m.str(T.KEYWORD, "", "gap"));
      c.member("media-top-margin", (m) => m.int(T.INTEGER, "", 0));
      c.member("media-bottom-margin", (m) => m.int(T.INTEGER, "", 0));
      c.member("media-left-margin", (m) => m.int(T.INTEGER, "", 0));
      c.member("media-right-margin", (m) => m.int(T.INTEGER, "", 0));
    });

  w.end();
  return w.finish();
}

/**
 * 13: CUPS-Get-Printers response with 3 separate printer-attributes groups.
 */
export function buildCupsGetPrintersMulti() {
  const w = new WireWriter();
  w.header(2, 0, 0x0000, 13);
  w.group(D.OPERATION)
    .str(T.CHARSET, "attributes-charset", "utf-8")
    .str(T.NAT_LANG, "attributes-natural-language", "en-us");

  const printers = [
    {
      name: "mono-laser",
      uri: "ipp://192.168.1.10:631/printers/mono-laser",
      model: "Synthetic Laser M400",
      state: 3,
      color: false,
      markers: { names: ["Black Toner"], colors: ["#000000"], levels: [85] },
    },
    {
      name: "color-inkjet",
      uri: "ipps://192.168.1.10:631/printers/color-inkjet",
      model: "Synthetic Inkjet C200",
      state: 4,
      color: true,
      markers: {
        names: ["Cyan", "Magenta", "Yellow", "Black"],
        colors: ["#00FFFF", "#FF00FF", "#FFFF00", "#000000"],
        levels: [62, 41, 18, 90],
      },
    },
    {
      name: "shipping-labels",
      uri: "ipp://printer.local:631/printers/shipping-labels",
      model: "Synthetic LabelPro 460",
      state: 5,
      color: false,
      markers: { names: ["Thermal Roll"], colors: ["none"], levels: [-1] },
    },
  ];

  for (const p of printers) {
    w.group(D.PRINTER)
      .str(T.URI, "printer-uri-supported", p.uri)
      .str(T.NAME, "printer-name", p.name)
      .str(T.TEXT, "printer-make-and-model", p.model)
      .int(T.ENUM, "printer-state", p.state)
      .bool("color-supported", p.color)
      .bool("printer-is-accepting-jobs", p.state !== 5)
      .str(T.NAME, "marker-names", p.markers.names)
      .str(T.NAME, "marker-colors", p.markers.colors)
      .int(T.INTEGER, "marker-levels", p.markers.levels);
  }

  w.end();
  return w.finish();
}

/**
 * 14: Response with non-UTF-8 octetStrings, year 0..99 boundary dateTimes
 * (including 0000-02-29), and 64 bytes of binary trailing data after 0x03.
 */
export function buildBinaryPayloadAndDates() {
  const w = new WireWriter();
  w.header(2, 0, 0x0000, 14);
  w.group(D.OPERATION)
    .str(T.CHARSET, "attributes-charset", "utf-8")
    .str(T.NAT_LANG, "attributes-natural-language", "en-us");

  w.group(D.PRINTER)
    .str(T.NAME, "printer-name", "Synthetic Binary Bench")
    .octets("printer-alert", [[0x00, 0x80, 0xc0, 0xc1, 0xf5, 0xfe, 0xff, 0x03]])
    .octets("printer-firmware-version", [[0xde, 0xad, 0xbe, 0xef, 0x00, 0x01]])
    .dateTime("printer-current-time", 0, 2, 29, 12, 0, 0, 0, "+", 0, 0)
    .dateTime("printer-config-change-date-time", 4, 2, 29, 0, 0, 0, 5, "-", 5, 0)
    .dateTime("printer-state-change-date-time", 99, 12, 31, 23, 59, 59, 9, "+", 5, 30);

  w.end();

  // 64 bytes of arbitrary non-UTF-8 binary payload (including 0x03 delimiters)
  const trailing = new Uint8Array(64);
  for (let i = 0; i < trailing.length; i++) {
    trailing[i] = (i * 37 + 0x80) & 0xff;
  }
  trailing[0] = 0x25; // %PDF-like binary header + invalid UTF-8
  trailing[1] = 0x50;
  trailing[2] = 0x44;
  trailing[3] = 0x46;
  trailing[4] = 0x00;
  trailing[5] = 0xff;
  trailing[6] = 0x03;
  w.raw(trailing);
  return w.finish();
}

export const GENERATED_FIXTURES = [
  {
    name: "01-cups-get-printer-attributes.hex",
    header: [
      "Synthetic CUPS 2.4 Get-Printer-Attributes response (165+ attributes).",
      "Generated by test/support/fixture-builder.js (independent RFC 8010 writer).",
    ],
    build: buildCupsGetPrinterAttributes,
  },
  {
    name: "02-ipp-everywhere-printer.hex",
    header: [
      "Synthetic IPP Everywhere MFP Get-Printer-Attributes response.",
      "Includes media-col-database (12 nested entries), 1setOf resolutions, printer-icons URIs.",
      "Generated by test/support/fixture-builder.js (independent RFC 8010 writer).",
    ],
    build: buildIppEverywherePrinter,
  },
  {
    name: "05-get-jobs-twenty-five.hex",
    header: [
      "Synthetic Get-Jobs response with 25 job-attributes groups across all job states.",
      "Generated by test/support/fixture-builder.js (independent RFC 8010 writer).",
    ],
    build: buildGetJobsTwentyFive,
  },
  {
    name: "11-ipp11-legacy-laser.hex",
    header: [
      "Synthetic legacy IPP/1.1 workgroup laser response with real-world value quirks.",
      "Generated by test/support/fixture-builder.js (independent RFC 8010 writer).",
    ],
    build: buildIpp11LegacyLaser,
  },
  {
    name: "12-thermal-label-printer.hex",
    header: [
      "Synthetic thermal label printer (PWG 5100.7) Get-Printer-Attributes response.",
      "Generated by test/support/fixture-builder.js (independent RFC 8010 writer).",
    ],
    build: buildThermalLabelPrinter,
  },
  {
    name: "13-cups-get-printers-multi.hex",
    header: [
      "Synthetic CUPS-Get-Printers response with 3 printer-attributes groups.",
      "Generated by test/support/fixture-builder.js (independent RFC 8010 writer).",
    ],
    build: buildCupsGetPrintersMulti,
  },
  {
    name: "14-binary-payload-and-dates.hex",
    header: [
      "Synthetic IPP/2.0 response with non-UTF-8 octetStrings, year 0..99 dates (0000-02-29), and trailing binary data.",
      "Generated by test/support/fixture-builder.js (independent RFC 8010 writer).",
    ],
    build: buildBinaryPayloadAndDates,
  },
];

if (process.argv.includes("--write")) {
  for (const item of GENERATED_FIXTURES) {
    const bytes = item.build();
    const text = formatHex(bytes, item.header);
    writeFileSync(join(FIXTURES_DIR, item.name), text, "utf8");
  }
}
