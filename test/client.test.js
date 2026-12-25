import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DelimiterTag,
  IppDecodeError,
  IppError,
  IppHttpError,
  JobState,
  Operation,
  Printer,
  PrinterState,
  StatusCode,
  decodeRequest,
  encodeResponse,
  getGroups,
} from "ipp-fetch";
import {
  filterJobAttributes,
  okOpGroup,
  sendIpp,
  withMockServer,
} from "./support/mock-printer.js";

const PDF_BYTES = new TextEncoder().encode(
  "%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n",
);

describe("Printer operations against mock IPP server", () => {
  it("three-line example prints a PDF against the mock server", async () => {
    const seen = [];
    await withMockServer(
      (req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        seen.push({ req, decoded });
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "job-id": 101,
                "job-uri": `ipp://127.0.0.1/jobs/101`,
                "job-state": JobState.Pending,
                "job-state-reasons": "none",
              },
            },
          ],
        });
      },
      async ({ port }) => {
        // Three-line usage from the package entry
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        const result = await printer.print(PDF_BYTES, {
          jobName: "report.pdf",
        });

        assert.equal(result.id, 101);
        assert.equal(result.state, JobState.Pending);
        assert.equal(result.stateName, "pending");
        assert.equal(seen.length, 1);
        assert.equal(seen[0].req.method, "POST");
        assert.equal(seen[0].req.url, "/ipp/print");
        assert.equal(seen[0].req.headers["content-type"], "application/ipp");
        assert.equal(seen[0].decoded.operation, Operation.PrintJob);
        const opAttrs = seen[0].decoded.groups[0].attributes;
        assert.deepEqual(opAttrs["printer-uri"], [
          `ipp://127.0.0.1:${port}/ipp/print`,
        ]);
        assert.deepEqual(opAttrs["job-name"], ["report.pdf"]);
        assert.deepEqual(opAttrs["document-format"], ["application/pdf"]);
        assert.deepEqual(seen[0].decoded.data, PDF_BYTES);
      },
    );
  });

  it("attributes (Get-Printer-Attributes) sends requested-attributes and decodes status, supplies, and *-supported", async () => {
    const requests = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.PrinterAttributes,
              attributes: {
                "printer-name": "office-laser",
                "printer-info": "Office Laser Printer",
                "printer-make-and-model": "LaserJet Pro M404",
                "printer-location": "Hallway",
                "printer-state": PrinterState.Idle,
                "printer-state-reasons": ["none"],
                "printer-state-message": { lang: "en-us", value: "Ready" },
                "printer-is-accepting-jobs": true,
                "queued-job-count": 2,
                "color-supported": false,
                "document-format-supported": [
                  "application/pdf",
                  "image/pwg-raster",
                  "application/octet-stream",
                ],
                "sides-supported": ["one-sided", "two-sided-long-edge"],
                "media-supported": ["na_letter_8.5x11in", "iso_a4_210x297mm"],
                "ipp-versions-supported": ["1.1", "2.0"],
                "operations-supported": [
                  Operation.PrintJob,
                  Operation.ValidateJob,
                  Operation.CancelJob,
                  Operation.GetJobAttributes,
                  Operation.GetJobs,
                  Operation.GetPrinterAttributes,
                ],
                "marker-names": ["Black Toner", "Imaging Drum"],
                "marker-colors": ["#000000", "none"],
                "marker-types": ["toner", "opc"],
                "marker-levels": [72, 91],
                "marker-low-levels": [10, 5],
                "marker-high-levels": [100, 100],
              },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        const all = await printer.attributes();
        assert.equal(requests[0].operation, Operation.GetPrinterAttributes);
        assert.equal(
          requests[0].groups[0].attributes["requested-attributes"],
          undefined,
        );
        assert.equal(all.name, "office-laser");
        assert.equal(all.info, "Office Laser Printer");
        assert.equal(all.makeAndModel, "LaserJet Pro M404");
        assert.equal(all.location, "Hallway");
        assert.equal(all.state, PrinterState.Idle);
        assert.equal(all.stateName, "idle");
        assert.deepEqual(all.stateReasons, ["none"]);
        assert.equal(all.stateMessage, "Ready");
        assert.equal(all.isAcceptingJobs, true);
        assert.equal(all.queuedJobCount, 2);
        assert.equal(all.colorSupported, false);
        assert.deepEqual(all.documentFormatsSupported, [
          "application/pdf",
          "image/pwg-raster",
          "application/octet-stream",
        ]);
        assert.deepEqual(all.sidesSupported, [
          "one-sided",
          "two-sided-long-edge",
        ]);
        assert.deepEqual(all.mediaSupported, [
          "na_letter_8.5x11in",
          "iso_a4_210x297mm",
        ]);
        assert.deepEqual(all.ippVersionsSupported, ["1.1", "2.0"]);
        assert.deepEqual(all.supplies, [
          {
            name: "Black Toner",
            color: "#000000",
            type: "toner",
            level: 72,
            lowLevel: 10,
            highLevel: 100,
          },
          {
            name: "Imaging Drum",
            color: "none",
            type: "opc",
            level: 91,
            lowLevel: 5,
            highLevel: 100,
          },
        ]);
        assert.deepEqual(all.attributes["marker-levels"], [72, 91]);

        await printer.attributes([
          "printer-state",
          "marker-levels",
          "sides-supported",
        ]);
        assert.deepEqual(
          requests[1].groups[0].attributes["requested-attributes"],
          ["printer-state", "marker-levels", "sides-supported"],
        );
      },
    );
  });

  it("print (Print-Job) detects PDF vs octet-stream and sends jobName, copies, and sides", async () => {
    const requests = [];
    let nextJobId = 10;

    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        const id = nextJobId++;
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "job-id": id,
                "job-uri": `ipp://127.0.0.1/jobs/${id}`,
                "job-state": JobState.Processing,
                "job-state-reasons": "job-printing",
              },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`, {
          requestingUserName: "alice",
        });

        // 1. PDF bytes with copies and sides
        const pdfJob = await printer.print(PDF_BYTES, {
          jobName: "invoice.pdf",
          copies: 3,
          sides: "two-sided-long-edge",
          pageRanges: { min: 1, max: 2 },
        });
        assert.equal(pdfJob.id, 10);
        assert.equal(pdfJob.state, JobState.Processing);
        assert.equal(pdfJob.stateName, "processing");
        assert.deepEqual(pdfJob.stateReasons, ["job-printing"]);

        const r0 = requests[0];
        assert.equal(r0.operation, Operation.PrintJob);
        assert.deepEqual(r0.groups[0].attributes["document-format"], [
          "application/pdf",
        ]);
        assert.deepEqual(r0.groups[0].attributes["job-name"], ["invoice.pdf"]);
        assert.deepEqual(r0.groups[0].attributes["requesting-user-name"], [
          "alice",
        ]);
        assert.equal(r0.groups[1].tag, DelimiterTag.JobAttributes);
        assert.deepEqual(r0.groups[1].attributes["copies"], [3]);
        assert.deepEqual(r0.groups[1].attributes["sides"], [
          "two-sided-long-edge",
        ]);
        assert.deepEqual(r0.groups[1].attributes["page-ranges"], [
          { min: 1, max: 2 },
        ]);
        assert.deepEqual(r0.data, PDF_BYTES);

        // 2. Non-PDF bytes default to application/octet-stream and omit empty JobAttributes group
        const rawBytes = new TextEncoder().encode("Hello plain printer\n");
        await printer.print(rawBytes);
        const r1 = requests[1];
        assert.deepEqual(r1.groups[0].attributes["document-format"], [
          "application/octet-stream",
        ]);
        assert.equal(r1.groups.length, 1);
        assert.deepEqual(r1.data, rawBytes);

        // 3. Explicit documentFormat overrides magic byte sniffing
        await printer.print(rawBytes, { documentFormat: "text/plain" });
        assert.deepEqual(requests[2].groups[0].attributes["document-format"], [
          "text/plain",
        ]);

        // 4. ArrayBuffer input works directly
        const ab = PDF_BYTES.slice().buffer;
        await printer.print(ab, { jobName: "from-ab.pdf" });
        assert.deepEqual(requests[3].groups[0].attributes["document-format"], [
          "application/pdf",
        ]);
        assert.deepEqual(requests[3].data, PDF_BYTES);
      },
    );
  });

  it("validate (Validate-Job) sends job attributes without document payload and decodes result", async () => {
    const requests = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        const jobAttrs = getGroups(decoded, DelimiterTag.JobAttributes)[0];
        if (jobAttrs?.["sides"]?.[0] === "invalid-side") {
          sendIpp(res, {
            requestId: decoded.requestId,
            statusCode: StatusCode.ClientErrorAttributesOrValuesNotSupported,
            groups: [
              okOpGroup("unsupported sides value"),
              {
                tag: DelimiterTag.UnsupportedAttributes,
                attributes: { sides: "invalid-side" },
              },
            ],
          });
          return;
        }
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup("valid")],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        const ok = await printer.validate({
          jobName: "check.pdf",
          documentFormat: "application/pdf",
          copies: 2,
          sides: "one-sided",
        });
        assert.equal(ok.statusCode, StatusCode.SuccessfulOk);
        assert.equal(ok.statusName, "successful-ok");
        assert.equal(ok.statusMessage, "valid");

        assert.equal(requests[0].operation, Operation.ValidateJob);
        assert.equal(requests[0].data.byteLength, 0);
        assert.deepEqual(requests[0].groups[0].attributes["document-format"], [
          "application/pdf",
        ]);
        assert.deepEqual(requests[0].groups[1].attributes["copies"], [2]);
        assert.deepEqual(requests[0].groups[1].attributes["sides"], [
          "one-sided",
        ]);

        await assert.rejects(
          () => printer.validate({ sides: "invalid-side" }),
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
            assert.equal(err.statusMessage, "unsupported sides value");
            return true;
          },
        );
      },
    );
  });

  it("jobs (Get-Jobs) sends default requested-attributes, which-jobs, and my-jobs and decodes multiple jobs", async () => {
    const requests = [];
    const storedJobs = [
      {
        "job-id": 1,
        "job-uri": "ipp://127.0.0.1/jobs/1",
        "job-name": "first.pdf",
        "job-state": JobState.Completed,
        "job-state-reasons": "job-completed-successfully",
        "job-state-message": "Completed",
      },
      {
        "job-id": 2,
        "job-uri": "ipp://127.0.0.1/jobs/2",
        "job-name": "second.pdf",
        "job-state": JobState.Processing,
        "job-state-reasons": "job-printing",
        "job-state-message": "Printing page 1",
      },
    ];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        const requested = decoded.groups[0].attributes["requested-attributes"];
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            ...storedJobs.map((job) => ({
              tag: DelimiterTag.JobAttributes,
              attributes: filterJobAttributes(job, requested),
            })),
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`, {
          requestingUserName: "bob",
        });
        const list = await printer.jobs({
          whichJobs: "completed",
          myJobs: true,
          limit: 5,
        });

        assert.equal(requests[0].operation, Operation.GetJobs);
        const op = requests[0].groups[0].attributes;
        assert.deepEqual(op["requested-attributes"], [
          "job-id",
          "job-uri",
          "job-name",
          "job-state",
          "job-state-reasons",
          "job-state-message",
        ]);
        assert.deepEqual(op["which-jobs"], ["completed"]);
        assert.deepEqual(op["my-jobs"], [true]);
        assert.deepEqual(op["limit"], [5]);
        assert.deepEqual(op["requesting-user-name"], ["bob"]);

        assert.equal(Array.isArray(list), true);
        assert.equal(list.length, 2);
        assert.equal(list[0].id, 1);
        assert.equal(list[0].uri, "ipp://127.0.0.1/jobs/1");
        assert.equal(list[0].name, "first.pdf");
        assert.equal(list[0].state, JobState.Completed);
        assert.equal(list[0].stateName, "completed");
        assert.equal(list[0].stateMessage, "Completed");
        assert.equal(list[1].id, 2);
        assert.equal(list[1].name, "second.pdf");
        assert.equal(list[1].state, JobState.Processing);
        assert.equal(list[1].stateName, "processing");
        assert.equal(list[1].stateMessage, "Printing page 1");

        // Explicit requestedAttributes overrides the default list
        const custom = await printer.jobs({
          requestedAttributes: ["job-id", "job-state"],
        });
        assert.deepEqual(
          requests[1].groups[0].attributes["requested-attributes"],
          ["job-id", "job-state"],
        );
        assert.equal(custom[0].id, 1);
        assert.equal(custom[0].state, JobState.Completed);
        assert.equal(custom[0].name, undefined);
      },
    );
  });

  it("Get-Jobs returns [] for no jobs and a 1-element array for one job", async () => {
    let mode = "empty";
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        const requested = decoded.groups[0].attributes["requested-attributes"];
        const groups = [okOpGroup()];
        if (mode === "one") {
          groups.push({
            tag: DelimiterTag.JobAttributes,
            attributes: filterJobAttributes(
              {
                "job-id": 77,
                "job-uri": "ipp://127.0.0.1/jobs/77",
                "job-name": "solo.pdf",
                "job-state": JobState.Pending,
                "job-state-reasons": "none",
                "job-state-message": "Queued",
              },
              requested,
            ),
          });
        }
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups,
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        mode = "empty";
        const empty = await printer.jobs();
        assert.equal(Array.isArray(empty), true);
        assert.deepEqual(empty, []);

        mode = "one";
        const single = await printer.jobs();
        assert.equal(Array.isArray(single), true);
        assert.equal(single.length, 1);
        assert.equal(single[0].id, 77);
        assert.equal(single[0].name, "solo.pdf");
        assert.equal(single[0].state, JobState.Pending);
        assert.equal(single[0].stateMessage, "Queued");
      },
    );
  });

  it("job (Get-Job-Attributes) fetches by job-id and by job-uri", async () => {
    const requests = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "job-id": 42,
                "job-uri": "ipp://127.0.0.1/jobs/42",
                "job-name": "quarterly.pdf",
                "job-state": JobState.Completed,
                "job-state-reasons": "job-completed-successfully",
                "job-impressions-completed": 4,
              },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        const info = await printer.job(42, [
          "job-state",
          "job-impressions-completed",
        ]);

        assert.equal(requests[0].operation, Operation.GetJobAttributes);
        assert.deepEqual(requests[0].groups[0].attributes["printer-uri"], [
          `ipp://127.0.0.1:${port}/ipp/print`,
        ]);
        assert.deepEqual(requests[0].groups[0].attributes["job-id"], [42]);
        assert.deepEqual(
          requests[0].groups[0].attributes["requested-attributes"],
          ["job-state", "job-impressions-completed"],
        );
        assert.equal(info.id, 42);
        assert.equal(info.name, "quarterly.pdf");
        assert.equal(info.state, JobState.Completed);
        assert.equal(info.stateName, "completed");
        assert.deepEqual(info.attributes["job-impressions-completed"], [4]);

        await printer.job(`ipp://127.0.0.1:${port}/jobs/42`);
        assert.deepEqual(requests[1].groups[0].attributes["job-uri"], [
          `ipp://127.0.0.1:${port}/jobs/42`,
        ]);
        assert.equal(requests[1].groups[0].attributes["job-id"], undefined);
      },
    );
  });

  it("cancel (Cancel-Job) sends job-id and optional message", async () => {
    const requests = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup("job canceled")],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        const canceled = await printer.cancel(42, {
          message: "wrong paper tray",
          requestingUserName: "carol",
        });

        assert.equal(requests[0].operation, Operation.CancelJob);
        const op = requests[0].groups[0].attributes;
        assert.deepEqual(op["printer-uri"], [
          `ipp://127.0.0.1:${port}/ipp/print`,
        ]);
        assert.deepEqual(op["job-id"], [42]);
        assert.deepEqual(op["message"], ["wrong paper tray"]);
        assert.deepEqual(op["requesting-user-name"], ["carol"]);
        assert.equal(canceled.statusCode, StatusCode.SuccessfulOk);
        assert.equal(canceled.statusName, "successful-ok");
        assert.equal(canceled.statusMessage, "job canceled");
      },
    );
  });

  it("execute raw escape hatch runs Create-Job, Send-Document, and CUPS-Get-Printers", async () => {
    const requests = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        if (decoded.operation === Operation.CreateJob) {
          sendIpp(res, {
            requestId: decoded.requestId,
            statusCode: StatusCode.SuccessfulOk,
            groups: [
              okOpGroup(),
              {
                tag: DelimiterTag.JobAttributes,
                attributes: { "job-id": 500, "job-state": JobState.PendingHeld },
              },
            ],
          });
          return;
        }
        if (decoded.operation === Operation.SendDocument) {
          sendIpp(res, {
            requestId: decoded.requestId,
            statusCode: StatusCode.SuccessfulOk,
            groups: [
              okOpGroup(),
              {
                tag: DelimiterTag.JobAttributes,
                attributes: { "job-id": 500, "job-state": JobState.Pending },
              },
            ],
          });
          return;
        }
        if (decoded.operation === Operation.CupsGetPrinters) {
          sendIpp(res, {
            requestId: decoded.requestId,
            statusCode: StatusCode.SuccessfulOk,
            groups: [
              okOpGroup(),
              {
                tag: DelimiterTag.PrinterAttributes,
                attributes: { "printer-name": "laser-1" },
              },
              {
                tag: DelimiterTag.PrinterAttributes,
                attributes: { "printer-name": "label-2" },
              },
            ],
          });
          return;
        }
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.ServerErrorOperationNotSupported,
          groups: [okOpGroup("unsupported")],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        // Create-Job without manually specifying attributes-charset / natural-language
        const created = await printer.execute(Operation.CreateJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: {
              "printer-uri": printer.uri,
              "job-name": "two-step.pdf",
            },
          },
        ]);
        const jobId = getGroups(created, DelimiterTag.JobAttributes)[0][
          "job-id"
        ][0];
        assert.equal(jobId, 500);
        assert.deepEqual(
          Object.keys(requests[0].groups[0].attributes).slice(0, 3),
          ["attributes-charset", "attributes-natural-language", "printer-uri"],
        );

        // Send-Document with binary payload
        const sent = await printer.execute(
          Operation.SendDocument,
          [
            {
              tag: DelimiterTag.OperationAttributes,
              attributes: {
                "printer-uri": printer.uri,
                "job-id": jobId,
                "document-format": "application/pdf",
                "last-document": true,
              },
            },
          ],
          PDF_BYTES,
        );
        assert.equal(sent.statusCode, StatusCode.SuccessfulOk);
        assert.deepEqual(requests[1].data, PDF_BYTES);

        // CUPS-Get-Printers with empty groups (auto-populates OperationAttributes without injecting printer-uri)
        const cups = await printer.execute(Operation.CupsGetPrinters, []);
        assert.equal(requests[2].operation, Operation.CupsGetPrinters);
        assert.equal(requests[2].groups[0].attributes["printer-uri"], undefined);
        const printers = getGroups(cups, DelimiterTag.PrinterAttributes).map(
          (g) => g["printer-name"][0],
        );
        assert.deepEqual(printers, ["laser-1", "label-2"]);
      },
    );
  });

  it("execute always orders attributes-charset first and attributes-natural-language second", async () => {
    const requests = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup()],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        // 1. Charset only -> charset, default natural-language, then rest
        await printer.execute(Operation.CreateJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: {
              "attributes-charset": "us-ascii",
              "printer-uri": printer.uri,
              "job-name": "charset-only",
            },
          },
        ]);
        assert.deepEqual(Object.keys(requests[0].groups[0].attributes), [
          "attributes-charset",
          "attributes-natural-language",
          "printer-uri",
          "job-name",
        ]);
        assert.deepEqual(
          requests[0].groups[0].attributes["attributes-charset"],
          ["us-ascii"],
        );
        assert.deepEqual(
          requests[0].groups[0].attributes["attributes-natural-language"],
          ["en-us"],
        );

        // 2. Language only -> default charset, caller natural-language, then rest
        await printer.execute(Operation.CreateJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: {
              "printer-uri": printer.uri,
              "attributes-natural-language": "fr-fr",
              "job-name": "lang-only",
            },
          },
        ]);
        assert.deepEqual(Object.keys(requests[1].groups[0].attributes), [
          "attributes-charset",
          "attributes-natural-language",
          "printer-uri",
          "job-name",
        ]);
        assert.deepEqual(
          requests[1].groups[0].attributes["attributes-charset"],
          ["utf-8"],
        );
        assert.deepEqual(
          requests[1].groups[0].attributes["attributes-natural-language"],
          ["fr-fr"],
        );

        // 3. Both given in wrong order -> reordered to charset, natural-language, then rest
        await printer.execute(Operation.CreateJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: {
              "printer-uri": printer.uri,
              "attributes-natural-language": "de-de",
              "job-name": "reversed",
              "attributes-charset": "us-ascii",
            },
          },
        ]);
        assert.deepEqual(Object.keys(requests[2].groups[0].attributes), [
          "attributes-charset",
          "attributes-natural-language",
          "printer-uri",
          "job-name",
        ]);
        assert.deepEqual(
          requests[2].groups[0].attributes["attributes-charset"],
          ["us-ascii"],
        );
        assert.deepEqual(
          requests[2].groups[0].attributes["attributes-natural-language"],
          ["de-de"],
        );
      },
    );
  });

  it("accepts Blob and multi-chunk ReadableStream as print data", async () => {
    const received = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        // A stream is preceded by Validate-Job; only the print jobs count here.
        if (decoded.operation === Operation.PrintJob) received.push(decoded);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: { "job-id": received.length, "job-state": JobState.Pending },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        // Blob with PDF magic bytes
        const blob = new Blob([PDF_BYTES]);
        const blobResult = await printer.print(blob, { jobName: "blob.pdf" });
        assert.equal(blobResult.id, 1);
        assert.deepEqual(received[0].groups[0].attributes["document-format"], [
          "application/pdf",
        ]);
        assert.deepEqual(received[0].data, PDF_BYTES);

        // Multi-chunk ReadableStream split right through the "%PDF-" header
        const chunks = [
          PDF_BYTES.subarray(0, 2),
          PDF_BYTES.subarray(2, 7),
          new Uint8Array(0),
          PDF_BYTES.subarray(7),
        ];
        const stream = new ReadableStream({
          start(controller) {
            for (const c of chunks) controller.enqueue(c);
            controller.close();
          },
        });
        const streamResult = await printer.print(stream, {
          jobName: "stream.pdf",
        });
        assert.equal(streamResult.id, 2);
        assert.deepEqual(received[1].groups[0].attributes["document-format"], [
          "application/pdf",
        ]);
        assert.deepEqual(received[1].data, PDF_BYTES);

        // Non-PDF ReadableStream falls back to application/octet-stream
        const rawText = new TextEncoder().encode("raw label commands");
        const rawStream = new ReadableStream({
          start(controller) {
            controller.enqueue(rawText.subarray(0, 5));
            controller.enqueue(rawText.subarray(5));
            controller.close();
          },
        });
        await printer.print(rawStream);
        assert.deepEqual(received[2].groups[0].attributes["document-format"], [
          "application/octet-stream",
        ]);
        assert.deepEqual(received[2].data, rawText);
      },
    );
  });
});

