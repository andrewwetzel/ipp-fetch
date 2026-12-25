import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import {
  DelimiterTag,
  IppError,
  IppHttpError,
  Operation,
  Printer,
  StatusCode,
  decodeRequest,
  encodeResponse,
  getGroups,
} from "ipp-fetch";
import {
  okOpGroup,
  sendIpp,
  withMockPrinter,
  withMockServer,
} from "./support/mock-printer.js";

const PDF_BYTES = new TextEncoder().encode(
  "%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n",
);

/** A stream of `chunks` that records how it was used. */
function trackedStream(chunks, { failAfter } = {}) {
  const used = { pulled: 0, canceled: false, reason: undefined };
  const stream = new ReadableStream(
    {
      pull(controller) {
        if (failAfter !== undefined && used.pulled === failAfter.chunks) {
          controller.error(failAfter.error);
          return;
        }
        if (used.pulled === chunks.length) controller.close();
        else controller.enqueue(chunks[used.pulled++]);
      },
      cancel(reason) {
        used.canceled = true;
        used.reason = reason;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, used };
}

function okResponse(requestBytes, overrides = {}) {
  const request = decodeRequest(requestBytes);
  const wire = encodeResponse({
    version: request.version,
    requestId: request.requestId,
    statusCode: StatusCode.SuccessfulOk,
    groups: [
      okOpGroup(),
      {
        tag: DelimiterTag.JobAttributes,
        attributes: { "job-id": 7, "job-state": 3 },
      },
    ],
    ...overrides,
  });
  return new Response(wire, { headers: { "Content-Type": "application/ipp" } });
}

function operationsSent(mock) {
  return mock.requests.map((r) => r.decoded.operation);
}

describe("sending a document", () => {
  it("sends a stream as it is read, never holding the document in memory", async () => {
    const CHUNKS = 500;
    const chunk = new Uint8Array(16 * 1024).fill(0x41);
    const { stream, used } = trackedStream(
      Array.from({ length: CHUNKS }, () => chunk),
    );
    let mostWaiting = 0;
    let received = 0;

    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async (_url, init) => {
        if (init.body instanceof ArrayBuffer) return okResponse(init.body);
        assert.equal(init.duplex, "half");
        const reader = init.body.getReader();
        const head = (await reader.read()).value;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          mostWaiting = Math.max(
            mostWaiting,
            used.pulled - received / chunk.byteLength,
          );
        }
        return okResponse(head);
      },
    });

    const job = await printer.print(stream, { jobName: "big.txt" });
    assert.equal(job.id, 7);
    assert.equal(received, CHUNKS * chunk.byteLength);
    assert.equal(used.canceled, false);
    assert.ok(mostWaiting <= 2, `${mostWaiting} chunks were waiting in memory`);
  });

  it("sends a large stream over HTTP in chunks, whole and in order", async () => {
    const chunks = Array.from({ length: 64 }, (_, i) =>
      new Uint8Array(64 * 1024).fill(i),
    );
    const seen = [];
    await withMockServer(
      (req, res, rawBody) => {
        seen.push({
          length: req.headers["content-length"],
          encoding: req.headers["transfer-encoding"],
          type: req.headers["content-type"],
        });
        const decoded = decodeRequest(rawBody);
        seen.at(-1).data = decoded.data;
        sendIpp(res, {
          requestId: decoded.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup()],
        });
      },
      async ({ port }) => {
        const printer = new Printer(`ipp://127.0.0.1:${port}/ipp/print`);
        await printer.print(trackedStream(chunks).stream);
        const print = seen[1];
        assert.equal(print.encoding, "chunked");
        assert.equal(print.type, "application/ipp");
        assert.equal(print.data.byteLength, 64 * 64 * 1024);
        assert.ok(print.data.every((b, i) => b === Math.floor(i / 65536)));

        // Bytes go out in one piece, with a length.
        await printer.print(PDF_BYTES);
        assert.equal(seen[2].encoding, undefined);
        assert.ok(Number(seen[2].length) > PDF_BYTES.byteLength);
        assert.deepEqual(seen[2].data, PDF_BYTES);
      },
    );
  });

  it("settles redirects and the IPP version with Validate-Job before sending a stream", async () => {
    await withMockPrinter({ supportedVersions: ["1.1"] }, async (mock) => {
      mock.addRedirect("/old", { status: 307, location: "/ipp/print" });
      const printer = new Printer(`${mock.baseIppUrl}/old`);
      const { stream } = trackedStream([PDF_BYTES.slice(0, 3), PDF_BYTES.slice(3)]);
      const job = await printer.print(stream, { jobName: "moved.pdf" });

      assert.deepEqual(mock.getJob(job.id).data, PDF_BYTES);
      assert.equal(mock.getJob(job.id).documentFormat, "application/pdf");
      assert.deepEqual(
        mock.requests.map((r) => [r.url, r.decoded.operation, r.decoded.version.major]),
        [
          ["/old", Operation.ValidateJob, 2],
          ["/ipp/print", Operation.ValidateJob, 2],
          ["/ipp/print", Operation.ValidateJob, 1],
          ["/ipp/print", Operation.PrintJob, 1],
        ],
      );
    });
  });

  it("reports a refused job or sign-in without sending the stream, and cancels it", async () => {
    const chunks = Array.from({ length: 50 }, () => PDF_BYTES);
    await withMockPrinter(
      { auth: { username: "operator", password: "secret-value" } },
      async (mock) => {
        const signedOut = trackedStream(chunks);
        await assert.rejects(
          () => new Printer(mock.ippUrl).print(signedOut.stream),
          (err) => err instanceof IppHttpError && err.status === 401,
        );
        assert.equal(signedOut.used.pulled, 1);
        assert.equal(signedOut.used.canceled, true);

        mock.clearAuth();
        const refused = trackedStream(chunks);
        await assert.rejects(
          () =>
            new Printer(mock.ippUrl).print(refused.stream, {
              documentFormat: "application/x-unknown",
            }),
          (err) =>
            err instanceof IppError &&
            err.statusCode === StatusCode.ClientErrorDocumentFormatNotSupported,
        );
        assert.equal(refused.used.pulled, 0);
        assert.equal(refused.used.canceled, true);
        assert.equal(operationsSent(mock).includes(Operation.PrintJob), false);
      },
    );
  });

  it("prints a stream on a printer without a working Validate-Job", async () => {
    for (const ippStatus of [
      StatusCode.ServerErrorOperationNotSupported,
      StatusCode.ClientErrorBadRequest,
    ]) {
      await withMockPrinter(async (mock) => {
        mock.nextResponse({ ippStatus });
        const job = await new Printer(mock.ippUrl).print(
          trackedStream([PDF_BYTES]).stream,
        );
        assert.deepEqual(mock.getJob(job.id).data, PDF_BYTES);
      });
    }
  });

  it("prints a stream when Validate-Job gets an HTTP error that Print-Job may not", async () => {
    for (const [httpStatus, tries] of [
      [400, 2], // at 2.0, then at 1.1
      [405, 1],
      [500, 1],
      [501, 1],
    ]) {
      await withMockPrinter(async (mock) => {
        for (let i = 0; i < tries; i++) mock.nextResponse({ httpStatus });
        const { stream } = trackedStream([PDF_BYTES]);
        const job = await new Printer(mock.ippUrl).print(stream);
        assert.deepEqual(mock.getJob(job.id).data, PDF_BYTES);
        assert.equal(mock.requests.length, tries + 1);
      });
    }

    // Nothing is at this address, so the stream isn't sent to it.
    await withMockPrinter(async (mock) => {
      mock.setFault({ httpStatus: 404 });
      const { stream, used } = trackedStream([PDF_BYTES]);
      await assert.rejects(
        () => new Printer(mock.ippUrl).print(stream),
        (err) => err instanceof IppHttpError && err.status === 404,
      );
      assert.deepEqual(operationsSent(mock), [Operation.ValidateJob]);
      assert.equal(used.canceled, true);
    });
  });

  it("restores IPP version when Validate-Job returns HTTP 400 on both 2.0 and 1.1", async () => {
    // 2.0-only printer where Validate-Job returns HTTP 400 on both 2.0 and 1.1:
    // Print-Job must stream at 2.0 rather than staying downgraded to 1.1.
    await withMockPrinter({ supportedVersions: ["2.0"] }, async (mock) => {
      mock.nextResponse({ httpStatus: 400 });
      mock.nextResponse({ httpStatus: 400 });
      const printer = new Printer(mock.ippUrl);
      const job = await printer.print(trackedStream([PDF_BYTES]).stream);
      assert.deepEqual(mock.getJob(job.id).data, PDF_BYTES);
      assert.deepEqual(printer.version, { major: 2, minor: 0 });
      assert.deepEqual(
        mock.requests.map((r) => [
          r.decoded.operation,
          `${r.decoded.version.major}.${r.decoded.version.minor}`,
        ]),
        [
          [Operation.ValidateJob, "2.0"],
          [Operation.ValidateJob, "1.1"],
          [Operation.PrintJob, "2.0"],
        ],
      );
    });

    // 1.1+2.0 printer where Validate-Job returns HTTP 400 on both versions must
    // not permanently downgrade printer.version to 1.1.
    await withMockPrinter(async (mock) => {
      mock.nextResponse({ httpStatus: 400 });
      mock.nextResponse({ httpStatus: 400 });
      const printer = new Printer(mock.ippUrl);
      const job = await printer.print(trackedStream([PDF_BYTES]).stream);
      assert.deepEqual(mock.getJob(job.id).data, PDF_BYTES);
      assert.deepEqual(printer.version, { major: 2, minor: 0 });
      assert.deepEqual(mock.requests[2].decoded.version, {
        major: 2,
        minor: 0,
      });
    });

    // When 1.1 actually speaks IPP (e.g. OperationNotSupported), keep 1.1.
    await withMockPrinter({ supportedVersions: ["1.1"] }, async (mock) => {
      mock.nextResponse({ httpStatus: 400 });
      mock.nextResponse({
        ippStatus: StatusCode.ServerErrorOperationNotSupported,
      });
      const printer = new Printer(mock.ippUrl);
      const job = await printer.print(trackedStream([PDF_BYTES]).stream);
      assert.deepEqual(mock.getJob(job.id).data, PDF_BYTES);
      assert.deepEqual(printer.version, { major: 1, minor: 1 });
    });

    // When 2.0 gets HTTP 400 and 1.1 gets a different unusable Validate-Job HTTP
    // status (405, 500, 501), 1.1 passed the version check so Print-Job uses 1.1.
    for (const secondStatus of [405, 500, 501]) {
      await withMockPrinter({ supportedVersions: ["1.1"] }, async (mock) => {
        mock.nextResponse({ httpStatus: 400 });
        mock.nextResponse({ httpStatus: secondStatus });
        const printer = new Printer(mock.ippUrl);
        const job = await printer.print(trackedStream([PDF_BYTES]).stream);
        assert.deepEqual(mock.getJob(job.id).data, PDF_BYTES);
        assert.deepEqual(printer.version, { major: 1, minor: 1 });
        assert.deepEqual(
          mock.requests.map((r) => [
            r.decoded.operation,
            `${r.decoded.version.major}.${r.decoded.version.minor}`,
          ]),
          [
            [Operation.ValidateJob, "2.0"],
            [Operation.ValidateJob, "1.1"],
            [Operation.PrintJob, "1.1"],
          ],
        );
      });
    }
  });

  it("detects early response on 0-4 byte streams without documentFormat and avoids extra reader.read()", async () => {
    for (const payload of [new Uint8Array(0), Uint8Array.from([1, 2, 3, 4])]) {
      const { stream } = trackedStream(payload.byteLength > 0 ? [payload] : []);
      const printer = new Printer("ipp://printer.local/ipp/print", {
        fetch: async (_url, init) => {
          if (init.body instanceof ArrayBuffer) return okResponse(init.body);
          // Read only the IPP header and respond early before the document body finishes.
          const reader = init.body.getReader();
          const { value: head } = await reader.read();
          return okResponse(head);
        },
      });
      await assert.rejects(
        () => printer.print(stream),
        (err) =>
          err instanceof IppError &&
          /before the whole document was sent/.test(err.message),
        `expected early response error for ${payload.byteLength}-byte stream`,
      );
    }

    // Normal full drain of a 0-4 byte stream must not call reader.read() again after EOF.
    for (const payload of [new Uint8Array(0), Uint8Array.from([1, 2, 3, 4])]) {
      let readsAfterDone = 0;
      let doneSeen = false;
      let sentPayload = payload.byteLength === 0;
      const customStream = {
        getReader() {
          return {
            async read() {
              if (doneSeen) {
                readsAfterDone += 1;
                return { done: true, value: undefined };
              }
              if (!sentPayload) {
                sentPayload = true;
                return { done: false, value: payload };
              }
              doneSeen = true;
              return { done: true, value: undefined };
            },
            async cancel() {},
          };
        },
      };
      const received = [];
      const printer = new Printer("ipp://printer.local/ipp/print", {
        fetch: async (_url, init) => {
          if (init.body instanceof ArrayBuffer) return okResponse(init.body);
          const reader = init.body.getReader();
          const { value: head } = await reader.read();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            received.push(value);
          }
          return okResponse(head);
        },
      });
      const job = await printer.print(customStream);
      assert.equal(job.id, 7);
      assert.equal(readsAfterDone, 0);
      const total = received.reduce((n, c) => n + c.byteLength, 0);
      assert.equal(total, payload.byteLength);
    }

    // End-to-end over real HTTP: 0-byte and 4-byte streams without documentFormat succeed.
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl);
      for (const payload of [new Uint8Array(0), Uint8Array.from([1, 2, 3, 4])]) {
        const { stream } = trackedStream(payload.byteLength > 0 ? [payload] : []);
        const job = await printer.print(stream);
        assert.deepEqual(mock.getJob(job.id).data, payload);
        assert.equal(mock.getJob(job.id).documentFormat, "application/octet-stream");
      }
    });
  });

  it("reports a job answered before the whole stream was sent, and cancels the stream", async () => {
    // Answers from the first bytes of a request, whatever is still to come.
    const server = http.createServer((req, res) => {
      req.once("data", (chunk) => {
        const { operation, requestId } = decodeRequest(chunk);
        const job = {
          tag: DelimiterTag.JobAttributes,
          attributes: { "job-id": 9, "job-state": 3 },
        };
        sendIpp(res, {
          requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup(), ...(operation === Operation.PrintJob ? [job] : [])],
        });
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      let pulled = 0;
      let canceled = false;
      const stream = new ReadableStream(
        {
          pull(controller) {
            if (pulled++ > 0) return new Promise(() => {});
            controller.enqueue(PDF_BYTES);
          },
          cancel() {
            canceled = true;
          },
        },
        { highWaterMark: 0 },
      );
      const printer = new Printer(
        `ipp://127.0.0.1:${server.address().port}/ipp/print`,
      );
      await assert.rejects(
        () => printer.print(stream),
        (err) => {
          assert.ok(err instanceof IppError);
          assert.match(err.message, /before the whole document was sent/);
          // The job is there to look at or cancel.
          const [job] = getGroups(err.response, DelimiterTag.JobAttributes);
          assert.deepEqual(job["job-id"], [9]);
          return true;
        },
      );
      assert.equal(canceled, true);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("reports a stream's own error when it fails part way", async () => {
    await withMockPrinter(async (mock) => {
      const error = new Error("disk unplugged");
      for (const chunks of [0, 2]) {
        const { stream } = trackedStream([PDF_BYTES, PDF_BYTES, PDF_BYTES], {
          failAfter: { chunks, error },
        });
        await assert.rejects(
          () => new Printer(mock.ippUrl).print(stream),
          (err) => err === error,
        );
      }
      assert.equal(mock.jobs.size, 0);

      const text = new ReadableStream({
        start(controller) {
          controller.enqueue("not bytes");
          controller.close();
        },
      });
      await assert.rejects(() => new Printer(mock.ippUrl).print(text), TypeError);
    });
  });

  it("cancels the stream when the call is aborted, before or during the upload", async () => {
    const reason = new Error("changed my mind");
    const before = trackedStream([PDF_BYTES]);
    await assert.rejects(
      () =>
        new Printer("ipp://printer.local/ipp/print").print(before.stream, {
          signal: AbortSignal.abort(reason),
        }),
      (err) => err === reason,
    );
    assert.equal(before.used.canceled, true);

    // This fetch ignores its signal, as a custom one may.
    const during = trackedStream([PDF_BYTES, PDF_BYTES]);
    const controller = new AbortController();
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async (_url, init) => {
        if (init.body instanceof ArrayBuffer) return okResponse(init.body);
        setTimeout(() => controller.abort(reason), 10);
        return new Promise(() => {});
      },
    });
    await assert.rejects(
      () => printer.print(during.stream, { signal: controller.signal }),
      (err) => err === reason,
    );
    assert.equal(during.used.canceled, true);
    assert.equal(during.used.reason, reason);
  });

  it("sends nothing when asked for a charset it can't write", async () => {
    await withMockPrinter(async (mock) => {
      const printer = new Printer(mock.ippUrl);
      const latin1 = { "attributes-charset": "iso-8859-1" };
      const { stream, used } = trackedStream([PDF_BYTES]);
      for (const call of [
        () => printer.print(PDF_BYTES, { jobName: "é", operationAttributes: latin1 }),
        () => printer.print(stream, { operationAttributes: latin1 }),
        () =>
          printer.execute(Operation.GetJobs, [
            { tag: DelimiterTag.OperationAttributes, attributes: latin1 },
          ]),
      ]) {
        await assert.rejects(call, RangeError);
      }
      assert.equal(mock.requests.length, 0);
      assert.equal(used.canceled, true);
    });
  });

  it("execute() sends a stream once: a redirect or a refused version is an error", async () => {
    await withMockPrinter({ supportedVersions: ["1.1"] }, async (mock) => {
      mock.addRedirect("/old", { status: 308, location: "/ipp/print" });
      const groups = (printer) => [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: { "printer-uri": printer.uri },
        },
      ];

      const moved = new Printer(`${mock.baseIppUrl}/old`);
      await assert.rejects(
        () =>
          moved.execute(
            Operation.PrintJob,
            groups(moved),
            trackedStream([PDF_BYTES]).stream,
          ),
        (err) =>
          err instanceof IppHttpError &&
          err.status === 308 &&
          err.message.includes(mock.url),
      );

      // The refusal says which version to use, so the next stream gets through.
      const printer = new Printer(mock.ippUrl);
      const send = () =>
        printer.execute(
          Operation.PrintJob,
          groups(printer),
          trackedStream([PDF_BYTES]).stream,
        );
      await assert.rejects(
        send,
        (err) =>
          err instanceof IppError &&
          err.statusCode === StatusCode.ServerErrorVersionNotSupported,
      );
      assert.deepEqual(printer.version, { major: 1, minor: 1 });
      const response = await send();
      assert.equal(response.statusCode, StatusCode.SuccessfulOk);
      assert.deepEqual([...mock.jobs.values()].map((j) => j.data), [PDF_BYTES]);
    });
  });
});

