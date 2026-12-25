# ipp-fetch

<!-- Tests and Coverage populate from the badges branch on push to main; npm and provenance go live with the first release. -->
[![CI](https://github.com/andrewwetzel/ipp-fetch/actions/workflows/ci.yml/badge.svg)](https://github.com/andrewwetzel/ipp-fetch/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/andrewwetzel/ipp-fetch/badges/tests.json)](https://github.com/andrewwetzel/ipp-fetch/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/andrewwetzel/ipp-fetch/badges/coverage.json)](https://github.com/andrewwetzel/ipp-fetch/actions/workflows/ci.yml)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)
[![npm](https://img.shields.io/npm/v/ipp-fetch)](https://www.npmjs.com/package/ipp-fetch)
[![npm provenance](https://img.shields.io/badge/npm-provenance-brightgreen)](https://www.npmjs.com/package/ipp-fetch)

Zero-dependency TypeScript IPP/2.0 client over `fetch` for Node, Deno, Bun, and Cloudflare Workers.

## Install

```sh
npm install ipp-fetch
deno add npm:ipp-fetch
bun add ipp-fetch
```

## Examples

### Print a PDF

```ts
import { Printer } from "ipp-fetch";

const printer = new Printer("ipp://192.168.1.10/ipp/print");
const job = await printer.print(pdfBytes, { jobName: "invoice.pdf", copies: 2 });
console.log(job.id, job.stateName);
```

### Printer status

```ts
const status = await printer.attributes(["printer-state", "marker-names", "marker-levels"]);
console.log(status.stateName, status.supplies);
```

### List jobs

```ts
const jobs = await printer.jobs({ whichJobs: "not-completed" });
for (const j of jobs) console.log(j.id, j.name, j.stateName);
```

Also exported: `printer.validate()`, `printer.job(id)`, `printer.cancel(id)`, `printer.execute(op, groups, data)` for raw IPP (such as `Create-Job`/`Send-Document` or `CUPS-Get-Printers`), and `encode`/`decode`.

## Options

| Option | Where | Notes |
| --- | --- | --- |
| `fetch` | `Printer` | Custom `fetch` (for example, to trust a self-signed certificate). |
| `headers` | `Printer`, call | Extra HTTP headers (`Content-Type` is always `application/ipp`). |
| `signal` | `Printer`, call | `AbortSignal` to cancel a request. |
| `timeout` | `Printer`, call | Positive ms for the call (`0` throws `RangeError`; omit for no timeout). |
| `maxResponseBytes` | `Printer`, call | Max HTTP response body size in bytes (default `16777216`, 16 MiB). |
| `version` | `Printer`, call | IPP version to try first (default `2.0`; falls back if refused). |
| `language` | `Printer` | Natural language tag for printer messages (default `en-us`). |
| `requestingUserName` | `Printer`, call | Sent as `requesting-user-name`. |

## Migrating from `ipp`

Async/await over `fetch` instead of Node callbacks, `Uint8Array` instead of `Buffer`, and `jobs()` always returns an array:

```js
// ipp (callbacks)
printer.execute("Print-Job", { "operation-attributes-tag": { "job-name": "a.pdf", "document-format": "application/pdf" }, data: buf }, cb);
printer.execute("Get-Printer-Attributes", { "operation-attributes-tag": { "requested-attributes": ["printer-state"] } }, cb);
printer.execute("Get-Jobs", { "operation-attributes-tag": { "which-jobs": "not-completed" } }, cb);

// ipp-fetch (async/await)
const job = await printer.print(bytes, { jobName: "a.pdf" });
const status = await printer.attributes(["printer-state"]);
const jobs = await printer.jobs({ whichJobs: "not-completed" });
```

## Notes

- **Cloudflare Workers:** port 631 requires the `allow_custom_ports` compatibility flag and is never reachable on Cloudflare-proxied hostnames.
- **Self-signed `ipps://`:** pass a custom `fetch` configured with your own TLS trust settings (URL `user:pass@` credentials are sent as `Authorization: Basic`).
- **Not included:** printer discovery (mDNS/DNS-SD), document rendering, or an IPP server.
- **Built with AI, verified by CI:** unit tests, RFC 8010/8011 conformance, CUPS `ippeveprinter`/`ipptool`, and decoder fuzzing run on every push.
- **Tested on:** Node 20, 22, and 24, Deno 2, Bun, and the CUPS `ippeveprinter` reference printer (`ipptool` conformance) in CI.
- Security reports: [SECURITY.md](SECURITY.md). Releases: [RELEASING.md](RELEASING.md).
