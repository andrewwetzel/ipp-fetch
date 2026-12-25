import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DelimiterTag,
  IPP_UNSUPPORTED,
  IppDecodeError,
  IppError,
  IppHttpError,
  JobState,
  Operation,
  Printer,
  PrinterState,
  StatusCode,
  ValueTag,
  decodeResponse,
  encodeRequest,
  getGroups,
} from "ipp-fetch";
import { withMockPrinter } from "./support/mock-printer.js";

const PDF_BYTES = new TextEncoder().encode(
  "%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n",
);

const utf8Decoder = new TextDecoder("utf-8");

/**
 * Parse every attribute group and exact wire value tag(s) directly from a raw
 * IPP request buffer so tag regressions cannot be hidden by codec decoding.
 */
function parseWireGroups(rawBody) {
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
      current = { tag, entries: [], byName: new Map() };
      groups.push(current);
      lastAttr = null;
      continue;
    }
    const nameLen = view.getUint16(pos, false);
    pos += 2;
    const nameBytes = rawBody.subarray(pos, pos + nameLen);
    pos += nameLen;
    const valLen = view.getUint16(pos, false);
    pos += 2;
    const valueBytes = rawBody.subarray(pos, pos + valLen);
    pos += valLen;

    if (nameLen > 0) {
      const name = utf8Decoder.decode(nameBytes);
      const entry = {
        name,
        tags: [tag],
        values: [valueBytes],
        text: utf8Decoder.decode(valueBytes),
      };
      current.entries.push(entry);
      current.byName.set(name, entry);
      lastAttr = entry;
    } else {
      assert.ok(lastAttr !== null, "additional value without preceding attribute");
      lastAttr.tags.push(tag);
      lastAttr.values.push(valueBytes);
    }
  }
  return groups;
}

function assertAttrTag(group, name, expectedTag) {
  const entry = group.byName.get(name);
  assert.ok(entry !== undefined, `expected wire attribute "${name}"`);
  for (const actualTag of entry.tags) {
    assert.equal(
      actualTag,
      expectedTag,
      `wire attribute "${name}": expected tag 0x${expectedTag.toString(16)}, got 0x${actualTag.toString(16)}`,
    );
  }
}

function versionsSent(mock) {
  return mock.requests.map(
    (r) => `${r.decoded.version.major}.${r.decoded.version.minor}`,
  );
}