describe("waiting for an answer", () => {
  it("ipp #85 and #88: waits as long as the printer takes unless given a timeout", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const TEN_MINUTES = 10 * 60 * 1000;
    let sent;
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: (_url, init) =>
        new Promise((resolve) => {
          setTimeout(() => resolve(okResponse(init.body)), TEN_MINUTES);
          sent();
        }),
    });
    const answerAfter = async (options, wait) => {
      const isSent = new Promise((resolve) => {
        sent = resolve;
      });
      const call = printer.print(PDF_BYTES, options);
      call.catch(() => {});
      await isSent;
      t.mock.timers.tick(wait);
      return call;
    };

    assert.equal((await answerAfter({}, TEN_MINUTES)).id, 7);
    const { signal } = new AbortController();
    assert.equal((await answerAfter({ signal }, TEN_MINUTES)).id, 7);
    await assert.rejects(
      () => answerAfter({ timeout: 5000 }, 5000),
      (err) => err.name === "TimeoutError",
    );
  });
});

describe("answers that aren't a plain success", () => {
  it("reports an IPP error even when the printer didn't return the request-id", async () => {
    await withMockPrinter(async (mock) => {
      mock.nextResponse({
        ippStatus: StatusCode.ClientErrorBadRequest,
        requestId: 0,
      });
      await assert.rejects(
        () => new Printer(mock.ippUrl).attributes(),
        (err) =>
          err instanceof IppError &&
          err.statusCode === StatusCode.ClientErrorBadRequest,
      );
    });
  });

  it("gives up on a printer that keeps offering another version", async () => {
    const versions = [];
    const printer = new Printer("ipp://printer.local/ipp/print", {
      fetch: async (_url, init) => {
        const { version } = decodeRequest(init.body);
        versions.push(`${version.major}.${version.minor}`);
        return okResponse(init.body, {
          version: { major: 3, minor: versions.length },
          statusCode: StatusCode.ServerErrorVersionNotSupported,
          groups: [okOpGroup()],
        });
      },
    });
    await assert.rejects(() => printer.attributes(), IppError);
    assert.deepEqual(versions, ["2.0", "3.1", "3.2", "1.1"]);
    assert.deepEqual(printer.version, { major: 2, minor: 0 });
  });

  it("stays where a redirect led while it changes version, without its credentials", async () => {
    const hops = [];
    const printer = new Printer("ipp://user:pass@printer-a.local/ipp/print", {
      fetch: async (url, init) => {
        hops.push([url, init.headers["Authorization"] !== undefined]);
        if (url.includes("printer-a")) {
          return new Response(null, {
            status: 307,
            headers: { Location: "http://printer-b.local:631/ipp/print" },
          });
        }
        const isOld = decodeRequest(init.body).version.major === 1;
        return okResponse(
          init.body,
          isOld
            ? {}
            : {
                version: { major: 1, minor: 1 },
                statusCode: StatusCode.ServerErrorVersionNotSupported,
              },
        );
      },
    });
    await printer.attributes();
    assert.deepEqual(hops, [
      ["http://printer-a.local:631/ipp/print", true],
      ["http://printer-b.local:631/ipp/print", false],
      ["http://printer-b.local:631/ipp/print", false],
    ]);
  });
});
