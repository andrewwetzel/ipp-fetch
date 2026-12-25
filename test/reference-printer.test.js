import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  DelimiterTag,
  IppError,
  JobState,
  Operation,
  Printer,
  PrinterState,
  StatusCode,
  getGroups,
  jobStateName,
} from "ipp-fetch";

const execFileAsync = promisify(execFile);

const REFERENCE_URL = process.env.IPP_REFERENCE_URL?.trim() || "";
const SKIP_REASON = REFERENCE_URL
  ? false
  : "IPP_REFERENCE_URL is not set; start a reference printer with ./scripts/reference-printer.sh to run these tests";
const PRINT_SKIP_REASON =
  "target printer-name is not ipp-fetch-reference; set IPP_REFERENCE_ALLOW_PRINT=1 to submit print jobs";

// Minimal 1-page PDF document accepted by IPP Everywhere printers.
const SAMPLE_PDF = new TextEncoder().encode(
  [
    "%PDF-1.4",
    "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
    "2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj",
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj",
    "xref",
    "0 4",
    "0000000000 65535 f ",
    "0000000009 00000 n ",
    "0000000052 00000 n ",
    "0000000101 00000 n ",
    "trailer<</Size 4/Root 1 0 R>>",
    "startxref",
    "164",
    "%%EOF",
    "",
  ].join("\n"),
);

