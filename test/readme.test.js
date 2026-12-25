import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Printer } from "ipp-fetch";
import { withMockPrinter } from "./support/mock-printer.js";

const README_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "README.md",
);
const README = fs.readFileSync(README_PATH, "utf8");

const pdfBytes = new TextEncoder().encode(
  "%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n",
);

async function withExampleHost(fn) {
  await withMockPrinter(async (mock) => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (url, init) =>
      origFetch(
        String(url).replace("http://192.168.1.10:631", `http://127.0.0.1:${mock.port}`),
        init,
      );
    try {
      await fn(mock);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
}

describe("README examples", () => {
  it("README example: print a PDF", async () => {
    const snippet = [
      'import { Printer } from "ipp-fetch";',
      "",
      'const printer = new Printer("ipp://192.168.1.10/ipp/print");',
      'const job = await printer.print(pdfBytes, { jobName: "invoice.pdf", copies: 2 });',
      "console.log(job.id, job.stateName);",
    ].join("\n");
    assert.ok(README.includes(snippet), "README.md must match print example");

    await withExampleHost(async (mock) => {
      const printer = new Printer("ipp://192.168.1.10/ipp/print");
      const job = await printer.print(pdfBytes, { jobName: "invoice.pdf", copies: 2 });

      assert.equal(job.id, 1);
      assert.equal(job.stateName, "pending");
      assert.deepEqual(mock.getJob(1).data, pdfBytes);
      assert.equal(mock.getJob(1).documentFormat, "application/pdf");
    });
  });

  it("README example: printer status", async () => {
    const snippet = [
      'const status = await printer.attributes(["printer-state", "marker-names", "marker-levels"]);',
      "console.log(status.stateName, status.supplies);",
    ].join("\n");
    assert.ok(README.includes(snippet), "README.md must match status example");

    await withExampleHost(async () => {
      const printer = new Printer("ipp://192.168.1.10/ipp/print");
      const status = await printer.attributes(["printer-state", "marker-names", "marker-levels"]);

      assert.equal(status.stateName, "idle");
      assert.deepEqual(status.supplies, [{ name: "Black Toner", level: 85 }]);
    });
  });

  it("README example: list jobs", async () => {
    const snippet = [
      'const jobs = await printer.jobs({ whichJobs: "not-completed" });',
      "for (const j of jobs) console.log(j.id, j.name, j.stateName);",
    ].join("\n");
    assert.ok(README.includes(snippet), "README.md must match list jobs example");

    await withExampleHost(async () => {
      const printer = new Printer("ipp://192.168.1.10/ipp/print");
      await printer.print(pdfBytes, { jobName: "invoice.pdf" });
      const jobs = await printer.jobs({ whichJobs: "not-completed" });

      assert.equal(jobs.length, 1);
      const [j] = jobs;
      assert.equal(j.id, 1);
      assert.equal(j.name, "invoice.pdf");
      assert.equal(j.stateName, "pending");
    });
  });

  it("README has no unfilled placeholder text", () => {
    assert.doesNotMatch(
      README,
      /\(filled in/i,
      "README.md must not contain an unfilled '(filled in' placeholder",
    );
  });
});