describe("Printer URL mapping, auth, headers, and transport", () => {
  it("extracts Basic Authorization header from user:pass@ and strips credentials from fetch URL and printer-uri", async () => {
    const seen = [];
    await withMockServer(
      (req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        seen.push({
          authorization: req.headers["authorization"],
          printerUri: decoded.groups[0].attributes["printer-uri"][0],
        });
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup(), { tag: DelimiterTag.PrinterAttributes, attributes: {} }],
        });
      },
      async ({ port }) => {
        // Percent-encoded '@' and UTF-8 password
        const printer = new Printer(
          `ipp://admin:p%40ss%C3%A9@127.0.0.1:${port}/ipp/print`,
        );
        assert.equal(printer.url, `http://127.0.0.1:${port}/ipp/print`);
        assert.equal(printer.uri, `ipp://127.0.0.1:${port}/ipp/print`);
        assert.equal(printer.url.includes("admin"), false);
        assert.equal(printer.uri.includes("admin"), false);

        await printer.attributes();
        // UTF-8 bytes of "admin:p@ssé" encoded with RFC 4648 base64
        const utf8 = new TextEncoder().encode("admin:p@ssé");
        const expectedB64 = btoa(String.fromCharCode(...utf8));
        assert.equal(seen[0].authorization, `Basic ${expectedB64}`);
        assert.equal(seen[0].printerUri, `ipp://127.0.0.1:${port}/ipp/print`);
      },
    );
  });

  it("passes custom headers through as-is and lets explicit Authorization override URL credentials", async () => {
    const seenHeaders = [];
    await withMockServer(
      (req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        seenHeaders.push(req.headers);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup(), { tag: DelimiterTag.PrinterAttributes, attributes: {} }],
        });
      },
      async ({ port }) => {
        // Plain object headers + override URL Basic auth
        const p1 = new Printer(`ipp://user:pass@127.0.0.1:${port}/ipp/print`, {
          headers: {
            Authorization: "Bearer custom-token",
            "X-Printer-Tenant": "acme",
          },
        });
        await p1.attributes();
        assert.equal(seenHeaders[0]["authorization"], "Bearer custom-token");
        assert.equal(seenHeaders[0]["x-printer-tenant"], "acme");
        assert.equal(seenHeaders[0]["content-type"], "application/ipp");

        // Headers instance and tuple iterable headers
        const p2 = new Printer(`http://127.0.0.1:${port}/ipp/print`, {
          headers: new Headers({ "X-From-Headers": "yes" }),
        });
        await p2.attributes(undefined, {
          headers: [["X-Per-Call", "override"]],
        });
        assert.equal(seenHeaders[1]["x-from-headers"], "yes");
        assert.equal(seenHeaders[1]["x-per-call"], "override");
      },
    );
  });

  it("preserves ipps:// scheme in printer-uri and maps ipp/ipps/http/https URLs accurately", async () => {
    // URL mapping assertions
    const pIpp = new Printer("ipp://192.168.1.10/ipp/print");
    assert.equal(pIpp.url, "http://192.168.1.10:631/ipp/print");
    assert.equal(pIpp.uri, "ipp://192.168.1.10/ipp/print");

    const pIppPort80 = new Printer("ipp://192.168.1.10:80/ipp/print");
    assert.equal(pIppPort80.url, "http://192.168.1.10/ipp/print");
    assert.equal(pIppPort80.uri, "ipp://192.168.1.10:80/ipp/print");

    const pIpps = new Printer("ipps://printer.local/ipp/print");
    assert.equal(pIpps.url, "https://printer.local:631/ipp/print");
    assert.equal(pIpps.uri, "ipps://printer.local/ipp/print");

    const pIppsPort443 = new Printer("ipps://printer.local:443/ipp/print");
    assert.equal(pIppsPort443.url, "https://printer.local/ipp/print");
    assert.equal(pIppsPort443.uri, "ipps://printer.local:443/ipp/print");

    const pHttp = new Printer("http://192.168.1.10/ipp/print");
    assert.equal(pHttp.url, "http://192.168.1.10/ipp/print");
    assert.equal(pHttp.uri, "http://192.168.1.10/ipp/print");

    const pHttps = new Printer("https://printer.local/ipp/print");
    assert.equal(pHttps.url, "https://printer.local/ipp/print");
    assert.equal(pHttps.uri, "https://printer.local/ipp/print");

    const pIpv6 = new Printer("ipps://[::1]/ipp/print");
    assert.equal(pIpv6.url, "https://[::1]:631/ipp/print");
    assert.equal(pIpv6.uri, "ipps://[::1]/ipp/print");

    assert.throws(() => new Printer("ftp://printer.local/ipp/print"), TypeError);

    // Custom fetch simulates self-signed ipps printer and verifies wire printer-uri + fetch URL
    let capturedUrl;
    let capturedReq;
    const ippsPrinter = new Printer("ipps://printer.local/ipp/print", {
      fetch: async (url, init) => {
        capturedUrl = url;
        capturedReq = decodeRequest(init.body);
        const wire = encodeResponse({
          requestId: capturedReq.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.PrinterAttributes,
              attributes: { "printer-state": PrinterState.Idle },
            },
          ],
        });
        return new Response(wire, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        });
      },
    });

    const attrs = await ippsPrinter.attributes();
    assert.equal(capturedUrl, "https://printer.local:631/ipp/print");
    assert.deepEqual(capturedReq.groups[0].attributes["printer-uri"], [
      "ipps://printer.local/ipp/print",
    ]);
    assert.equal(attrs.state, PrinterState.Idle);
  });

  it("increments request-id across requests and sends Content-Type application/ipp", async () => {
    const requestIds = [];
    const contentTypes = [];
    await withMockServer(
      (req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requestIds.push(decoded.requestId);
        contentTypes.push(req.headers["content-type"]);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup(), { tag: DelimiterTag.PrinterAttributes, attributes: {} }],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        await printer.attributes();
        await printer.attributes();
        await printer.jobs();
        assert.deepEqual(requestIds, [1, 2, 3]);
        assert.deepEqual(contentTypes, [
          "application/ipp",
          "application/ipp",
          "application/ipp",
        ]);
      },
    );
  });

  it("re-POSTs 301/302/307/308 redirects with the full body and stops redirect loops at 3", async () => {
    const hits = [];
    await withMockServer(
      (req, res, rawBody) => {
        hits.push({ method: req.method, url: req.url, byteLength: rawBody.byteLength });
        if (req.url === "/old-301") {
          res.writeHead(301, { Location: "/hop-302" });
          res.end();
          return;
        }
        if (req.url === "/hop-302") {
          res.writeHead(302, { Location: "/hop-307" });
          res.end();
          return;
        }
        if (req.url === "/hop-307") {
          res.writeHead(307, { Location: "/final-print" });
          res.end();
          return;
        }
        if (req.url === "/hop-308") {
          res.writeHead(308, { Location: "/final-print" });
          res.end();
          return;
        }
        if (req.url === "/missing-loc") {
          res.writeHead(302);
          res.end();
          return;
        }
        if (req.url === "/final-print") {
          const decoded = decodeRequest(rawBody);
          sendIpp(res, {
            requestId: decoded.requestId,
            statusCode: StatusCode.SuccessfulOk,
            groups: [
              okOpGroup(),
              {
                tag: DelimiterTag.JobAttributes,
                attributes: {
                  "job-id": 88,
                  "job-state": JobState.Pending,
                  "job-name": decoded.groups[0].attributes["job-name"][0],
                },
              },
            ],
            data: decoded.data,
          });
          return;
        }
        if (req.url === "/loop") {
          res.writeHead(301, { Location: "/loop" });
          res.end();
          return;
        }
        res.writeHead(404);
        res.end();
      },
      async ({ port }) => {
        // Exactly 3 redirects (301 -> 302 -> 307 -> 200) succeeds as POST every time
        const printer = new Printer(`ipp://127.0.0.1:${port}/old-301`);
        const printed = await printer.print(PDF_BYTES, {
          jobName: "redirected.pdf",
        });
        assert.equal(printed.id, 88);
        assert.equal(printed.name, "redirected.pdf");
        assert.deepEqual(printed.response.data, PDF_BYTES);
        assert.deepEqual(
          hits.map((h) => [h.method, h.url]),
          [
            ["POST", "/old-301"],
            ["POST", "/hop-302"],
            ["POST", "/hop-307"],
            ["POST", "/final-print"],
          ],
        );
        assert.ok(hits.every((h) => h.byteLength > PDF_BYTES.byteLength));

        // Infinite redirect loop stops after 3 re-POSTs (4 total attempts)
        hits.length = 0;
        const looper = new Printer(`ipp://127.0.0.1:${port}/loop`);
        await assert.rejects(
          () => looper.attributes(),
          (err) => {
            assert.ok(err instanceof IppHttpError);
            assert.equal(err.status, 301);
            assert.match(err.message, /Too many redirects/i);
            return true;
          },
        );
        assert.equal(hits.length, 4);
        assert.ok(hits.every((h) => h.method === "POST"));

        // 308 redirect also re-POSTs
        hits.length = 0;
        const p308 = new Printer(`ipp://127.0.0.1:${port}/hop-308`);
        const res308 = await p308.print(PDF_BYTES, { jobName: "r308.pdf" });
        assert.equal(res308.id, 88);
        assert.deepEqual(
          hits.map((h) => [h.method, h.url]),
          [
            ["POST", "/hop-308"],
            ["POST", "/final-print"],
          ],
        );

        // Redirect missing Location throws IppHttpError
        const pNoLoc = new Printer(`ipp://127.0.0.1:${port}/missing-loc`);
        await assert.rejects(
          () => pNoLoc.attributes(),
          (err) => err instanceof IppHttpError && err.status === 302,
        );

        // Redirect credential handling: drop Authorization, Cookie, and Proxy-Authorization
        // on host change, port change, or https->http downgrade; keep on same-host http->https upgrade.
        async function runRedirectCase(startUrl, targetLocation) {
          const hops = [];
          const p = new Printer(startUrl, {
            headers: {
              Cookie: "session=secret",
              "Proxy-Authorization": "Basic cHJveHk6cHc=",
              "X-Keep": "yes",
            },
            fetch: async (url, init) => {
              hops.push({ url, headers: { ...init.headers } });
              if (hops.length === 1) {
                return new Response(null, {
                  status: 301,
                  headers: { Location: targetLocation },
                });
              }
              const reqDecoded = decodeRequest(init.body);
              return new Response(
                encodeResponse({
                  requestId: reqDecoded.requestId,
                  statusCode: StatusCode.SuccessfulOk,
                  groups: [
                    okOpGroup(),
                    { tag: DelimiterTag.PrinterAttributes, attributes: {} },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/ipp" } },
              );
            },
          });
          await p.attributes();
          return hops;
        }

        // Cross-host redirect strips all sensitive headers
        const crossHostHops = await runRedirectCase(
          "ipp://user:pass@printer-a.local/ipp/print",
          "https://printer-b.local:631/ipp/print",
        );
        assert.equal(crossHostHops.length, 2);
        assert.ok(crossHostHops[0].headers["Authorization"]?.startsWith("Basic "));
        assert.equal(crossHostHops[0].headers["Cookie"], "session=secret");
        assert.equal(
          crossHostHops[0].headers["Proxy-Authorization"],
          "Basic cHJveHk6cHc=",
        );
        assert.equal(crossHostHops[1].headers["Authorization"], undefined);
        assert.equal(crossHostHops[1].headers["Cookie"], undefined);
        assert.equal(crossHostHops[1].headers["Proxy-Authorization"], undefined);
        assert.equal(crossHostHops[1].headers["X-Keep"], "yes");

        // Downgrading https -> http (same port and different port) strips all sensitive headers
        for (const downgradeTarget of [
          "http://printer.local:631/ipp/print",
          "http://printer.local:8080/ipp/print",
        ]) {
          const hops = await runRedirectCase(
            "ipps://user:pass@printer.local/ipp/print",
            downgradeTarget,
          );
          assert.equal(hops.length, 2);
          assert.ok(hops[0].headers["Authorization"]?.startsWith("Basic "));
          assert.equal(hops[1].headers["Authorization"], undefined);
          assert.equal(hops[1].headers["Cookie"], undefined);
          assert.equal(hops[1].headers["Proxy-Authorization"], undefined);
          assert.equal(hops[1].headers["X-Keep"], "yes");
        }

        // Same-host port change strips all sensitive headers (http and https)
        for (const [fromUrl, toUrl] of [
          [
            "ipp://user:pass@printer.local/ipp/print",
            "http://printer.local:8080/ipp/print",
          ],
          [
            "ipps://user:pass@printer.local/ipp/print",
            "https://printer.local:8443/ipp/print",
          ],
          [
            "ipp://user:pass@printer.local/ipp/print",
            "https://printer.local:8443/ipp/print",
          ],
        ]) {
          const hops = await runRedirectCase(fromUrl, toUrl);
          assert.equal(hops.length, 2);
          assert.equal(hops[1].headers["Authorization"], undefined);
          assert.equal(hops[1].headers["Cookie"], undefined);
          assert.equal(hops[1].headers["Proxy-Authorization"], undefined);
          assert.equal(hops[1].headers["X-Keep"], "yes");
        }

        // Same-host http -> https upgrade keeps sensitive headers (same port 631 and default 80 -> 443)
        for (const [fromUrl, toUrl] of [
          [
            "ipp://user:pass@printer.local/ipp/print",
            "https://printer.local:631/ipp/print",
          ],
          [
            "http://user:pass@printer.local/ipp/print",
            "https://printer.local/ipp/print",
          ],
        ]) {
          const hops = await runRedirectCase(fromUrl, toUrl);
          assert.equal(hops.length, 2);
          assert.ok(hops[1].headers["Authorization"]?.startsWith("Basic "));
          assert.equal(hops[1].headers["Cookie"], "session=secret");
          assert.equal(
            hops[1].headers["Proxy-Authorization"],
            "Basic cHJveHk6cHc=",
          );
          assert.equal(hops[1].headers["X-Keep"], "yes");
        }
      },
    );
  });

  it("retries once at IPP 1.1 on server-error-version-not-supported and remembers 1.1 on success", async () => {
    const versionsSeen = [];
    let rejectAllVersions = false;

    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        versionsSeen.push(`${decoded.version.major}.${decoded.version.minor}`);
        if (
          rejectAllVersions ||
          decoded.version.major > 1 ||
          decoded.version.minor > 1
        ) {
          sendIpp(res, {
            version: { major: 1, minor: 1 },
            requestId: decoded.requestId,
            statusCode: StatusCode.ServerErrorVersionNotSupported,
            groups: [okOpGroup("version not supported")],
          });
          return;
        }
        sendIpp(res, {
          version: { major: 1, minor: 1 },
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.PrinterAttributes,
              attributes: { "printer-state": PrinterState.Idle },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        assert.deepEqual(printer.version, { major: 2, minor: 0 });

        const attrs = await printer.attributes();
        assert.equal(attrs.state, PrinterState.Idle);
        assert.deepEqual(versionsSeen, ["2.0", "1.1"]);
        assert.deepEqual(printer.version, { major: 1, minor: 1 });

        // Subsequent request reuses 1.1 directly without another 2.0 probe
        await printer.attributes();
        assert.deepEqual(versionsSeen, ["2.0", "1.1", "1.1"]);

        // If 1.1 also returns version-not-supported, throws IppError after a single retry
        versionsSeen.length = 0;
        rejectAllVersions = true;
        const strictPrinter = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        await assert.rejects(
          () => strictPrinter.attributes(),
          (err) => {
            assert.ok(err instanceof IppError);
            assert.equal(
              err.statusCode,
              StatusCode.ServerErrorVersionNotSupported,
            );
            assert.equal(err.statusName, "server-error-version-not-supported");
            return true;
          },
        );
        assert.deepEqual(versionsSeen, ["2.0", "1.1"]);
      },
    );
  });

  it("supports AbortSignal cancellation and optional timeout (with no fixed default)", async () => {
    const pendingTimers = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        const timer = setTimeout(() => {
          if (!res.writableEnded) {
            sendIpp(res, {
              requestId: decoded.requestId,
              statusCode: StatusCode.SuccessfulOk,
              groups: [
                okOpGroup(),
                {
                  tag: DelimiterTag.PrinterAttributes,
                  attributes: { "printer-state": PrinterState.Idle },
                },
              ],
            });
          }
        }, 250);
        pendingTimers.push(timer);
      },
      async ({ port }) => {
        try {
          // 1. Timeout triggers on slow server
          const timedPrinter = new Printer(
            `ipp://127.0.0.1:${port}/ipp/print`,
            { timeout: 40 },
          );
          await assert.rejects(
            () => timedPrinter.attributes(),
            (err) => {
              assert.ok(err instanceof Error);
              assert.equal(err.name, "TimeoutError");
              return true;
            },
          );

          // 2. AbortController cancels an in-flight request
          const controller = new AbortController();
          const abortPrinter = new Printer(
            `ipp://127.0.0.1:${port}/ipp/print`,
          );
          setTimeout(() => controller.abort(new Error("user canceled")), 30);
          await assert.rejects(
            () => abortPrinter.attributes(undefined, { signal: controller.signal }),
            (err) => {
              assert.equal(err.message, "user canceled");
              return true;
            },
          );

          // 3. Pre-aborted signal rejects immediately without network wait
          const preAborted = new AbortController();
          preAborted.abort();
          await assert.rejects(
            () => abortPrinter.attributes(undefined, { signal: preAborted.signal }),
            (err) => {
              assert.equal(err.name, "AbortError");
              return true;
            },
          );

          // 4. Slow ReadableStream honors timeout and cancels the reader
          let streamCanceled = false;
          const hangingStream = new ReadableStream({
            pull() {
              return new Promise(() => {});
            },
            cancel() {
              streamCanceled = true;
            },
          });
          await assert.rejects(
            () => timedPrinter.print(hangingStream, { timeout: 30 }),
            (err) => err.name === "TimeoutError",
          );
          assert.equal(streamCanceled, true);

          // 5. Without timeout, slow printer (250ms) succeeds cleanly
          const patientPrinter = new Printer(
            `ipp://127.0.0.1:${port}/ipp/print`,
          );
          const ok = await patientPrinter.attributes();
          assert.equal(ok.state, PrinterState.Idle);
        } finally {
          for (const t of pendingTimers) clearTimeout(t);
        }
      },
    );
  });

  it("throws IppError for non-successful IPP status and IppHttpError for HTTP errors", async () => {
    await withMockServer(
      (req, res, rawBody) => {
        if (req.url === "/http-401") {
          res.writeHead(401, "Unauthorized", { "Content-Type": "text/plain" });
          res.end("auth required");
          return;
        }
        if (req.url === "/http-503") {
          res.writeHead(503, "Service Unavailable");
          res.end();
          return;
        }
        const decoded = decodeRequest(rawBody);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.ClientErrorNotFound,
          groups: [okOpGroup("job 999 not found")],
        });
      },
      async ({ port }) => {
        const ippErrPrinter = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        await assert.rejects(
          () => ippErrPrinter.job(999),
          (err) => {
            assert.ok(err instanceof IppError);
            assert.equal(err.statusCode, StatusCode.ClientErrorNotFound);
            assert.equal(err.statusName, "client-error-not-found");
            assert.equal(err.statusMessage, "job 999 not found");
            assert.match(err.message, /client-error-not-found/);
            return true;
          },
        );

        const http401 = new Printer(`ipp://127.0.0.1:${port}/http-401`);
        await assert.rejects(
          () => http401.attributes(),
          (err) => {
            assert.ok(err instanceof IppHttpError);
            assert.equal(err.status, 401);
            assert.match(err.message, /401/);
            return true;
          },
        );

        const http503 = new Printer(`ipp://127.0.0.1:${port}/http-503`);
        await assert.rejects(
          () => http503.attributes(),
          (err) => {
            assert.ok(err instanceof IppHttpError);
            assert.equal(err.status, 503);
            return true;
          },
        );
      },
    );
  });

  it("throws IppDecodeError on a garbage or truncated HTTP 200 response without crashing", async () => {
    let payload = new TextEncoder().encode(
      "<html><body>Not an IPP printer</body></html>",
    );
    await withMockServer(
      (_req, res) => {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(payload);
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        await assert.rejects(
          () => printer.attributes(),
          (err) => {
            assert.ok(err instanceof IppDecodeError);
            assert.equal(typeof err.offset, "number");
            return true;
          },
        );

        // Truncated IPP header
        payload = Uint8Array.from([2, 0, 0, 0, 0]);
        await assert.rejects(
          () => printer.attributes(),
          (err) => {
            assert.ok(err instanceof IppDecodeError);
            assert.equal(err.offset, 5);
            return true;
          },
        );

        // Empty body
        payload = new Uint8Array(0);
        await assert.rejects(
          () => printer.attributes(),
          (err) => {
            assert.ok(err instanceof IppDecodeError);
            assert.equal(err.offset, 0);
            return true;
          },
        );
      },
    );
  });

  it("throws a clear error on opaque redirect responses (status 0 or type opaqueredirect)", async () => {
    for (const fakeRes of [
      {
        ok: false,
        status: 0,
        statusText: "",
        type: "opaqueredirect",
        headers: { get: () => null },
        arrayBuffer: async () => new ArrayBuffer(0),
      },
      {
        ok: false,
        status: 0,
        statusText: "",
        headers: { get: () => null },
        arrayBuffer: async () => new ArrayBuffer(0),
      },
    ]) {
      const printer = new Printer("ipp://printer.local/ipp/print", {
        fetch: async () => fakeRes,
      });
      await assert.rejects(
        () => printer.attributes(),
        (err) => {
          assert.ok(err instanceof IppHttpError);
          assert.equal(err.status, 0);
          assert.match(err.message, /redirect not followable in this runtime/i);
          return true;
        },
      );
    }
  });

  it("routes a custom duck-typed IppAbortSignal through an internal AbortController for native fetch", async () => {
    const pendingTimers = [];
    let delayMs = 0;

    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        const send = () => {
          if (!res.writableEnded) {
            sendIpp(res, {
              requestId: decoded.requestId,
              statusCode: StatusCode.SuccessfulOk,
              groups: [
                okOpGroup(),
                {
                  tag: DelimiterTag.PrinterAttributes,
                  attributes: { "printer-state": PrinterState.Idle },
                },
              ],
            });
          }
        };
        if (delayMs > 0) {
          pendingTimers.push(setTimeout(send, delayMs));
        } else {
          send();
        }
      },
      async ({ port }) => {
        const createCustomSignal = () => {
          const listeners = new Set();
          return {
            aborted: false,
            reason: undefined,
            addEventListener(_type, listener) {
              listeners.add(listener);
            },
            removeEventListener(_type, listener) {
              listeners.delete(listener);
            },
            trigger(reason) {
              this.aborted = true;
              this.reason = reason;
              for (const fn of [...listeners]) fn();
            },
          };
        };

        try {
          const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

          // Non-aborted custom signal succeeds against real native fetch (without timeout)
          delayMs = 0;
          const okSig = createCustomSignal();
          const attrs = await printer.attributes(undefined, { signal: okSig });
          assert.equal(attrs.state, PrinterState.Idle);

          // Aborting the custom signal cancels the in-flight native fetch
          delayMs = 250;
          const abortSig = createCustomSignal();
          setTimeout(() => abortSig.trigger(new Error("custom abort")), 25);
          await assert.rejects(
            () => printer.attributes(undefined, { signal: abortSig }),
            (err) => err.message === "custom abort",
          );
        } finally {
          for (const t of pendingTimers) clearTimeout(t);
        }
      },
    );
  });

  it("job and cancel treat all-digit strings as job-id and reject non-URI strings with TypeError", async () => {
    const requests = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "job-id": 42,
                "job-state": JobState.Pending,
              },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        const j = await printer.job("42");
        assert.equal(j.id, 42);
        assert.deepEqual(requests[0].groups[0].attributes["job-id"], [42]);
        assert.deepEqual(requests[0].groups[0].attributes["printer-uri"], [
          printer.uri,
        ]);
        assert.equal(requests[0].groups[0].attributes["job-uri"], undefined);

        await printer.cancel("42");
        assert.deepEqual(requests[1].groups[0].attributes["job-id"], [42]);
        assert.deepEqual(requests[1].groups[0].attributes["printer-uri"], [
          printer.uri,
        ]);
        assert.equal(requests[1].groups[0].attributes["job-uri"], undefined);

        await assert.rejects(() => printer.job("0"), RangeError);
        await assert.rejects(() => printer.cancel("0"), RangeError);
        await assert.rejects(() => printer.job("not-a-uri"), TypeError);
        await assert.rejects(() => printer.cancel("/jobs/42"), TypeError);
        await assert.rejects(() => printer.job(""), TypeError);
      },
    );
  });

  it("throws IppDecodeError when response request-id differs from the sent request-id", async () => {
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        sendIpp(res, {
          requestId: decoded.requestId + 1,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            { tag: DelimiterTag.PrinterAttributes, attributes: {} },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        await assert.rejects(
          () => printer.attributes(),
          (err) => {
            assert.ok(err instanceof IppDecodeError);
            assert.equal(err.offset, 4);
            assert.match(err.message, /request-id/i);
            return true;
          },
        );
      },
    );
  });

  it("switches to IPP 1.1 when the 1.1 fallback response returns a non-0x0503 error", async () => {
    const versionsSeen = [];
    let callCount = 0;

    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        versionsSeen.push(`${decoded.version.major}.${decoded.version.minor}`);
        callCount += 1;

        if (decoded.version.major > 1 || decoded.version.minor > 1) {
          sendIpp(res, {
            version: { major: 1, minor: 1 },
            requestId: decoded.requestId,
            statusCode: StatusCode.ServerErrorVersionNotSupported,
            groups: [okOpGroup("version not supported")],
          });
          return;
        }

        // First 1.1 reply returns a non-0x0503 IPP error; subsequent 1.1 calls succeed.
        if (callCount === 2) {
          sendIpp(res, {
            version: { major: 1, minor: 1 },
            requestId: decoded.requestId,
            statusCode: StatusCode.ClientErrorNotFound,
            groups: [okOpGroup("job not found")],
          });
          return;
        }

        sendIpp(res, {
          version: { major: 1, minor: 1 },
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.PrinterAttributes,
              attributes: { "printer-state": PrinterState.Idle },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        await assert.rejects(
          () => printer.job(999),
          (err) =>
            err instanceof IppError &&
            err.statusCode === StatusCode.ClientErrorNotFound,
        );
        assert.deepEqual(printer.version, { major: 1, minor: 1 });
        assert.deepEqual(versionsSeen, ["2.0", "1.1"]);

        // Next request goes straight to 1.1 without probing 2.0 again
        const attrs = await printer.attributes();
        assert.equal(attrs.state, PrinterState.Idle);
        assert.deepEqual(versionsSeen, ["2.0", "1.1", "1.1"]);
      },
    );
  });

  it("all six operations send attributes-charset, attributes-natural-language, and target URI first", async () => {
    const requests = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        requests.push(decoded);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.PrinterAttributes,
              attributes: { "printer-state": PrinterState.Idle },
            },
            {
              tag: DelimiterTag.JobAttributes,
              attributes: { "job-id": 1, "job-state": JobState.Pending },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);

        await printer.attributes(["printer-state"]);
        await printer.print(PDF_BYTES, { jobName: "doc.pdf" });
        await printer.validate({ documentFormat: "application/pdf" });
        await printer.jobs({ whichJobs: "not-completed" });
        await printer.job(1);
        await printer.job(`ipp://127.0.0.1:${port}/jobs/1`);
        await printer.cancel(1);
        await printer.cancel(`ipp://127.0.0.1:${port}/jobs/1`);

        const expectedTargets = [
          "printer-uri", // attributes
          "printer-uri", // print
          "printer-uri", // validate
          "printer-uri", // jobs
          "printer-uri", // job(id)
          "job-uri", // job(uri)
          "printer-uri", // cancel(id)
          "job-uri", // cancel(uri)
        ];
        assert.equal(requests.length, expectedTargets.length);
        for (let i = 0; i < expectedTargets.length; i++) {
          const keys = Object.keys(requests[i].groups[0].attributes);
          assert.deepEqual(keys.slice(0, 3), [
            "attributes-charset",
            "attributes-natural-language",
            expectedTargets[i],
          ]);
        }
      },
    );
  });

  it("overrides caller Content-Type headers to application/ipp", async () => {
    const seenContentTypes = [];
    await withMockServer(
      (req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        seenContentTypes.push(req.headers["content-type"]);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            { tag: DelimiterTag.PrinterAttributes, attributes: {} },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`, {
          headers: { "content-type": "text/plain" },
        });
        await printer.attributes();
        await printer.attributes(undefined, {
          headers: { "Content-Type": "application/json" },
        });
        assert.deepEqual(seenContentTypes, [
          "application/ipp",
          "application/ipp",
        ]);
      },
    );
  });

  it("dist/*.d.ts declares no ambient globals from src/globals.d.ts", () => {
    const distDir = fileURLToPath(new URL("../dist/", import.meta.url));
    const globalsPath = fileURLToPath(
      new URL("../src/globals.d.ts", import.meta.url),
    );
    const dtsFiles = fs
      .readdirSync(distDir)
      .filter((name) => name.endsWith(".d.ts"));
    assert.ok(dtsFiles.length > 0, "expected generated dist/*.d.ts files");

    const globalsSource = fs
      .readFileSync(globalsPath, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    const declaredNames = [
      ...new Set(
        [
          ...globalsSource.matchAll(
            /^\s*(?:declare\s+(?:var|let|const|function|class)|interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm,
          ),
        ].map((match) => match[1]),
      ),
    ];
    for (const expected of [
      "TextDecoderOptions",
      "TextDecodeOptions",
      "ReadableStreamReadResult",
      "ReadableStreamDefaultReader",
      "setTimeout",
      "clearTimeout",
    ]) {
      assert.ok(
        declaredNames.includes(expected),
        `expected src/globals.d.ts pattern to include ${expected}`,
      );
    }

    const forbidden = new RegExp(`\\b(${declaredNames.join("|")})\\b`, "g");

    for (const name of declaredNames) {
      assert.deepEqual(
        `export type Leak = ${name};`.match(forbidden),
        [name],
        `forbidden pattern must catch ${name}`,
      );
    }

    for (const file of dtsFiles) {
      const content = fs.readFileSync(path.join(distDir, file), "utf8");
      const withoutComments = content
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");
      // Exclude the property keys `readonly fetch?:` and `Request:` (looked up on
      // globalThis, so it needn't exist) while still checking the type
      // expression after the colon.
      const typeSurface = withoutComments.replace(
        /\b(?:readonly\s+)?(?:fetch|Request)\??\s*:/g,
        ":",
      );
      const matches = typeSurface.match(forbidden) ?? [];
      assert.deepEqual(
        matches,
        [],
        `${file} references globals declared only in src/globals.d.ts: ${matches.join(", ")}`,
      );
    }
  });

  it("rejects timeout values above 2^31 - 1 ms with a RangeError naming the limit", async () => {
    // Upper bound (0x7fffffff) is valid; anything above overflows setTimeout.
    const valid = new Printer("ipp://127.0.0.1:631/ipp/print", {
      timeout: 0x7fffffff,
    });
    assert.equal(valid.uri, "ipp://127.0.0.1:631/ipp/print");

    for (const badTimeout of [0x80000000, Number.MAX_SAFE_INTEGER]) {
      assert.throws(
        () => new Printer("ipp://127.0.0.1:631/ipp/print", { timeout: badTimeout }),
        (err) => {
          assert.ok(err instanceof RangeError);
          assert.match(err.message, /2147483647|2\^31\s*-\s*1|0x7fffffff/i);
          assert.match(err.message, /omit/i);
          return true;
        },
      );
    }

    const printer = new Printer("ipp://127.0.0.1:631/ipp/print", {
      fetch: async () => {
        throw new Error("should not reach fetch");
      },
    });
    await assert.rejects(
      () => printer.attributes({ timeout: 2 ** 31 }),
      (err) => {
        assert.ok(err instanceof RangeError);
        assert.match(err.message, /2147483647|2\^31\s*-\s*1|0x7fffffff/i);
        assert.match(err.message, /omit/i);
        return true;
      },
    );
  });

  it("strips userinfo credentials from job URIs in job() and cancel() and never echoes credentials on invalid URIs", async () => {
    const seenJobUris = [];
    await withMockServer(
      (_req, res, rawBody) => {
        const decoded = decodeRequest(rawBody);
        seenJobUris.push(decoded.groups[0].attributes["job-uri"]?.[0]);
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: {
                "job-id": 1,
                "job-state": JobState.Pending,
                "job-state-reasons": "none",
              },
            },
          ],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        await printer.job(`ipp://u:secret@127.0.0.1:${port}/jobs/1`);
        await printer.cancel(`ipp://u:secret@127.0.0.1:${port}/jobs/1`);
        assert.deepEqual(seenJobUris, [
          `ipp://127.0.0.1:${port}/jobs/1`,
          `ipp://127.0.0.1:${port}/jobs/1`,
        ]);
        for (const uri of seenJobUris) {
          assert.equal(uri.includes("secret"), false);
          assert.equal(uri.includes("u:"), false);
        }

        // Unparseable / malformed job URIs with credentials must not leak them in errors.
        for (const badCredUri of [
          "ipp://u:secret@",
          "ipp://u:secret@host:badport/jobs/1",
          "not a uri ipp://u:secret@host/jobs/1",
        ]) {
          await assert.rejects(
            () => printer.cancel(badCredUri),
            (err) => {
              assert.ok(err instanceof TypeError);
              assert.equal(err.message.includes("secret"), false);
              assert.equal(err.message.includes("u:"), false);
              return true;
            },
          );
          await assert.rejects(
            () => printer.job(badCredUri),
            (err) => {
              assert.ok(err instanceof TypeError);
              assert.equal(err.message.includes("secret"), false);
              assert.equal(err.message.includes("u:"), false);
              return true;
            },
          );
        }
      },
    );
  });

  it("passes an AbortSignal to injected fetch that aborts on timeout and caller abort", async () => {
    // 1. Timeout aborts the signal delivered to injected fetch
    let timeoutSignal;
    let timeoutSignalAbortedEvent = false;
    const timeoutPrinter = new Printer("ipp://printer.local/ipp/print", {
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          timeoutSignal = init?.signal;
          assert.ok(timeoutSignal !== undefined, "expected signal passed to fetch");
          assert.equal(timeoutSignal.aborted, false);
          timeoutSignal.addEventListener(
            "abort",
            () => {
              timeoutSignalAbortedEvent = true;
              reject(timeoutSignal.reason ?? new Error("aborted"));
            },
            { once: true },
          );
        }),
    });

    await assert.rejects(
      () => timeoutPrinter.attributes({ timeout: 30 }),
      (err) => err instanceof Error && err.name === "TimeoutError",
    );
    assert.equal(timeoutSignal.aborted, true);
    assert.equal(timeoutSignalAbortedEvent, true);

    // 2. Caller AbortController aborts the signal delivered to injected fetch
    let callerFetchSignal;
    let callerFetchAbortedEvent = false;
    const callerController = new AbortController();
    const abortPrinter = new Printer("ipp://printer.local/ipp/print", {
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          callerFetchSignal = init?.signal;
          assert.ok(
            callerFetchSignal !== undefined,
            "expected signal passed to fetch",
          );
          assert.equal(callerFetchSignal.aborted, false);
          callerFetchSignal.addEventListener(
            "abort",
            () => {
              callerFetchAbortedEvent = true;
              reject(callerFetchSignal.reason ?? new Error("aborted"));
            },
            { once: true },
          );
          queueMicrotask(() => callerController.abort(new Error("caller stop")));
        }),
    });

    await assert.rejects(
      () => abortPrinter.attributes({ signal: callerController.signal }),
      /caller stop/,
    );
    assert.equal(callerFetchSignal.aborted, true);
    assert.equal(callerFetchAbortedEvent, true);
  });

  it("job and cancel accept only ipp:, ipps:, http:, and https: job-uri schemes", async () => {
    const seenUris = [];
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async (_url, init) => {
        const decoded = decodeRequest(init.body);
        seenUris.push(decoded.groups[0].attributes["job-uri"]?.[0]);
        const wire = encodeResponse({
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.JobAttributes,
              attributes: { "job-id": 7, "job-state": JobState.Pending },
            },
          ],
        });
        return new Response(wire, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        });
      },
    });

    for (const bad of [
      "localhost:631",
      "urn:uuid:12345678-1234-1234-1234-1234567890ab",
      "ftp://printer.local/jobs/1",
      "mailto:printer@example.com",
      "ipp:jobs/1",
      "ipps:jobs/1",
      "ipp://",
    ]) {
      await assert.rejects(
        () => printer.job(bad),
        TypeError,
        `expected job(${JSON.stringify(bad)}) to reject with TypeError`,
      );
      await assert.rejects(
        () => printer.cancel(bad),
        TypeError,
        `expected cancel(${JSON.stringify(bad)}) to reject with TypeError`,
      );
    }
    assert.equal(seenUris.length, 0);

    const validUris = [
      "ipp://printer.local/jobs/1",
      "ipps://printer.local:631/jobs/2",
      "http://printer.local:631/jobs/3",
      "https://printer.local/jobs/4",
    ];
    for (const uri of validUris) {
      await printer.job(uri);
      await printer.cancel(uri);
    }
    assert.deepEqual(
      seenUris,
      validUris.flatMap((uri) => [uri, uri]),
    );
  });

  it("execute rejects an OperationAttributes group that is not first or appears more than once", async () => {
    let calls = 0;
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async () => {
        calls += 1;
        throw new Error("should not send malformed group order");
      },
    });

    await assert.rejects(
      () =>
        printer.execute(Operation.CreateJob, [
          {
            tag: DelimiterTag.JobAttributes,
            attributes: { copies: 2 },
          },
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: { "printer-uri": printer.uri },
          },
        ]),
      TypeError,
    );

    await assert.rejects(
      () =>
        printer.execute(Operation.CreateJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: { "printer-uri": printer.uri },
          },
          {
            tag: DelimiterTag.JobAttributes,
            attributes: { copies: 2 },
          },
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: { "job-name": "dup" },
          },
        ]),
      TypeError,
    );

    assert.equal(calls, 0);
  });

  it("rejects timeout: 0 with a RangeError explaining to omit timeout for no timeout", async () => {
    assert.throws(
      () => new Printer("ipp://printer.local/ipp/print", { timeout: 0 }),
      (err) => err instanceof RangeError && /omit/i.test(err.message),
    );
    assert.throws(
      () => new Printer("ipp://printer.local/ipp/print", { timeout: -10 }),
      RangeError,
    );

    let calls = 0;
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async () => {
        calls += 1;
        throw new Error("should not run with timeout: 0");
      },
    });
    await assert.rejects(
      () => printer.attributes({ timeout: 0 }),
      (err) => err instanceof RangeError && /omit/i.test(err.message),
    );
    await assert.rejects(
      () => printer.print(PDF_BYTES, { timeout: 0 }),
      (err) => err instanceof RangeError && /omit/i.test(err.message),
    );
    assert.equal(calls, 0);
  });

  it("leaves 0 abort listeners and 0 timers after success, HTTP error, redirect loop, and abort", async () => {
    function createCountingSignal() {
      const listeners = new Set();
      return {
        aborted: false,
        reason: undefined,
        added: 0,
        removed: 0,
        get activeListeners() {
          return listeners.size;
        },
        addEventListener(_type, listener) {
          this.added += 1;
          listeners.add(listener);
        },
        removeEventListener(_type, listener) {
          this.removed += 1;
          listeners.delete(listener);
        },
        abort(reason) {
          this.aborted = true;
          this.reason = reason;
          for (const fn of [...listeners]) {
            listeners.delete(fn);
            fn();
          }
        },
      };
    }

    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    const activeTimers = new Set();
    let timersStarted = 0;

    globalThis.setTimeout = (fn, ms, ...args) => {
      timersStarted += 1;
      const id = origSetTimeout(
        (...cbArgs) => {
          activeTimers.delete(id);
          fn(...cbArgs);
        },
        ms,
        ...args,
      );
      activeTimers.add(id);
      return id;
    };
    globalThis.clearTimeout = (id) => {
      activeTimers.delete(id);
      return origClearTimeout(id);
    };

    try {
      let mode = "ok";
      const printerSignal = createCountingSignal();
      const printer = new Printer("ipp://printer.local/ipp/print", {
        signal: printerSignal,
        timeout: 5_000,
        fetch: async (_url, init) => {
          if (mode === "ok") {
            const decoded = decodeRequest(init.body);
            return new Response(
              encodeResponse({
                requestId: decoded.requestId,
                statusCode: StatusCode.SuccessfulOk,
                groups: [
                  okOpGroup(),
                  {
                    tag: DelimiterTag.PrinterAttributes,
                    attributes: { "printer-state": PrinterState.Idle },
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/ipp" } },
            );
          }
          if (mode === "http-error") {
            return new Response("down", { status: 503 });
          }
          if (mode === "redirect-loop") {
            return new Response(null, {
              status: 301,
              headers: { Location: "/ipp/print" },
            });
          }
          // mode === "abort": wait forever unless signal aborts
          return new Promise(() => {});
        },
      });

      // 1. Success
      const callSig1 = createCountingSignal();
      const ok = await printer.attributes({ signal: callSig1, timeout: 5_000 });
      assert.equal(ok.state, PrinterState.Idle);
      assert.ok(printerSignal.added >= 1 && callSig1.added >= 1);
      assert.ok(timersStarted >= 1);
      assert.equal(printerSignal.activeListeners, 0);
      assert.equal(callSig1.activeListeners, 0);
      assert.equal(activeTimers.size, 0);

      // 2. HTTP error
      mode = "http-error";
      const callSig2 = createCountingSignal();
      await assert.rejects(
        () => printer.attributes({ signal: callSig2, timeout: 5_000 }),
        (err) => err instanceof IppHttpError && err.status === 503,
      );
      assert.equal(printerSignal.activeListeners, 0);
      assert.equal(callSig2.activeListeners, 0);
      assert.equal(activeTimers.size, 0);

      // 3. Redirect loop
      mode = "redirect-loop";
      const callSig3 = createCountingSignal();
      await assert.rejects(
        () => printer.attributes({ signal: callSig3, timeout: 5_000 }),
        (err) => err instanceof IppHttpError && /Too many redirects/i.test(err.message),
      );
      assert.equal(printerSignal.activeListeners, 0);
      assert.equal(callSig3.activeListeners, 0);
      assert.equal(activeTimers.size, 0);

      // 4. Timeout firing
      mode = "abort";
      const callSigTimeout = createCountingSignal();
      await assert.rejects(
        () => printer.attributes({ signal: callSigTimeout, timeout: 15 }),
        (err) => err instanceof Error && err.name === "TimeoutError",
      );
      assert.equal(printerSignal.activeListeners, 0);
      assert.equal(callSigTimeout.activeListeners, 0);
      assert.equal(activeTimers.size, 0);

      // 5. Abort (call signal aborts in-flight)
      const callSig4 = createCountingSignal();
      const abortErr = new Error("canceled by caller");
      const pendingCallAbort = printer.attributes({
        signal: callSig4,
        timeout: 5_000,
      });
      queueMicrotask(() => callSig4.abort(abortErr));
      await assert.rejects(
        () => pendingCallAbort,
        (err) => err === abortErr,
      );
      assert.equal(printerSignal.activeListeners, 0);
      assert.equal(callSig4.activeListeners, 0);
      assert.equal(activeTimers.size, 0);

      // 6. Abort (printer signal aborts in-flight)
      const callSig5 = createCountingSignal();
      const printerAbortErr = new Error("printer shutdown");
      const pendingPrinterAbort = printer.attributes({
        signal: callSig5,
        timeout: 5_000,
      });
      queueMicrotask(() => printerSignal.abort(printerAbortErr));
      await assert.rejects(
        () => pendingPrinterAbort,
        (err) => err === printerAbortErr,
      );
      assert.equal(printerSignal.activeListeners, 0);
      assert.equal(callSig5.activeListeners, 0);
      assert.equal(activeTimers.size, 0);
    } finally {
      for (const id of activeTimers) origClearTimeout(id);
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }
  });

  it("rejects empty-hostname ipp:/// and ipps:/// URLs in Printer and jobTarget", async () => {
    assert.throws(() => new Printer("ipp:///ipp/print"), TypeError);
    assert.throws(() => new Printer("ipps:///ipp/print"), TypeError);
    assert.throws(() => new Printer("ipp:///"), TypeError);
    assert.throws(() => new Printer("ipps:///"), TypeError);

    let fetchCalls = 0;
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async () => {
        fetchCalls += 1;
        throw new Error("should not reach fetch");
      },
    });
    for (const badJobUri of ["ipp:///jobs/1", "ipps:///jobs/1"]) {
      await assert.rejects(() => printer.job(badJobUri), TypeError);
      await assert.rejects(() => printer.cancel(badJobUri), TypeError);
    }
    assert.equal(fetchCalls, 0);
  });

  it("one-off version call does not overwrite previously accepted version on HTTP 400", async () => {
    const requests = [];
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async (_url, init) => {
        const decoded = decodeRequest(init.body);
        requests.push({
          operation: decoded.operation,
          version: `${decoded.version.major}.${decoded.version.minor}`,
        });
        if (decoded.operation === Operation.PrintJob) {
          return new Response("bad request", { status: 400 });
        }
        return new Response(
          encodeResponse({
            version: decoded.version,
            requestId: decoded.requestId,
            statusCode: StatusCode.SuccessfulOk,
            groups: [
              okOpGroup(),
              {
                tag: DelimiterTag.PrinterAttributes,
                attributes: { "printer-state": PrinterState.Idle },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/ipp" } },
        );
      },
    });

    await printer.attributes();
    await printer.attributes({ version: "1.1" });
    await assert.rejects(
      () => printer.print(PDF_BYTES),
      (err) => err instanceof IppHttpError && err.status === 400,
    );

    assert.deepEqual(requests, [
      { operation: Operation.GetPrinterAttributes, version: "2.0" },
      { operation: Operation.GetPrinterAttributes, version: "1.1" },
      { operation: Operation.PrintJob, version: "2.0" },
    ]);
    assert.deepEqual(printer.version, { major: 2, minor: 0 });
  });

  it("caps response body size with maxResponseBytes and cancels the body on limit or abort", async () => {
    // 1. Invalid maxResponseBytes values throw RangeError before calling fetch.
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(
        () =>
          new Printer("ipp://printer.local/ipp/print", {
            maxResponseBytes: bad,
          }),
        RangeError,
      );
    }
    let fetchCalls = 0;
    const validatingPrinter = new Printer("ipp://printer.local/ipp/print", {
      fetch: async () => {
        fetchCalls += 1;
        throw new Error("should not reach fetch");
      },
    });
    await assert.rejects(
      () => validatingPrinter.attributes({ maxResponseBytes: 0 }),
      RangeError,
    );
    assert.equal(fetchCalls, 0);

    // 2. Oversized streaming response stops early, cancels res.body, and throws IppHttpError.
    let pulled = 0;
    let canceled = false;
    const hugePrinter = new Printer("ipp://printer.local/ipp/print", {
      maxResponseBytes: 1024,
      fetch: async () => {
        const body = new ReadableStream(
          {
            pull(controller) {
              if (pulled >= 200) {
                controller.close();
                return;
              }
              pulled += 1;
              controller.enqueue(new Uint8Array(1024).fill(0x41));
            },
            cancel() {
              canceled = true;
            },
          },
          { highWaterMark: 0 },
        );
        return new Response(body, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        });
      },
    });
    await assert.rejects(
      () => hugePrinter.attributes(),
      (err) =>
        err instanceof IppHttpError &&
        err.status === 200 &&
        /maximum size/i.test(err.message),
    );
    assert.equal(canceled, true);
    assert.ok(pulled <= 3, `expected early cancel, pulled ${pulled} chunks`);

    // 3. Exact-size boundary: succeeds at exact length, rejects at length - 1.
    let wireLength = 0;
    const exactPrinter = new Printer("ipp://printer.local/ipp/print", {
      fetch: async (_url, init) => {
        const decoded = decodeRequest(init.body);
        const wire = encodeResponse({
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [
            okOpGroup(),
            {
              tag: DelimiterTag.PrinterAttributes,
              attributes: { "printer-state": PrinterState.Idle },
            },
          ],
        });
        wireLength = wire.byteLength;
        return new Response(wire, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        });
      },
    });
    await exactPrinter.attributes();
    const okAtExact = await exactPrinter.attributes({
      maxResponseBytes: wireLength,
    });
    assert.equal(okAtExact.state, PrinterState.Idle);
    await assert.rejects(
      () => exactPrinter.attributes({ maxResponseBytes: wireLength - 1 }),
      (err) =>
        err instanceof IppHttpError &&
        err.status === 200 &&
        /maximum size/i.test(err.message),
    );

    // 4. Aborting a response body read on a custom fetch that ignores init.signal cancels res.body.
    let bodyCanceled = false;
    let bodyCancelReason;
    const controller = new AbortController();
    const abortReason = new Error("stop reading body");
    const stallingPrinter = new Printer("ipp://printer.local/ipp/print", {
      fetch: async () => {
        const body = new ReadableStream({
          pull() {
            setTimeout(() => controller.abort(abortReason), 10);
            return new Promise(() => {});
          },
          cancel(reason) {
            bodyCanceled = true;
            bodyCancelReason = reason;
          },
        });
        return new Response(body, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        });
      },
    });
    await assert.rejects(
      () => stallingPrinter.attributes({ signal: controller.signal }),
      (err) => err === abortReason,
    );
    assert.equal(bodyCanceled, true);
    assert.equal(bodyCancelReason, abortReason);

    // 5. Oversized Content-Length cancels res.body without pulling any chunks.
    let clPulled = 0;
    let clCanceled = false;
    const clPrinter = new Printer("ipp://printer.local/ipp/print", {
      maxResponseBytes: 64,
      fetch: async () => {
        const body = new ReadableStream(
          {
            pull(c) {
              clPulled += 1;
              c.enqueue(new Uint8Array(128));
            },
            cancel() {
              clCanceled = true;
            },
          },
          { highWaterMark: 0 },
        );
        return new Response(body, {
          status: 200,
          headers: {
            "Content-Type": "application/ipp",
            "Content-Length": "128",
          },
        });
      },
    });
    await assert.rejects(
      () => clPrinter.attributes(),
      (err) =>
        err instanceof IppHttpError &&
        err.status === 200 &&
        /maximum size/i.test(err.message),
    );
    assert.equal(clPulled, 0);
    assert.equal(clCanceled, true);

    // 6. Fallback response without body.getReader still enforces maxResponseBytes.
    const arrayBufferOnlyPrinter = new Printer("ipp://printer.local/ipp/print", {
      maxResponseBytes: 16,
      fetch: async () => ({
        ok: true,
        status: 200,
        statusText: "OK",
        headers: { get: () => null },
        arrayBuffer: async () => new Uint8Array(32).buffer,
      }),
    });
    await assert.rejects(
      () => arrayBufferOnlyPrinter.attributes(),
      (err) =>
        err instanceof IppHttpError &&
        err.status === 200 &&
        /maximum size/i.test(err.message),
    );

    // 7. Late-resolving custom fetch after abort cancels its res.body.
    let lateCanceled = false;
    let resolveLateFetch;
    const lateController = new AbortController();
    const lateAbortReason = new Error("aborted before response");
    const latePrinter = new Printer("ipp://printer.local/ipp/print", {
      fetch: () =>
        new Promise((resolve) => {
          resolveLateFetch = resolve;
          setTimeout(() => lateController.abort(lateAbortReason), 10);
        }),
    });
    await assert.rejects(
      () => latePrinter.attributes({ signal: lateController.signal }),
      (err) => err === lateAbortReason,
    );
    resolveLateFetch({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: {
        async cancel() {
          lateCanceled = true;
        },
      },
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(lateCanceled, true);
  });

  it("rejects promptly on size limit, Content-Length, timeout, abort, and HTTP error when body.cancel() stalls", async () => {
    const stallingBody = (onPull) => {
      let cancelCalled = false;
      const body = new ReadableStream(
        {
          pull(controller) {
            return onPull(controller);
          },
          cancel() {
            cancelCalled = true;
            return new Promise(() => {});
          },
        },
        { highWaterMark: 0 },
      );
      return { body, wasCanceled: () => cancelCalled };
    };

    // 1. Streamed over-limit response with stalling cancel() rejects promptly.
    const streamed = stallingBody((c) => c.enqueue(new Uint8Array(1024)));
    const streamedPrinter = new Printer("ipp://printer.local/ipp/print", {
      maxResponseBytes: 512,
      fetch: async () =>
        new Response(streamed.body, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        }),
    });
    await assert.rejects(
      () => streamedPrinter.attributes(),
      (err) =>
        err instanceof IppHttpError &&
        err.status === 200 &&
        /maximum size/i.test(err.message),
    );
    assert.equal(streamed.wasCanceled(), true);

    // 2. Content-Length over-limit response with stalling cancel() (e.g. unconsumed r.clone()) rejects promptly.
    const cloned = stallingBody((c) => c.enqueue(new Uint8Array(1024)));
    const clPrinter = new Printer("ipp://printer.local/ipp/print", {
      maxResponseBytes: 512,
      fetch: async () =>
        new Response(cloned.body, {
          status: 200,
          headers: {
            "Content-Type": "application/ipp",
            "Content-Length": "1024",
          },
        }),
    });
    await assert.rejects(
      () => clPrinter.attributes(),
      (err) =>
        err instanceof IppHttpError &&
        err.status === 200 &&
        /maximum size/i.test(err.message),
    );
    assert.equal(cloned.wasCanceled(), true);

    // 3. Timeout with custom fetch ignoring init.signal and stalling cancel() rejects promptly.
    const timed = stallingBody(() => new Promise(() => {}));
    const timedPrinter = new Printer("ipp://printer.local/ipp/print", {
      fetch: async () =>
        new Response(timed.body, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        }),
    });
    await assert.rejects(
      () => timedPrinter.attributes({ timeout: 25 }),
      (err) => err instanceof Error && err.name === "TimeoutError",
    );
    assert.equal(timed.wasCanceled(), true);

    // 4. Signal abort with stalling cancel() rejects promptly.
    const aborted = stallingBody(() => new Promise(() => {}));
    const abortController = new AbortController();
    const abortReason = new Error("abort with stalled cancel");
    const abortPrinter = new Printer("ipp://printer.local/ipp/print", {
      fetch: async () => {
        setTimeout(() => abortController.abort(abortReason), 10);
        return new Response(aborted.body, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        });
      },
    });
    await assert.rejects(
      () => abortPrinter.attributes({ signal: abortController.signal }),
      (err) => err === abortReason,
    );
    assert.equal(aborted.wasCanceled(), true);

    // 5. Non-2xx response with stalling cancel() rejects promptly.
    const non2xx = stallingBody(() => new Promise(() => {}));
    const non2xxPrinter = new Printer("ipp://printer.local/ipp/print", {
      fetch: async () =>
        new Response(non2xx.body, {
          status: 503,
          statusText: "Service Unavailable",
        }),
    });
    await assert.rejects(
      () => non2xxPrinter.attributes(),
      (err) => err instanceof IppHttpError && err.status === 503,
    );
    assert.equal(non2xx.wasCanceled(), true);

    // 6. Custom fetch calling r.clone() without draining the clone rejects promptly on over-limit response.
    const clonedStream = new ReadableStream(
      {
        pull(controller) {
          controller.enqueue(new Uint8Array(1024));
        },
      },
      { highWaterMark: 0 },
    );
    let unusedClone;
    const clonePrinter = new Printer("ipp://printer.local/ipp/print", {
      maxResponseBytes: 512,
      fetch: async () => {
        const res = new Response(clonedStream, {
          status: 200,
          headers: { "Content-Type": "application/ipp" },
        });
        unusedClone = res.clone();
        return res;
      },
    });
    await assert.rejects(
      () => clonePrinter.attributes(),
      (err) =>
        err instanceof IppHttpError &&
        err.status === 200 &&
        /maximum size/i.test(err.message),
    );
    void unusedClone?.body?.cancel?.().catch(() => {});
  });
});