const TERMINAL_STATES = new Set([
  JobState.Canceled,
  JobState.Aborted,
  JobState.Completed,
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForIdle(printer, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const active = await printer.jobs({ whichJobs: "not-completed" });
    if (active.length === 0) return;
    await sleep(150);
  }
  throw new Error("Timed out waiting for reference printer to become idle");
}

async function waitForJobTerminal(printer, jobId, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const info = await printer.job(jobId);
    if (info.state !== undefined && TERMINAL_STATES.has(info.state)) {
      return info;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for job ${jobId} to reach a terminal state`);
}

async function retryWhileBusy(fn, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (
        err instanceof IppError &&
        err.statusCode === StatusCode.ServerErrorBusy &&
        Date.now() < deadline
      ) {
        await sleep(200);
        continue;
      }
      throw err;
    }
  }
}

function findIppTool() {
  for (const candidate of ["/usr/bin/ipptool", "/usr/local/bin/ipptool"]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function findIppToolTestDir() {
  for (const dir of [
    "/usr/share/cups/ipptool",
    "/usr/local/share/cups/ipptool",
  ]) {
    if (fs.existsSync(path.join(dir, "get-printer-attributes.test"))) {
      return dir;
    }
  }
  return null;
}

describe(
  "Reference IPP Everywhere printer integration (IPP_REFERENCE_URL)",
  { skip: SKIP_REASON },
  () => {
    const printer = new Printer(REFERENCE_URL, {
      requestingUserName: "ipp-fetch-test",
    });

    let printAllowedPromise = null;
    function isPrintAllowed() {
      if (process.env.IPP_REFERENCE_ALLOW_PRINT === "1") {
        return Promise.resolve(true);
      }
      if (!printAllowedPromise) {
        printAllowedPromise = printer
          .attributes(["printer-name"])
          .then((attrs) => attrs.name === "ipp-fetch-reference");
      }
      return printAllowedPromise;
    }

    it("attributes() queries printer capabilities, versions, operations, and collections", async () => {
      const attrs = await printer.attributes();
      assert.equal(attrs.statusCode, StatusCode.SuccessfulOk);
      assert.ok(
        attrs.state === PrinterState.Idle ||
          attrs.state === PrinterState.Processing,
        `expected idle/processing state, got ${attrs.state}`,
      );
      assert.equal(attrs.isAcceptingJobs, true);
      assert.ok(typeof attrs.name === "string" && attrs.name.length > 0);
      assert.ok(attrs.ippVersionsSupported.includes("2.0"));
      assert.ok(attrs.documentFormatsSupported.includes("application/pdf"));
      assert.ok(attrs.operationsSupported.includes(Operation.PrintJob));
      assert.ok(attrs.operationsSupported.includes(Operation.ValidateJob));
      assert.ok(attrs.operationsSupported.includes(Operation.CancelJob));
      assert.ok(attrs.operationsSupported.includes(Operation.GetJobAttributes));
      assert.ok(attrs.operationsSupported.includes(Operation.GetJobs));
      assert.ok(
        attrs.operationsSupported.includes(Operation.GetPrinterAttributes),
      );
      assert.ok(Array.isArray(attrs.attributes["printer-uri-supported"]));
      assert.ok(attrs.attributes["printer-uri-supported"].length >= 1);

      // media-col-default exercises nested IPP collection decoding against a real server
      const mediaCol = attrs.attributes["media-col-default"]?.[0];
      assert.equal(typeof mediaCol, "object");
      assert.ok(mediaCol !== null && "media-size" in mediaCol);

      // Targeted requested-attributes filtering excludes unrequested attributes
      const subset = await printer.attributes([
        "printer-name",
        "printer-state",
        "sides-supported",
      ]);
      assert.equal(subset.statusCode, StatusCode.SuccessfulOk);
      assert.equal(subset.name, attrs.name);
      assert.ok(subset.sidesSupported.includes("one-sided"));
      assert.equal(subset.attributes["document-format-supported"], undefined);
      assert.equal(subset.attributes["operations-supported"], undefined);
      assert.equal(subset.attributes["media-supported"], undefined);
      assert.equal(subset.attributes["printer-uri-supported"], undefined);
    });

    it("validate() accepts valid tickets and surfaces unsupported-attributes on fidelity false and true", async () => {
      const ok = await printer.validate({
        documentFormat: "application/pdf",
        jobName: "validate-ok.pdf",
        copies: 1,
        sides: "one-sided",
      });
      assert.ok(
        ok.statusCode === StatusCode.SuccessfulOk ||
          ok.statusCode ===
            StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes,
      );

      // Unsupported sides value with fidelity: false -> succeeds and reports sides in unsupportedAttributes
      const ignored = await printer.validate({
        documentFormat: "application/pdf",
        fidelity: false,
        sides: "triple-sided",
      });
      assert.ok(
        ignored.statusCode === StatusCode.SuccessfulOk ||
          ignored.statusCode ===
            StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes,
      );
      assert.deepEqual(ignored.unsupportedAttributes, {
        sides: ["triple-sided"],
      });

      // Unsupported sides value with fidelity: true -> IppError 0x040b + UnsupportedAttributes group
      await assert.rejects(
        () =>
          printer.validate({
            documentFormat: "application/pdf",
            fidelity: true,
            sides: "triple-sided",
          }),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(
            err.statusCode,
            StatusCode.ClientErrorAttributesOrValuesNotSupported,
          );
          const groups = getGroups(
            err.response,
            DelimiterTag.UnsupportedAttributes,
          );
          assert.ok(groups.length >= 1);
          assert.deepEqual(groups[0], { sides: ["triple-sided"] });
          return true;
        },
      );

      // Unsupported media with fidelity: true -> IppError 0x040b + UnsupportedAttributes group
      await assert.rejects(
        () =>
          printer.validate({
            documentFormat: "application/pdf",
            fidelity: true,
            media: "na_unsupported_99x99in",
          }),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.equal(
            err.statusCode,
            StatusCode.ClientErrorAttributesOrValuesNotSupported,
          );
          const groups = getGroups(
            err.response,
            DelimiterTag.UnsupportedAttributes,
          );
          assert.deepEqual(groups[0], { media: ["na_unsupported_99x99in"] });
          return true;
        },
      );

      // Unsupported document-format -> IppError (0x040a or 0x040b) with document-format in unsupported-attributes
      await assert.rejects(
        () =>
          printer.validate({
            documentFormat: "application/x-ipp-fetch-unsupported",
          }),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.ok(
            err.statusCode ===
              StatusCode.ClientErrorDocumentFormatNotSupported ||
              err.statusCode ===
                StatusCode.ClientErrorAttributesOrValuesNotSupported,
            `expected 0x040a or 0x040b, got 0x${err.statusCode.toString(16)}`,
          );
          const groups = getGroups(
            err.response,
            DelimiterTag.UnsupportedAttributes,
          );
          assert.ok(groups.length >= 1);
          assert.deepEqual(groups[0]["document-format"], [
            "application/x-ipp-fetch-unsupported",
          ]);
          return true;
        },
      );
    });

    it("print(), job(), jobs(), and cancel() complete a full job lifecycle against the reference printer", async (t) => {
      if (!(await isPrintAllowed())) {
        t.skip(PRINT_SKIP_REASON);
        return;
      }

      // 1. Submit a PDF with Print-Job
      const printed = await retryWhileBusy(() =>
        printer.print(SAMPLE_PDF, {
          jobName: "reference-print.pdf",
          copies: 1,
          sides: "one-sided",
        }),
      );
      assert.equal(typeof printed.id, "number");
      assert.ok(printed.id >= 1);
      assert.equal(typeof printed.uri, "string");

      // 2. Poll Get-Job-Attributes by job-id until completed
      const completed = await waitForJobTerminal(printer, printed.id);
      assert.equal(completed.state, JobState.Completed);
      assert.equal(completed.stateName, "completed");

      // 3. Get-Job-Attributes also works by job-uri
      const byUri = await printer.job(printed.uri);
      assert.equal(byUri.id, printed.id);
      assert.equal(byUri.state, JobState.Completed);

      // 4. Get-Jobs lists completed/canceled/aborted jobs (RFC 8011 §4.2.6.1) with state
      //    and honours my-jobs / requesting-user-name
      const completedList = await printer.jobs({ whichJobs: "completed" });
      assert.equal(Array.isArray(completedList), true);
      for (const entry of completedList) {
        assert.equal(typeof entry.state, "number");
        assert.ok(
          TERMINAL_STATES.has(entry.state),
          `expected terminal job state in which-jobs=completed, got ${entry.state}`,
        );
        assert.equal(entry.stateName, jobStateName(entry.state));
      }
      const printedEntry = completedList.find((j) => j.id === printed.id);
      assert.ok(printedEntry !== undefined);
      assert.equal(printedEntry.state, JobState.Completed);
      assert.equal(printedEntry.stateName, "completed");

      const myCompleted = await printer.jobs({
        whichJobs: "completed",
        myJobs: true,
        requestingUserName: "ipp-fetch-test",
      });
      const myJob = myCompleted.find((j) => j.id === printed.id);
      assert.ok(myJob !== undefined);
      assert.equal(myJob.state, JobState.Completed);
      assert.equal(myJob.stateName, "completed");

      const otherUserCompleted = await printer.jobs({
        whichJobs: "completed",
        myJobs: true,
        requestingUserName: "other-user",
      });
      assert.equal(
        otherUserCompleted.some((j) => j.id === printed.id),
        false,
      );

      // 5. Get-Job-Attributes on a non-existent job-id returns client-error-not-found
      await assert.rejects(
        () => printer.job(999_999),
        (err) =>
          err instanceof IppError &&
          err.statusCode === StatusCode.ClientErrorNotFound,
      );

      // 6. Cancel-Job on the completed job returns client-error-not-possible (RFC 8011 §4.3.3)
      await assert.rejects(
        () => printer.cancel(printed.id),
        (err) =>
          err instanceof IppError &&
          err.statusCode === StatusCode.ClientErrorNotPossible,
      );

      // 7. Cancel-Job on an active (pending-held via Create-Job) job succeeds
      const created = await retryWhileBusy(() =>
        printer.execute(Operation.CreateJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: {
              "printer-uri": printer.uri,
              "requesting-user-name": "ipp-fetch-test",
              "job-name": "to-be-canceled.pdf",
            },
          },
        ]),
      );
      const cancelJobId = getGroups(created, DelimiterTag.JobAttributes)[0][
        "job-id"
      ][0];
      assert.equal(typeof cancelJobId, "number");

      const cancelRes = await printer.cancel(cancelJobId);
      assert.equal(cancelRes.statusCode, StatusCode.SuccessfulOk);

      const afterCancel = await waitForJobTerminal(printer, cancelJobId);
      assert.equal(afterCancel.state, JobState.Canceled);
      assert.equal(afterCancel.stateName, "canceled");
    });

    it("execute() runs raw Get-Printer-Attributes, Identify-Printer, and Create-Job + Send-Document operations", async (t) => {
      // Read-only raw Get-Printer-Attributes works safely against any IPP printer
      const rawGpa = await printer.execute(Operation.GetPrinterAttributes, [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "printer-uri": printer.uri,
            "requested-attributes": ["printer-name", "printer-state"],
          },
        },
      ]);
      assert.equal(rawGpa.statusCode, StatusCode.SuccessfulOk);
      assert.ok(
        getGroups(rawGpa, DelimiterTag.PrinterAttributes)[0]?.["printer-name"]
          ?.length >= 1,
      );

      if (!(await isPrintAllowed())) {
        t.skip(PRINT_SKIP_REASON);
        return;
      }

      // Identify-Printer
      const identified = await printer.execute(Operation.IdentifyPrinter, [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "printer-uri": printer.uri,
            "requesting-user-name": "ipp-fetch-test",
            "identify-actions": "sound",
          },
        },
      ]);
      assert.ok(
        identified.statusCode === StatusCode.SuccessfulOk ||
          identified.statusCode ===
            StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes,
      );

      // Create-Job + Send-Document
      const created = await retryWhileBusy(() =>
        printer.execute(Operation.CreateJob, [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: {
              "printer-uri": printer.uri,
              "requesting-user-name": "ipp-fetch-test",
              "job-name": "raw-two-step.pdf",
            },
          },
        ]),
      );
      const jobId = getGroups(created, DelimiterTag.JobAttributes)[0][
        "job-id"
      ][0];
      assert.equal(typeof jobId, "number");

      const sent = await printer.execute(
        Operation.SendDocument,
        [
          {
            tag: DelimiterTag.OperationAttributes,
            attributes: {
              "printer-uri": printer.uri,
              "job-id": jobId,
              "requesting-user-name": "ipp-fetch-test",
              "document-format": "application/pdf",
              "last-document": true,
            },
          },
        ],
        SAMPLE_PDF,
      );
      assert.equal(sent.statusCode, StatusCode.SuccessfulOk);

      const completed = await waitForJobTerminal(printer, jobId);
      assert.equal(completed.state, JobState.Completed);
    });

    it("cross-checks stock ipptool client conformance tests against the same reference printer", async (t) => {
      const ipptoolBin = findIppTool();
      const testDir = findIppToolTestDir();
      const requireIpptool = process.env.IPP_REQUIRE_IPPTOOL === "1";

      if (!ipptoolBin || !testDir) {
        if (requireIpptool) {
          assert.fail(
            "IPP_REQUIRE_IPPTOOL=1 but ipptool or /usr/share/cups/ipptool was not found",
          );
        }
        t.skip("ipptool or stock /usr/share/cups/ipptool files not installed");
        return;
      }

      const repoRoot = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "..",
      );
      const tmpDir = path.join(repoRoot, "tmp");
      fs.mkdirSync(tmpDir, { recursive: true });
      const pdfFile = path.join(
        tmpDir,
        `ipptool-sample-${process.pid}-${Date.now()}.pdf`,
      );
      fs.writeFileSync(pdfFile, SAMPLE_PDF);

      try {
        const allowPrint = await isPrintAllowed();
        // Stock cups-ipp-utils tests covering client operations & responses.
        const readOnlyTests = [
          "get-printer-attributes.test",
          "get-printer-description-attributes.test",
          "get-job-template-attributes.test",
          "validate-job.test",
          "get-jobs.test",
          "get-completed-jobs.test",
        ];
        const printSubmittingTests = new Set([
          "print-job.test",
          "print-job-and-wait.test",
          "print-job-letter.test",
          "print-job-media-col.test",
          "create-job.test",
        ]);
        const stockTests = allowPrint
          ? [
              ...readOnlyTests,
              "print-job-and-wait.test",
              "print-job.test",
              "print-job-letter.test",
              "print-job-media-col.test",
              "create-job.test",
              "identify-printer.test",
            ]
          : readOnlyTests;

        for (const testName of stockTests) {
          if (printSubmittingTests.has(testName)) {
            await waitForIdle(printer);
          }
          const testFile = path.join(testDir, testName);
          const { stdout } = await execFileAsync(
            ipptoolBin,
            [
              "-R",
              "-t",
              "-f",
              pdfFile,
              "-d",
              "filetype=application/pdf",
              REFERENCE_URL,
              testFile,
            ],
            { timeout: 60_000 },
          );
          assert.match(
            stdout,
            /\[PASS\]/,
            `ipptool ${testName} did not report [PASS]:\n${stdout}`,
          );
          assert.doesNotMatch(
            stdout,
            /\[FAIL\]/,
            `ipptool ${testName} reported [FAIL]:\n${stdout}`,
          );
        }

        // Cross-check job-uri stock tests against a completed job created within this test
        if (allowPrint) {
          await waitForIdle(printer);
          const ownJob = await retryWhileBusy(() =>
            printer.print(SAMPLE_PDF, {
              jobName: "ipptool-job-uri-check.pdf",
              copies: 1,
            }),
          );
          assert.equal(typeof ownJob.id, "number");
          assert.ok(
            typeof ownJob.uri === "string" && ownJob.uri.length > 0,
            "expected Print-Job to return a non-empty job-uri",
          );
          await waitForJobTerminal(printer, ownJob.id);

          for (const jobTest of [
            "get-job-attributes.test",
            "get-job-attributes2.test",
          ]) {
            const { stdout } = await execFileAsync(
              ipptoolBin,
              ["-t", ownJob.uri, path.join(testDir, jobTest)],
              { timeout: 15_000 },
            );
            assert.match(stdout, /\[PASS\]/);
            assert.doesNotMatch(stdout, /\[FAIL\]/);
          }
        }

        // Cross-check decoded printer attributes between ipptool and ipp-fetch
        const { stdout: rawAttrs } = await execFileAsync(
          ipptoolBin,
          [
            "-tv",
            REFERENCE_URL,
            path.join(testDir, "get-printer-attributes.test"),
          ],
          { timeout: 15_000 },
        );
        const clientAttrs = await printer.attributes();
        assert.ok(
          rawAttrs.includes(
            `printer-name (nameWithoutLanguage) = ${clientAttrs.name}`,
          ),
          `expected ipptool printer-name to match client "${clientAttrs.name}"`,
        );
        assert.match(
          rawAttrs,
          /ipp-versions-supported \(1setOf keyword\) = [^\n]*\b2\.0\b/,
        );
        assert.ok(clientAttrs.ippVersionsSupported.includes("2.0"));
        for (const fmt of ["application/pdf", "application/octet-stream"]) {
          assert.ok(rawAttrs.includes(fmt));
          assert.ok(clientAttrs.documentFormatsSupported.includes(fmt));
        }
      } finally {
        fs.rmSync(pdfFile, { force: true });
      }
    });
  },
);