function streamOf(...chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

describe("IPP Everywhere & RFC 8011 conformance suite", () => {
  it("RFC 8011 §4.1.2: echoes request-id on every operation and rejects mismatched or zero request-id", async () => {
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl);

      const attrs = await printer.attributes(["printer-state"]);
      assert.equal(attrs.response.requestId, 1);

      const valid = await printer.validate({ documentFormat: "application/pdf" });
      assert.equal(valid.response.requestId, 2);

      const job = await printer.print(PDF_BYTES, { jobName: "echo-check.pdf" });
      assert.equal(job.response.requestId, 3);

      const fetched = await printer.job(job.id);
      assert.equal(fetched.response.requestId, 4);

      const canceled = await printer.cancel(job.id);
      assert.equal(canceled.response.requestId, 5);

      assert.deepEqual(
        mock.requests.map((r) => r.decoded.requestId),
        [1, 2, 3, 4, 5],
      );

      // Mismatched non-zero request-id must throw IppDecodeError at offset 4
      mock.nextResponse({ requestId: (sentId) => sentId + 10 });
      await assert.rejects(
        () => printer.attributes(),
        (err) => {
          assert.ok(err instanceof IppDecodeError);
          assert.equal(err.offset, 4);
          assert.match(err.message, /request-id/i);
          return true;
        },
      );

      // Zero request-id echoed by a broken server must also fail validation
      mock.nextResponse({ requestId: 0 });
      await assert.rejects(
        () => printer.attributes(),
        (err) => {
          assert.ok(err instanceof IppDecodeError);
          assert.equal(err.offset, 4);
          assert.match(err.message, /request-id/i);
          return true;
        },
      );
    });
  });

  it("RFC 8011 §4.1.4: sends attributes-charset then attributes-natural-language first on the wire for every operation", async () => {
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl, {
        language: "en-us",
        requestingUserName: "alice",
      });

      const printed = await printer.print(PDF_BYTES, {
        jobName: "wire-order.pdf",
        operationAttributes: {
          "attributes-natural-language": "fr-fr",
          "attributes-charset": "utf-8",
        },
      });
      await printer.attributes(["printer-name"]);
      await printer.validate({
        documentFormat: "application/pdf",
        operationAttributes: {
          "attributes-natural-language": "de-de",
        },
      });
      await printer.jobs({ whichJobs: "all" });
      await printer.job(printed.id);
      await printer.job(printed.uri);
      await printer.cancel(printed.id);
      await printer.execute(Operation.IdentifyPrinter, [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "printer-uri": printer.uri,
            "attributes-natural-language": "es-es",
            "attributes-charset": "us-ascii",
          },
        },
      ]);

      assert.equal(mock.requests.length, 8);
      for (const req of mock.requests) {
        const wireGroups = parseWireGroups(req.rawBody);
        assert.equal(wireGroups[0].tag, DelimiterTag.OperationAttributes);
        const wireEntries = wireGroups[0].entries;
        assert.equal(wireEntries[0].name, "attributes-charset");
        assert.equal(wireEntries[0].tags[0], ValueTag.Charset);
        assert.equal(wireEntries[1].name, "attributes-natural-language");
        assert.equal(wireEntries[1].tags[0], ValueTag.NaturalLanguage);
      }

      // Confirm caller values were preserved after reordering and echoed in response charset
      const rawExecEntries = parseWireGroups(mock.requests[7].rawBody)[0]
        .entries;
      assert.equal(rawExecEntries[0].text, "us-ascii");
      assert.equal(rawExecEntries[1].text, "es-es");
      assert.equal(rawExecEntries[2].name, "printer-uri");
      assert.equal(rawExecEntries[2].tags[0], ValueTag.Uri);

      const asciiRes = await printer.execute(Operation.IdentifyPrinter, [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "printer-uri": printer.uri,
            "attributes-charset": "us-ascii",
          },
        },
      ]);
      assert.deepEqual(
        asciiRes.groups[0].attributes["attributes-charset"],
        ["us-ascii"],
      );

      // Confirm the mock printer rejects out-of-order §4.1.4 requests, missing targets,
      // wrong HTTP method, and wrong Content-Type
      const badOrderWire = encodeRequest({
        operation: Operation.GetPrinterAttributes,
        requestId: 99,
        groups: [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: {
              "attributes-natural-language": "en-us",
              "attributes-charset": "utf-8",
              "printer-uri": printer.uri,
            },
          },
        ],
      });
      const res = await fetch(mock.url, {
        method: "POST",
        headers: { "Content-Type": "application/ipp" },
        body: badOrderWire,
      });
      const badOrderDecoded = decodeResponse(await res.arrayBuffer());
      assert.equal(badOrderDecoded.statusCode, StatusCode.ClientErrorBadRequest);

      await assert.rejects(
        () =>
          printer.execute(Operation.GetPrinterAttributes, [
            { tag: DelimiterTag.OperationAttributes, attributes: {} },
          ]),
        (err) =>
          err instanceof IppError &&
          err.statusCode === StatusCode.ClientErrorBadRequest,
      );

      const getRes = await fetch(mock.url, { method: "GET" });
      assert.equal(getRes.status, 405);

      const wrongCtRes = await fetch(mock.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: badOrderWire,
      });
      assert.equal(wrongCtRes.status, 415);
    });
  });

  it("RFC 8010 & RFC 8011 wire encoding: emits exact value tags for every operation and job attribute", async () => {
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl, {
        requestingUserName: "alice",
      });

      // 1. Get-Printer-Attributes with 1setOf requested-attributes and document-format
      await printer.attributes(["printer-name", "printer-state"], {
        documentFormat: "application/pdf",
      });
      const gpaGroups = parseWireGroups(mock.requests[0].rawBody);
      assert.equal(gpaGroups[0].tag, DelimiterTag.OperationAttributes);
      assertAttrTag(gpaGroups[0], "attributes-charset", ValueTag.Charset);
      assertAttrTag(
        gpaGroups[0],
        "attributes-natural-language",
        ValueTag.NaturalLanguage,
      );
      assertAttrTag(gpaGroups[0], "printer-uri", ValueTag.Uri);
      assertAttrTag(
        gpaGroups[0],
        "requesting-user-name",
        ValueTag.NameWithoutLanguage,
      );
      assertAttrTag(gpaGroups[0], "requested-attributes", ValueTag.Keyword);
      assert.equal(gpaGroups[0].byName.get("requested-attributes").tags.length, 2);
      assertAttrTag(gpaGroups[0], "document-format", ValueTag.MimeMediaType);

      // 2. Print-Job with full operation + job template attributes
      const job1 = await printer.print(PDF_BYTES, {
        jobName: "tags-check.pdf",
        documentName: "tags-doc.pdf",
        fidelity: true,
        copies: 2,
        sides: "one-sided",
        media: "na_letter_8.5x11in",
        pageRanges: { min: 1, max: 2 },
        printQuality: 4,
        orientation: 3,
        colorMode: "monochrome",
      });
      const printGroups = parseWireGroups(mock.requests[1].rawBody);
      assert.equal(printGroups[0].tag, DelimiterTag.OperationAttributes);
      assertAttrTag(printGroups[0], "printer-uri", ValueTag.Uri);
      assertAttrTag(
        printGroups[0],
        "requesting-user-name",
        ValueTag.NameWithoutLanguage,
      );
      assertAttrTag(printGroups[0], "job-name", ValueTag.NameWithoutLanguage);
      assertAttrTag(printGroups[0], "ipp-attribute-fidelity", ValueTag.Boolean);
      assertAttrTag(
        printGroups[0],
        "document-name",
        ValueTag.NameWithoutLanguage,
      );
      assertAttrTag(printGroups[0], "document-format", ValueTag.MimeMediaType);

      assert.equal(printGroups[1].tag, DelimiterTag.JobAttributes);
      assertAttrTag(printGroups[1], "copies", ValueTag.Integer);
      assertAttrTag(printGroups[1], "sides", ValueTag.Keyword);
      assertAttrTag(printGroups[1], "media", ValueTag.Keyword);
      assertAttrTag(printGroups[1], "page-ranges", ValueTag.RangeOfInteger);
      assertAttrTag(printGroups[1], "print-quality", ValueTag.Enum);
      assertAttrTag(printGroups[1], "orientation-requested", ValueTag.Enum);
      assertAttrTag(printGroups[1], "print-color-mode", ValueTag.Keyword);

      // 3. Validate-Job
      await printer.validate({
        jobName: "validate-tags.pdf",
        documentFormat: "application/pdf",
        fidelity: false,
        copies: 1,
        sides: "two-sided-long-edge",
        media: "iso_a4_210x297mm",
      });
      const valGroups = parseWireGroups(mock.requests[2].rawBody);
      assertAttrTag(valGroups[0], "printer-uri", ValueTag.Uri);
      assertAttrTag(valGroups[0], "job-name", ValueTag.NameWithoutLanguage);
      assertAttrTag(valGroups[0], "ipp-attribute-fidelity", ValueTag.Boolean);
      assertAttrTag(valGroups[0], "document-format", ValueTag.MimeMediaType);
      assertAttrTag(valGroups[1], "copies", ValueTag.Integer);
      assertAttrTag(valGroups[1], "sides", ValueTag.Keyword);
      assertAttrTag(valGroups[1], "media", ValueTag.Keyword);

      // 4. Get-Jobs with limit, requested-attributes, which-jobs, my-jobs
      await printer.jobs({
        limit: 5,
        whichJobs: "all",
        myJobs: true,
        requestedAttributes: ["job-id", "job-state"],
      });
      const gjGroups = parseWireGroups(mock.requests[3].rawBody);
      assertAttrTag(gjGroups[0], "printer-uri", ValueTag.Uri);
      assertAttrTag(
        gjGroups[0],
        "requesting-user-name",
        ValueTag.NameWithoutLanguage,
      );
      assertAttrTag(gjGroups[0], "limit", ValueTag.Integer);
      assertAttrTag(gjGroups[0], "requested-attributes", ValueTag.Keyword);
      assert.equal(gjGroups[0].byName.get("requested-attributes").tags.length, 2);
      assertAttrTag(gjGroups[0], "which-jobs", ValueTag.Keyword);
      assertAttrTag(gjGroups[0], "my-jobs", ValueTag.Boolean);

      // 5. Get-Job-Attributes by job-id and by job-uri
      await printer.job(job1.id, ["job-id", "job-state"]);
      const gjaIdGroups = parseWireGroups(mock.requests[4].rawBody);
      assertAttrTag(gjaIdGroups[0], "printer-uri", ValueTag.Uri);
      assertAttrTag(gjaIdGroups[0], "job-id", ValueTag.Integer);
      assertAttrTag(gjaIdGroups[0], "requested-attributes", ValueTag.Keyword);

      await printer.job(job1.uri);
      const gjaUriGroups = parseWireGroups(mock.requests[5].rawBody);
      assertAttrTag(gjaUriGroups[0], "job-uri", ValueTag.Uri);

      // 6. Cancel-Job by job-id and by job-uri with message
      await printer.cancel(job1.id, { message: "canceled by id" });
      const cancelIdGroups = parseWireGroups(mock.requests[6].rawBody);
      assertAttrTag(cancelIdGroups[0], "printer-uri", ValueTag.Uri);
      assertAttrTag(cancelIdGroups[0], "job-id", ValueTag.Integer);
      assertAttrTag(
        cancelIdGroups[0],
        "requesting-user-name",
        ValueTag.NameWithoutLanguage,
      );
      assertAttrTag(
        cancelIdGroups[0],
        "message",
        ValueTag.TextWithoutLanguage,
      );

      const job2 = await printer.print(PDF_BYTES, { jobName: "cancel-uri.pdf" });
      await printer.cancel(job2.uri, { message: "canceled by uri" });
      const cancelUriGroups = parseWireGroups(mock.requests[8].rawBody);
      assertAttrTag(cancelUriGroups[0], "job-uri", ValueTag.Uri);
      assertAttrTag(
        cancelUriGroups[0],
        "message",
        ValueTag.TextWithoutLanguage,
      );
    });
  });

  it("RFC 8011 §4.1.8 & PWG 5100.12: moves to a version the printer supports on server-error-version-not-supported and surfaces the error when that is also rejected", async () => {
    // Case 1: IPP/1.1-only printer falls back once and remembers 1.1
    await withMockPrinter({ supportedVersions: ["1.1"] }, async (mock) => {
      const printer = new Printer(mock.ippUrl);
      assert.deepEqual(printer.version, { major: 2, minor: 0 });

      const attrs = await printer.attributes(["printer-state"]);
      assert.equal(attrs.state, PrinterState.Idle);
      assert.deepEqual(printer.version, { major: 1, minor: 1 });
      assert.deepEqual(
        mock.requests.map((r) => `${r.decoded.version.major}.${r.decoded.version.minor}`),
        ["2.0", "1.1"],
      );
      // Each attempt gets a distinct positive request-id
      assert.equal(mock.requests[0].decoded.requestId, 1);
      assert.equal(mock.requests[1].decoded.requestId, 2);

      // Next call stays on 1.1 without re-probing 2.0
      await printer.jobs();
      assert.deepEqual(
        mock.requests.map((r) => `${r.decoded.version.major}.${r.decoded.version.minor}`),
        ["2.0", "1.1", "1.1"],
      );

      // Fresh printer sending a ReadableStream Print-Job preserves full document bytes across 2.0 -> 1.1 fallback
      const streamPrinter = new Printer(mock.ippUrl);
      const docStream = new ReadableStream({
        start(controller) {
          controller.enqueue(PDF_BYTES.subarray(0, 10));
          controller.enqueue(PDF_BYTES.subarray(10));
          controller.close();
        },
      });
      const printed = await streamPrinter.print(docStream, {
        jobName: "fallback-stream.pdf",
      });
      assert.ok(printed.id >= 1);
      assert.deepEqual(mock.getJob(printed.id).data, PDF_BYTES);
      assert.deepEqual(streamPrinter.version, { major: 1, minor: 1 });
    });

    // Case 2: RFC 8011 §4.1.8 — same-major unsupported-minor (2.2) is accepted
    // with the closest supported minor (2.0); a different major (3.0) gets
    // 0x0503 offering 2.0, which is used without changing printer.version.
    await withMockPrinter({ supportedVersions: ["1.1", "2.0"] }, async (mock) => {
      const printer = new Printer(mock.ippUrl);

      const minorNegotiated = await printer.attributes(["printer-state"], {
        version: "2.2",
      });
      assert.equal(minorNegotiated.state, PrinterState.Idle);
      assert.deepEqual(minorNegotiated.response.version, { major: 2, minor: 0 });
      assert.deepEqual(printer.version, { major: 2, minor: 0 });
      assert.deepEqual(
        mock.requests.map((r) => `${r.decoded.version.major}.${r.decoded.version.minor}`),
        ["2.2"],
      );

      const majorFallback = await printer.attributes(["printer-state"], {
        version: "3.0",
      });
      assert.equal(majorFallback.state, PrinterState.Idle);
      assert.deepEqual(printer.version, { major: 2, minor: 0 });
      assert.deepEqual(majorFallback.response.version, { major: 2, minor: 0 });
      assert.deepEqual(versionsSent(mock), ["2.2", "3.0", "2.0"]);

      // A 0.9 request is offered the closest supported version (1.1, not 2.0)
      const minorUpgrade = await printer.attributes(["printer-state"], {
        version: "0.9",
      });
      assert.deepEqual(minorUpgrade.response.version, { major: 1, minor: 1 });
      assert.deepEqual(printer.version, { major: 2, minor: 0 });
      assert.deepEqual(versionsSent(mock).slice(3), ["0.9", "1.1"]);
    });

    // Case 3: a printer that rejects 2.0, then the version it offered, then 1.1
    // throws IppError
    await withMockPrinter({ supportedVersions: ["1.0"] }, async (mock) => {
      mock.setFault({
        ippStatus: StatusCode.ServerErrorVersionNotSupported,
        version: { major: 1, minor: 0 },
        statusMessage: "only IPP 1.0 supported",
      });
      const printer = new Printer(mock.ippUrl);
      await assert.rejects(
        () => printer.attributes(),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(err.statusCode, StatusCode.ServerErrorVersionNotSupported);
          assert.equal(err.statusName, "server-error-version-not-supported");
          return true;
        },
      );
      assert.deepEqual(versionsSent(mock), ["2.0", "1.0", "1.1"]);
      assert.deepEqual(printer.version, { major: 2, minor: 0 });

      // Explicit version 1.0 works directly once fault is cleared
      mock.clearFault();
      const ok = await printer.attributes(["printer-state"], { version: "1.0" });
      assert.equal(ok.state, PrinterState.Idle);
      assert.deepEqual(ok.response.version, { major: 1, minor: 0 });
    });
  });

  it("RFC 8011 §4.1.8, ipp #23 and #101: uses the version a server-error-version-not-supported response offers, and remembers it", async () => {
    // A 1.0-only printer offers 1.0, so 1.1 is never tried.
    await withMockPrinter({ supportedVersions: ["1.0"] }, async (mock) => {
      const printer = new Printer(mock.ippUrl);
      const attrs = await printer.attributes(["printer-state"]);
      assert.equal(attrs.state, PrinterState.Idle);
      assert.deepEqual(printer.version, { major: 1, minor: 0 });
      await printer.jobs();
      assert.deepEqual(versionsSent(mock), ["2.0", "1.0", "1.0"]);
    });

    // The offer can be newer than what was sent.
    await withMockPrinter({ supportedVersions: ["2.0"] }, async (mock) => {
      const printer = new Printer(mock.ippUrl, { version: "1.1" });
      await printer.attributes(["printer-state"]);
      assert.deepEqual(printer.version, { major: 2, minor: 0 });
      assert.deepEqual(versionsSent(mock), ["1.1", "2.0"]);
    });

    // A printer that only echoes the refused version still gets 1.1.
    await withMockPrinter({ supportedVersions: ["1.1"] }, async (mock) => {
      mock.nextResponse({
        ippStatus: StatusCode.ServerErrorVersionNotSupported,
        version: { major: 2, minor: 0 },
      });
      const printer = new Printer(mock.ippUrl);
      await printer.attributes(["printer-state"]);
      assert.deepEqual(printer.version, { major: 1, minor: 1 });
      assert.deepEqual(versionsSent(mock), ["2.0", "1.1"]);
    });
  });

  it("tries IPP/1.1 when a printer refuses the very version it offered", async () => {
    const offers10 = {
      ippStatus: StatusCode.ServerErrorVersionNotSupported,
      version: { major: 1, minor: 0 },
    };
    for (const [version, sent] of [
      ["2.0", ["2.0", "1.0", "1.1"]],
      ["1.0", ["1.0", "1.1"]],
    ]) {
      await withMockPrinter({ supportedVersions: ["1.1"] }, async (mock) => {
        for (let i = 1; i < sent.length; i++) mock.nextResponse(offers10);
        const printer = new Printer(mock.ippUrl, { version });
        const attrs = await printer.attributes(["printer-state"]);
        assert.equal(attrs.state, PrinterState.Idle);
        assert.deepEqual(versionsSent(mock), sent);
        assert.deepEqual(printer.version, { major: 1, minor: 1 });
      });
    }
  });

  it("falls back to IPP/1.1 when an older printer answers IPP/2.0 with HTTP 400", async () => {
    await withMockPrinter(
      { supportedVersions: ["1.1"], unsupportedVersionHttpStatus: 400 },
      async (mock) => {
        const printer = new Printer(mock.ippUrl);
        const job = await printer.print(PDF_BYTES, { jobName: "old-printer.pdf" });
        assert.deepEqual(mock.getJob(job.id).data, PDF_BYTES);
        assert.deepEqual(printer.version, { major: 1, minor: 1 });
        await printer.jobs();
        assert.deepEqual(versionsSent(mock), ["2.0", "1.1", "1.1"]);

        // A stream arrives whole too, sent once, at the version that works.
        const fresh = new Printer(mock.ippUrl);
        const streamed = await fresh.print(
          streamOf(PDF_BYTES.subarray(0, 9), PDF_BYTES.subarray(9)),
        );
        assert.deepEqual(mock.getJob(streamed.id).data, PDF_BYTES);
        assert.deepEqual(
          mock.requests
            .slice(3)
            .map((r) => [r.decoded.operation, r.decoded.version.major]),
          [
            [Operation.ValidateJob, 2],
            [Operation.ValidateJob, 1],
            [Operation.PrintJob, 1],
          ],
        );
      },
    );
  });

  it("reports an HTTP 400 that isn't about the version, without resending once a version has worked", async () => {
    const isHttp400 = (err) => err instanceof IppHttpError && err.status === 400;
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl);
      await printer.attributes(["printer-state"]);
      mock.nextResponse({ httpStatus: 400 });
      await assert.rejects(() => printer.print(PDF_BYTES), isHttp400);
      assert.deepEqual(versionsSent(mock), ["2.0", "2.0"]);
      assert.equal(mock.jobs.size, 0);

      // With no version known to work, one retry, then the error.
      mock.requests.length = 0;
      mock.setFault({ httpStatus: 400 });
      const fresh = new Printer(mock.ippUrl);
      await assert.rejects(() => fresh.attributes(), isHttp400);
      assert.deepEqual(versionsSent(mock), ["2.0", "1.1"]);
      assert.deepEqual(fresh.version, { major: 2, minor: 0 });
    });
  });

  it("RFC 8011 §4.3.3 & §4.3.4: returns client-error-not-found on a bad job-id or bad job-uri", async () => {
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl);

      await assert.rejects(
        () => printer.job(9999),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(err.statusCode, StatusCode.ClientErrorNotFound);
          assert.equal(err.statusName, "client-error-not-found");
          assert.match(err.statusMessage ?? "", /not found/i);
          return true;
        },
      );

      await assert.rejects(
        () => printer.cancel(9999),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(err.statusCode, StatusCode.ClientErrorNotFound);
          assert.equal(err.statusName, "client-error-not-found");
          return true;
        },
      );

      await assert.rejects(
        () => printer.job(`${mock.baseIppUrl}/jobs/9999`),
        (err) =>
          err instanceof IppError &&
          err.statusCode === StatusCode.ClientErrorNotFound,
      );

      await assert.rejects(
        () => printer.cancel(`${mock.baseIppUrl}/jobs/9999`),
        (err) =>
          err instanceof IppError &&
          err.statusCode === StatusCode.ClientErrorNotFound,
      );
    });
  });

  it("RFC 8011 §4.3.3: Cancel-Job on a completed or already-canceled job returns client-error-not-possible", async () => {
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl, {
        requestingUserName: "alice",
      });

      // Job 1: pending -> processing -> completed; Cancel-Job must fail with client-error-not-possible
      const job1 = await printer.print(PDF_BYTES, { jobName: "done.pdf" });
      assert.equal(job1.state, JobState.Pending);

      mock.setJobState(job1.id, JobState.Processing);
      const mid = await printer.job(job1.id);
      assert.equal(mid.state, JobState.Processing);
      assert.equal(mid.stateName, "processing");

      mock.setJobState(job1.id, JobState.Completed);
      const done = await printer.job(job1.id);
      assert.equal(done.state, JobState.Completed);
      assert.equal(done.stateName, "completed");

      await assert.rejects(
        () => printer.cancel(job1.id),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(err.statusCode, StatusCode.ClientErrorNotPossible);
          assert.equal(err.statusName, "client-error-not-possible");
          return true;
        },
      );

      // Job 2: cancel while pending succeeds; message is recorded; canceling a second time fails
      const job2 = await printer.print(PDF_BYTES, { jobName: "cancel-me.pdf" });
      const cancelReqIndex = mock.requests.length;
      const firstCancel = await printer.cancel(job2.id, {
        message: "canceled by test",
      });
      assert.equal(firstCancel.statusCode, StatusCode.SuccessfulOk);
      assert.deepEqual(
        mock.requests[cancelReqIndex].decoded.groups[0].attributes["message"],
        ["canceled by test"],
      );
      assert.equal(mock.getJob(job2.id).cancelMessage, "canceled by test");
      const afterCancel = await printer.job(job2.id);
      assert.equal(afterCancel.state, JobState.Canceled);
      assert.equal(afterCancel.stateName, "canceled");
      assert.equal(afterCancel.stateMessage, "canceled by test");

      await assert.rejects(
        () => printer.cancel(job2.id),
        (err) =>
          err instanceof IppError &&
          err.statusCode === StatusCode.ClientErrorNotPossible,
      );
    });
  });

  it("RFC 8011 §4.2.3 & §4.1.7: Validate-Job surfaces unsupported-attributes on both 0x0001 and 0x040b/0x040a responses", async () => {
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl);

      // 1. Valid ticket -> successful-ok, no unsupportedAttributes, no job created
      const ok = await printer.validate({
        documentFormat: "application/pdf",
        copies: 2,
        sides: "two-sided-long-edge",
        media: "na_letter_8.5x11in",
      });
      assert.equal(ok.statusCode, StatusCode.SuccessfulOk);
      assert.equal(ok.unsupportedAttributes, undefined);
      assert.equal(mock.jobs.size, 0);

      // 2. fidelity: false (default) with unsupported attribute name & unsupported value -> 0x0001 + unsupportedAttributes
      const ignored = await printer.validate({
        documentFormat: "application/pdf",
        sides: "triple-sided",
        jobAttributes: {
          "x-unsupported-vendor-feature": "sparkle",
        },
      });
      assert.equal(
        ignored.statusCode,
        StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes,
      );
      assert.equal(
        ignored.statusName,
        "successful-ok-ignored-or-substituted-attributes",
      );
      assert.deepEqual(ignored.unsupportedAttributes, {
        sides: ["triple-sided"],
        "x-unsupported-vendor-feature": [IPP_UNSUPPORTED],
      });
      assert.equal(mock.jobs.size, 0);

      // 3. fidelity: true with unsupported value -> throws IppError 0x040b carrying unsupported-attributes group
      await assert.rejects(
        () =>
          printer.validate({
            documentFormat: "application/pdf",
            fidelity: true,
            sides: "triple-sided",
            jobAttributes: {
              "x-unsupported-vendor-feature": "sparkle",
            },
          }),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(
            err.statusCode,
            StatusCode.ClientErrorAttributesOrValuesNotSupported,
          );
          assert.equal(
            err.statusName,
            "client-error-attributes-or-values-not-supported",
          );
          const unsupported = getGroups(
            err.response,
            DelimiterTag.UnsupportedAttributes,
          );
          assert.equal(unsupported.length, 1);
          assert.deepEqual(unsupported[0], {
            sides: ["triple-sided"],
            "x-unsupported-vendor-feature": [IPP_UNSUPPORTED],
          });
          return true;
        },
      );

      // 4. Unsupported document-format -> throws IppError 0x040a with unsupported-attributes group
      await assert.rejects(
        () =>
          printer.validate({
            documentFormat: "application/x-not-a-pdl",
          }),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(
            err.statusCode,
            StatusCode.ClientErrorDocumentFormatNotSupported,
          );
          assert.equal(
            err.statusName,
            "client-error-document-format-not-supported",
          );
          const unsupported = getGroups(
            err.response,
            DelimiterTag.UnsupportedAttributes,
          );
          assert.deepEqual(unsupported[0], {
            "document-format": ["application/x-not-a-pdl"],
          });
          return true;
        },
      );
    });
  });

  it("RFC 8011 §4.2.6 & §4.3.3: keeps job state across requests and honours requesting-user-name", async () => {
    await withMockPrinter(async (mock) => {
      const alice = new Printer(mock.ippUrl, { requestingUserName: "alice" });
      const bob = new Printer(mock.ippUrl, { requestingUserName: "bob" });

      const j1 = await alice.print(PDF_BYTES, { jobName: "alice-1.pdf" });
      const j2 = await bob.print(PDF_BYTES, { jobName: "bob-1.pdf" });
      const j3 = await alice.print(PDF_BYTES, { jobName: "alice-2.pdf" });

      mock.setJobState(j1.id, JobState.Completed);
      mock.setJobState(j2.id, JobState.Processing);
      // j3 stays Pending

      // Printer attributes reflect live queued-job-count (j2 + j3 = 2)
      const attrs = await alice.attributes(["queued-job-count"]);
      assert.equal(attrs.queuedJobCount, 2);

      // which-jobs filtering
      const active = await alice.jobs({ whichJobs: "not-completed" });
      assert.deepEqual(
        active.map((j) => j.id),
        [j2.id, j3.id],
      );
      const completed = await alice.jobs({ whichJobs: "completed" });
      assert.deepEqual(
        completed.map((j) => j.id),
        [j1.id],
      );
      const all = await alice.jobs({ whichJobs: "all" });
      assert.deepEqual(
        all.map((j) => j.id),
        [j1.id, j2.id, j3.id],
      );

      // my-jobs filtering honours requesting-user-name
      const aliceAll = await alice.jobs({ whichJobs: "all", myJobs: true });
      assert.deepEqual(
        aliceAll.map((j) => j.id),
        [j1.id, j3.id],
      );
      const bobAll = await bob.jobs({ whichJobs: "all", myJobs: true });
      assert.deepEqual(
        bobAll.map((j) => j.id),
        [j2.id],
      );

      // Job ownership on Cancel-Job: bob cannot cancel alice's job, alice can
      await assert.rejects(
        () => bob.cancel(j3.id),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(err.statusCode, StatusCode.ClientErrorNotAuthorized);
          assert.equal(err.statusName, "client-error-not-authorized");
          return true;
        },
      );

      const canceled = await alice.cancel(j3.id);
      assert.equal(canceled.statusCode, StatusCode.SuccessfulOk);
      const finalAttrs = await alice.attributes(["queued-job-count"]);
      assert.equal(finalAttrs.queuedJobCount, 1);

      // RFC 8011 §4.2.6.2: which-jobs=completed returns newest-completed first (j3 canceled after j1 completed)
      const completedOrder = await alice.jobs({ whichJobs: "completed" });
      assert.deepEqual(
        completedOrder.map((j) => j.id),
        [j3.id, j1.id],
      );
    });
  });

  it("RFC 8011 Appendix B & HTTP transport: handles HTTP 301/302/303/307/308 redirects and IPP redirection-other-site (0x0300)", async () => {
    await withMockPrinter(async (mock) => {
      mock.addRedirect("/r301", { status: 301, location: "/ipp/print" });
      mock.addRedirect("/r302", { status: 302, location: "/ipp/print" });
      mock.addRedirect("/r303", { status: 303, location: "/ipp/print" });
      mock.addRedirect("/r307", { status: 307, location: "/ipp/print" });
      mock.addRedirect("/r308", { status: 308, location: "/ipp/print" });
      mock.addRedirect("/loop", { status: 307, location: "/loop" });

      // 301, 302, 307, 308 re-POST the full Print-Job payload and echo request-id
      for (const route of ["/r301", "/r302", "/r307", "/r308"]) {
        const startCount = mock.requests.length;
        const printer = new Printer(`${mock.baseIppUrl}${route}`);
        const job = await printer.print(PDF_BYTES, { jobName: `from-${route}` });
        assert.ok(job.id >= 1);
        assert.deepEqual(mock.getJob(job.id).data, PDF_BYTES);
        assert.equal(mock.requests.length - startCount, 2);
        assert.equal(mock.requests[startCount].method, "POST");
        assert.equal(mock.requests[startCount + 1].method, "POST");
        assert.equal(
          mock.requests[startCount].decoded.requestId,
          mock.requests[startCount + 1].decoded.requestId,
        );
      }

      // HTTP 303 See Other is NOT blindly re-POSTed and surfaces as IppHttpError
      const p303 = new Printer(`${mock.baseIppUrl}/r303`);
      await assert.rejects(
        () => p303.attributes(),
        (err) => {
          assert.ok(err instanceof IppHttpError);
          assert.equal(err.status, 303);
          return true;
        },
      );

      // Infinite redirect loop stops at 3 hops
      const pLoop = new Printer(`${mock.baseIppUrl}/loop`);
      await assert.rejects(
        () => pLoop.attributes(),
        (err) => {
          assert.ok(err instanceof IppHttpError);
          assert.equal(err.status, 307);
          assert.match(err.message, /Too many redirects/i);
          return true;
        },
      );

      // IPP redirection-other-site (0x0300) surfaces as typed IppError
      const direct = new Printer(mock.ippUrl);
      mock.nextResponse({
        ippStatus: StatusCode.RedirectionOtherSite,
        statusMessage: "moved to another printer",
      });
      await assert.rejects(
        () => direct.attributes(),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(err.statusCode, StatusCode.RedirectionOtherSite);
          assert.equal(err.statusName, "redirection-other-site");
          assert.equal(err.statusMessage, "moved to another printer");
          return true;
        },
      );
    });
  });

  it("HTTP 401 Unauthorized is surfaced as a typed IppHttpError and credentials authenticate cleanly", async () => {
    await withMockPrinter(
      { auth: { username: "operator", password: "secret-value" } },
      async (mock) => {
        const unauth = new Printer(mock.ippUrl);
        await assert.rejects(
          () => unauth.attributes(),
          (err) => {
            assert.ok(err instanceof IppHttpError);
            assert.equal(err.name, "IppHttpError");
            assert.equal(err.status, 401);
            assert.equal(err.statusText, "Unauthorized");
            assert.equal(err.url, mock.url);
            assert.match(err.message, /401/);
            return true;
          },
        );

        const badCreds = new Printer(
          `ipp://operator:wrong@127.0.0.1:${mock.port}/ipp/print`,
        );
        await assert.rejects(
          () => badCreds.attributes(),
          (err) => err instanceof IppHttpError && err.status === 401,
        );

        const goodCreds = new Printer(
          `ipp://operator:secret-value@127.0.0.1:${mock.port}/ipp/print`,
        );
        const attrs = await goodCreds.attributes(["printer-name"]);
        assert.equal(attrs.name, "mock-ipp-printer");
      },
    );
  });

  it("RFC 8010 §4: handles chunked responses, wrong Content-Type, and truncated bodies safely", async () => {
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl);

      // 1. Chunked transfer encoding split into small 7-byte chunks decodes cleanly
      mock.nextResponse({ chunked: { chunkSize: 7 } });
      const chunkedAttrs = await printer.attributes([
        "printer-name",
        "printer-state",
        "document-format-supported",
      ]);
      assert.equal(chunkedAttrs.name, "mock-ipp-printer");
      assert.equal(chunkedAttrs.state, PrinterState.Idle);
      assert.ok(chunkedAttrs.documentFormatsSupported.includes("application/pdf"));

      // 2. Wrong Content-Type with non-IPP HTML body on HTTP 200 -> IppDecodeError
      mock.nextResponse({
        contentType: "text/html",
        rawBody: "<!doctype html><html><body>Printer Web UI</body></html>",
      });
      await assert.rejects(
        () => printer.attributes(),
        (err) => {
          assert.ok(err instanceof IppDecodeError);
          assert.equal(typeof err.offset, "number");
          return true;
        },
      );

      // 3. Content-Type with media parameters (or non-standard type) carrying valid IPP bytes decodes cleanly
      mock.nextResponse({ contentType: "application/ipp; charset=utf-8" });
      const withParams = await printer.attributes(["printer-name"]);
      assert.equal(withParams.name, "mock-ipp-printer");

      mock.nextResponse({ contentType: "application/octet-stream" });
      const wrongTypeValidIpp = await printer.attributes(["printer-name"]);
      assert.equal(wrongTypeValidIpp.name, "mock-ipp-printer");

      // 4. Truncated IPP payload on HTTP 200 -> IppDecodeError naming byte offset
      mock.nextResponse({ truncateBytes: 14 });
      await assert.rejects(
        () => printer.attributes(),
        (err) => {
          assert.ok(err instanceof IppDecodeError);
          assert.ok(err.offset >= 0 && err.offset <= 14);
          return true;
        },
      );

      // 5. Mid-stream TCP close (premature truncation) rejects cleanly without hanging or crashing
      mock.nextResponse({ truncateMidStream: 12 });
      await assert.rejects(() => printer.attributes(), Error);

      // 6. Mid-stream chunked TCP close rejects cleanly without hanging or crashing
      mock.nextResponse({ chunked: true, truncateMidStream: 10 });
      await assert.rejects(() => printer.attributes(), Error);
    });
  });

  it("Timeouts and aborts: AbortSignal cancels a slow request (headers and chunked body) and the error says so", async () => {
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl);

      // 1. Default controller.abort() cancels a slow response before headers arrive
      mock.nextResponse({ delayMs: 400 });
      const controller1 = new AbortController();
      const abortTimer1 = setTimeout(() => controller1.abort(), 30);
      try {
        await assert.rejects(
          () => printer.attributes(undefined, { signal: controller1.signal }),
          (err) => {
            assert.ok(err instanceof Error);
            assert.equal(err.name, "AbortError");
            assert.match(err.message, /abort/i);
            return true;
          },
        );
      } finally {
        clearTimeout(abortTimer1);
      }

      // 2. AbortSignal cancels a slow chunked response after headers arrived
      mock.nextResponse({ chunked: { chunkSize: 8, chunkDelayMs: 80 } });
      const controller2 = new AbortController();
      const abortTimer2 = setTimeout(
        () => controller2.abort(new Error("aborted mid-body")),
        25,
      );
      try {
        await assert.rejects(
          () => printer.attributes(undefined, { signal: controller2.signal }),
          (err) => {
            assert.ok(err instanceof Error);
            assert.match(err.message, /aborted mid-body/);
            return true;
          },
        );
      } finally {
        clearTimeout(abortTimer2);
      }

      // 3. AbortSignal.timeout cancels a slow request with TimeoutError
      mock.nextResponse({ delayMs: 400 });
      await assert.rejects(
        () =>
          printer.attributes(undefined, {
            signal: AbortSignal.timeout(30),
          }),
        (err) => {
          assert.ok(err instanceof Error);
          assert.equal(err.name, "TimeoutError");
          assert.match(err.message, /time(d )?out|aborted/i);
          return true;
        },
      );

      // 4. Printer timeout option cancels slow request with TimeoutError; caller signal beating timeout wins
      mock.nextResponse({ delayMs: 400 });
      await assert.rejects(
        () => printer.attributes(undefined, { timeout: 30 }),
        (err) => {
          assert.ok(err instanceof Error);
          assert.equal(err.name, "TimeoutError");
          assert.match(err.message, /timed out after 30ms/);
          return true;
        },
      );

      mock.nextResponse({ delayMs: 400 });
      const controller3 = new AbortController();
      const abortTimer3 = setTimeout(() => controller3.abort(), 20);
      try {
        await assert.rejects(
          () =>
            printer.attributes(undefined, {
              timeout: 250,
              signal: controller3.signal,
            }),
          (err) => {
            assert.ok(err instanceof Error);
            assert.equal(err.name, "AbortError");
            assert.match(err.message, /abort/i);
            return true;
          },
        );
      } finally {
        clearTimeout(abortTimer3);
      }
    });
  });
});
