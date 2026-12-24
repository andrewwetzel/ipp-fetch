import http from "node:http";
import {
  DelimiterTag,
  IPP_UNSUPPORTED,
  JobState,
  Operation,
  PrinterState,
  StatusCode,
  decodeRequest,
  encodeResponse,
  getGroups,
} from "ipp-fetch";

const utf8Encoder = new TextEncoder();

const DEFAULT_DOCUMENT_FORMATS = [
  "application/pdf",
  "image/pwg-raster",
  "image/jpeg",
  "application/octet-stream",
];

const DEFAULT_SIDES = [
  "one-sided",
  "two-sided-long-edge",
  "two-sided-short-edge",
];

const DEFAULT_MEDIA = [
  "na_letter_8.5x11in",
  "iso_a4_210x297mm",
];

const DEFAULT_OPERATIONS = [
  Operation.PrintJob,
  Operation.ValidateJob,
  Operation.CreateJob,
  Operation.SendDocument,
  Operation.CancelJob,
  Operation.GetJobAttributes,
  Operation.GetJobs,
  Operation.GetPrinterAttributes,
  Operation.IdentifyPrinter,
];

const TERMINAL_JOB_STATES = new Set([
  JobState.Canceled,
  JobState.Aborted,
  JobState.Completed,
]);

const PRINTER_TARGET_OPERATIONS = new Set([
  Operation.GetPrinterAttributes,
  Operation.ValidateJob,
  Operation.PrintJob,
  Operation.CreateJob,
  Operation.GetJobs,
  Operation.IdentifyPrinter,
]);

const JOB_TARGET_OPERATIONS = new Set([
  Operation.GetJobAttributes,
  Operation.CancelJob,
  Operation.SendDocument,
]);

const ACTIVE_JOB_STATES = new Set([
  JobState.Pending,
  JobState.PendingHeld,
  JobState.Processing,
  JobState.ProcessingStopped,
]);

const PRINTER_DESCRIPTION_ATTRS = new Set([
  "printer-uri-supported",
  "uri-security-supported",
  "uri-authentication-supported",
  "printer-name",
  "printer-location",
  "printer-info",
  "printer-more-info",
  "printer-make-and-model",
  "printer-state",
  "printer-state-reasons",
  "printer-state-message",
  "ipp-versions-supported",
  "operations-supported",
  "multiple-document-jobs-supported",
  "charset-configured",
  "charset-supported",
  "natural-language-configured",
  "generated-natural-language-supported",
  "document-format-default",
  "document-format-supported",
  "printer-is-accepting-jobs",
  "queued-job-count",
  "color-supported",
  "pdl-override-supported",
  "printer-up-time",
  "compression-supported",
  "pages-per-minute",
  "pages-per-minute-color",
  "ipp-features-supported",
  "which-jobs-supported",
  "marker-names",
  "marker-colors",
  "marker-types",
  "marker-levels",
  "marker-low-levels",
  "marker-high-levels",
]);

const JOB_TEMPLATE_ATTRS = new Set([
  "copies-default",
  "copies-supported",
  "sides-default",
  "sides-supported",
  "media-default",
  "media-supported",
  "media-ready",
  "media-col-default",
  "media-col-ready",
  "media-col-supported",
  "page-ranges-supported",
  "print-quality-default",
  "print-quality-supported",
  "orientation-requested-default",
  "orientation-requested-supported",
  "print-color-mode-default",
  "print-color-mode-supported",
  "printer-resolution-default",
  "printer-resolution-supported",
  "finishings-default",
  "finishings-supported",
]);

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function encodeBase64Utf8(text) {
  const bytes = utf8Encoder.encode(text);
  let out = "";
  for (let i = 0; i < bytes.byteLength; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.byteLength;
    const has2 = i + 2 < bytes.byteLength;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >>> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >>> 12) & 0x3f];
    out += has1 ? BASE64_ALPHABET[(triple >>> 6) & 0x3f] : "=";
    out += has2 ? BASE64_ALPHABET[triple & 0x3f] : "=";
  }
  return out;
}

function toBytes(input) {
  if (input === undefined) return new Uint8Array(0);
  if (typeof input === "string") return utf8Encoder.encode(input);
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return new Uint8Array(input);
}

function parseVersionString(text) {
  const [maj, min] = String(text).split(".");
  return { major: Number(maj), minor: Number(min) };
}

function formatVersion(version) {
  return `${version.major}.${version.minor}`;
}

export async function readHttpBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const u8 = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    chunks.push(u8);
    total += u8.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function okOpGroup(message = "successful-ok", charset = "utf-8", language = "en-us") {
  const attributes = {
    "attributes-charset": charset,
    "attributes-natural-language": language,
  };
  if (message !== undefined) {
    attributes["status-message"] = message;
  }
  return {
    tag: DelimiterTag.OperationAttributes,
    attributes,
  };
}

export function sendIpp(res, responseInput, httpStatus = 200) {
  const wire = encodeResponse(responseInput);
  res.writeHead(httpStatus, {
    "Content-Type": "application/ipp",
    "Content-Length": String(wire.byteLength),
  });
  res.end(wire);
}

export function filterJobAttributes(attrs, requested) {
  // RFC 8011 §4.2.6.1: omitting requested-attributes returns only job-id and job-uri.
  const allowed =
    requested && requested.length > 0
      ? new Set(requested)
      : new Set(["job-id", "job-uri"]);
  if (allowed.has("all")) return attrs;
  const out = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (allowed.has(k)) out[k] = v;
  }
  return out;
}

export async function withMockServer(handler, fn) {
  const server = http.createServer(async (req, res) => {
    try {
      const rawBody = await readHttpBody(req);
      await handler(req, res, rawBody);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "text/plain" });
      }
      res.end(String(err));
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = address.port;
  const baseHttpUrl = `http://127.0.0.1:${port}`;

  try {
    return await fn({ port, baseHttpUrl, server });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

function defaultReasonsForState(state) {
  switch (state) {
    case JobState.Pending:
      return ["none"];
    case JobState.PendingHeld:
      return ["job-incoming"];
    case JobState.Processing:
      return ["job-printing"];
    case JobState.ProcessingStopped:
      return ["job-stopped"];
    case JobState.Canceled:
      return ["job-canceled-by-user"];
    case JobState.Aborted:
      return ["aborted-by-system"];
    case JobState.Completed:
      return ["job-completed-successfully"];
    default:
      return ["none"];
  }
}

export class MockPrinter {
  constructor(options = {}) {
    this.options = options;
    this.printerPath = options.path ?? "/ipp/print";
    this.printerName = options.name ?? "mock-ipp-printer";
    this.printerInfo = options.info ?? "Mock IPP Everywhere Printer";
    this.makeAndModel = options.makeAndModel ?? "Mock Printer 2000";
    this.location = options.location ?? "Test Bench";
    this.supportedVersions = [...(options.supportedVersions ?? ["1.1", "2.0"])];
    // Some older printers refuse an IPP version with an HTTP error, not 0x0503.
    this.unsupportedVersionHttpStatus = options.unsupportedVersionHttpStatus ?? null;
    this.documentFormatsSupported = [
      ...(options.documentFormatsSupported ?? DEFAULT_DOCUMENT_FORMATS),
    ];
    this.sidesSupported = [...(options.sidesSupported ?? DEFAULT_SIDES)];
    this.mediaSupported = [...(options.mediaSupported ?? DEFAULT_MEDIA)];
    this.colorSupported = options.colorSupported ?? true;
    this.maxCopies = options.maxCopies ?? 99;
    this.printerState = options.printerState ?? PrinterState.Idle;
    this.printerStateReasons = [...(options.printerStateReasons ?? ["none"])];
    this.printerStateMessage = options.printerStateMessage;
    this.isAcceptingJobs = options.isAcceptingJobs ?? true;
    this.enforceJobOwnership = options.enforceJobOwnership ?? true;
    this.defaultJobState = options.defaultJobState ?? JobState.Pending;
    this.charsetSupported = [...(options.charsetSupported ?? ["utf-8", "us-ascii"])];
    this.naturalLanguageConfigured = options.language ?? "en-us";
    this.startedAt = Date.now();

    this.requests = [];
    this.jobs = new Map();
    this.nextJobId = options.startJobId ?? 1;
    this.nextCompletedSeq = 1;

    this.queuedFaults = [];
    this.persistentFault = null;
    this.authConfig = options.auth ?? null;
    this.redirects = new Map();
    if (options.redirects) {
      for (const [route, spec] of Object.entries(options.redirects)) {
        this.redirects.set(route, spec);
      }
    }

    this.activeTimers = new Set();
    this.server = null;
    this.port = 0;
  }

  get baseHttpUrl() {
    return `http://127.0.0.1:${this.port}`;
  }

  get baseIppUrl() {
    return `ipp://127.0.0.1:${this.port}`;
  }

  get url() {
    return `${this.baseHttpUrl}${this.printerPath}`;
  }

  get ippUrl() {
    return `${this.baseIppUrl}${this.printerPath}`;
  }

  async start() {
    if (this.server) return this;
    this.server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    await new Promise((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.port = this.server.address().port;
    return this;
  }

  async close() {
    for (const timer of this.activeTimers) {
      clearTimeout(timer);
    }
    this.activeTimers.clear();
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    srv.closeAllConnections?.();
    await new Promise((resolve) => srv.close(resolve));
  }

  nextResponse(fault) {
    this.queuedFaults.push(fault);
    return this;
  }

  setFault(fault) {
    this.persistentFault = fault;
    return this;
  }

  clearFault() {
    this.persistentFault = null;
    this.queuedFaults.length = 0;
    return this;
  }

  setAuth(config) {
    this.authConfig = config;
    return this;
  }

  clearAuth() {
    this.authConfig = null;
    return this;
  }

  addRedirect(routePath, spec) {
    this.redirects.set(routePath, spec);
    return this;
  }

  clearRedirects() {
    this.redirects.clear();
    return this;
  }

  seedJob(spec = {}) {
    const id = spec.id ?? this.nextJobId++;
    if (id >= this.nextJobId) this.nextJobId = id + 1;
    const state = spec.state ?? this.defaultJobState;
    const upTime = this.upTimeSeconds();
    const job = {
      id,
      uri: `${this.baseIppUrl}/jobs/${id}`,
      name: spec.name ?? `job-${id}`,
      user: spec.user ?? "anonymous",
      state,
      stateReasons: spec.stateReasons
        ? [...spec.stateReasons]
        : defaultReasonsForState(state),
      stateMessage: spec.stateMessage,
      documentFormat: spec.documentFormat ?? "application/pdf",
      documentName: spec.documentName,
      jobAttributes: { ...(spec.jobAttributes ?? {}) },
      data: toBytes(spec.data),
      cancelMessage: spec.cancelMessage,
      timeAtCreation: upTime,
      timeAtProcessing:
        state === JobState.Processing || TERMINAL_JOB_STATES.has(state)
          ? upTime
          : undefined,
      timeAtCompleted: TERMINAL_JOB_STATES.has(state) ? upTime : undefined,
      completedSeq: TERMINAL_JOB_STATES.has(state)
        ? this.nextCompletedSeq++
        : undefined,
    };
    this.jobs.set(id, job);
    return job;
  }

  getJob(id) {
    return this.jobs.get(id);
  }

  setJobState(id, state, stateReasons, stateMessage) {
    const job = this.jobs.get(id);
    if (!job) throw new Error(`MockPrinter: job ${id} does not exist`);
    job.state = state;
    job.stateReasons = stateReasons
      ? [...stateReasons]
      : defaultReasonsForState(state);
    if (stateMessage !== undefined) {
      job.stateMessage = stateMessage;
    }
    const upTime = this.upTimeSeconds();
    if (state === JobState.Processing && job.timeAtProcessing === undefined) {
      job.timeAtProcessing = upTime;
    }
    if (TERMINAL_JOB_STATES.has(state)) {
      if (job.timeAtCompleted === undefined) {
        job.timeAtCompleted = upTime;
      }
      if (job.completedSeq === undefined) {
        job.completedSeq = this.nextCompletedSeq++;
      }
    }
    return job;
  }

  upTimeSeconds() {
    return Math.max(1, Math.floor((Date.now() - this.startedAt) / 1000));
  }

  highestSupportedVersion() {
    const parsed = this.supportedVersions.map(parseVersionString);
    parsed.sort((a, b) => (a.major - b.major) || (a.minor - b.minor));
    return parsed[parsed.length - 1] ?? { major: 1, minor: 1 };
  }

  closestSupportedVersion(requested) {
    const parsed = this.supportedVersions.map(parseVersionString);
    if (parsed.length === 0) return { major: 1, minor: 1 };
    const reqNum = requested.major * 256 + requested.minor;
    parsed.sort((a, b) => {
      const aNum = a.major * 256 + a.minor;
      const bNum = b.major * 256 + b.minor;
      const dist = Math.abs(aNum - reqNum) - Math.abs(bNum - reqNum);
      return dist !== 0 ? dist : aNum - bNum;
    });
    return parsed[0];
  }

  resolveResponseVersion(requested) {
    const parsed = this.supportedVersions.map(parseVersionString);
    const sameMajor = parsed.filter((v) => v.major === requested.major);
    if (sameMajor.length === 0) return null;
    const exact = sameMajor.find((v) => v.minor === requested.minor);
    if (exact) return exact;
    // RFC 8011 §4.1.8: accept same-major unsupported-minor and respond with
    // the closest supported minor version for that major.
    sameMajor.sort((a, b) => {
      const dist =
        Math.abs(a.minor - requested.minor) -
        Math.abs(b.minor - requested.minor);
      return dist !== 0 ? dist : a.minor - b.minor;
    });
    return sameMajor[0];
  }

  sleep(ms, req) {
    if (!ms || ms <= 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const onClose = () => {
        clearTimeout(timer);
        this.activeTimers.delete(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        this.activeTimers.delete(timer);
        req?.off?.("close", onClose);
        resolve(true);
      }, ms);
      this.activeTimers.add(timer);
      req?.once?.("close", onClose);
    });
  }

  consumeFault() {
    if (this.queuedFaults.length > 0) {
      return this.queuedFaults.shift();
    }
    return this.persistentFault;
  }

  checkAuth(req) {
    if (!this.authConfig) return true;
    const header = req.headers["authorization"];
    const expected = `Basic ${encodeBase64Utf8(`${this.authConfig.username}:${this.authConfig.password}`)}`;
    return header === expected;
  }

  async handleHttpRequest(req, res) {
    try {
      const rawBody = await readHttpBody(req);
      let decoded = null;
      let decodeError = null;
      if (rawBody.byteLength > 0) {
        try {
          decoded = decodeRequest(rawBody);
        } catch (err) {
          decodeError = err;
        }
      }

      const record = {
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        rawBody,
        decoded,
        decodeError,
      };
      this.requests.push(record);

      const fault = this.consumeFault();

      if (fault?.delayMs) {
        const stillOpen = await this.sleep(fault.delayMs, req);
        if (!stillOpen || res.destroyed || res.writableEnded) return;
      }

      if (fault?.handler) {
        await fault.handler(req, res, rawBody, { decoded, printer: this });
        return;
      }

      // Redirect routes take effect before normal IPP handling unless fault overrides HTTP status
      if (fault?.httpStatus !== undefined) {
        const headers = { ...(fault.headers ?? {}) };
        if (fault.contentType !== undefined) {
          if (fault.contentType !== null) {
            headers["Content-Type"] = fault.contentType;
          }
        } else if (fault.body !== undefined && !headers["Content-Type"]) {
          headers["Content-Type"] = "text/plain";
        }
        const bodyBytes = toBytes(fault.body);
        if (bodyBytes.byteLength > 0 && !headers["Content-Length"]) {
          headers["Content-Length"] = String(bodyBytes.byteLength);
        }
        if (fault.httpStatusText !== undefined) {
          res.writeHead(fault.httpStatus, fault.httpStatusText, headers);
        } else {
          res.writeHead(fault.httpStatus, headers);
        }
        res.end(bodyBytes);
        return;
      }

      const redirectSpec = this.redirects.get(req.url);
      if (redirectSpec) {
        const headers = {};
        if (redirectSpec.location !== undefined) {
          headers["Location"] = redirectSpec.location;
        }
        if (redirectSpec.statusText !== undefined) {
          res.writeHead(redirectSpec.status, redirectSpec.statusText, headers);
        } else {
          res.writeHead(redirectSpec.status, headers);
        }
        res.end();
        return;
      }

      if (!this.checkAuth(req)) {
        const realm = this.authConfig.realm ?? "IPP";
        res.writeHead(401, "Unauthorized", {
          "Content-Type": "text/plain",
          "WWW-Authenticate": `Basic realm="${realm}"`,
        });
        res.end("Authentication required");
        return;
      }

      if (fault?.rawBody !== undefined) {
        const rawBytes = toBytes(fault.rawBody);
        await this.writeRawResponse(req, res, rawBytes, fault);
        return;
      }

      // RFC 8010 §4: IPP requests use HTTP POST with Content-Type application/ipp.
      if (req.method !== "POST") {
        res.writeHead(405, "Method Not Allowed", {
          Allow: "POST",
          "Content-Type": "text/plain",
        });
        res.end("IPP requires HTTP POST");
        return;
      }

      const contentTypeHeader = String(req.headers["content-type"] ?? "");
      const mediaType = contentTypeHeader.split(";", 1)[0].trim().toLowerCase();
      if (mediaType !== "application/ipp") {
        res.writeHead(415, "Unsupported Media Type", {
          "Content-Type": "text/plain",
        });
        res.end("IPP requires Content-Type: application/ipp");
        return;
      }

      if (
        decoded &&
        this.unsupportedVersionHttpStatus !== null &&
        !this.resolveResponseVersion(decoded.version)
      ) {
        res.writeHead(this.unsupportedVersionHttpStatus, {
          "Content-Type": "text/plain",
        });
        res.end("Bad request");
        return;
      }

      let responseSpec;
      if (decodeError || !decoded) {
        responseSpec = {
          version: this.highestSupportedVersion(),
          requestId: 0,
          statusCode: StatusCode.ClientErrorBadRequest,
          groups: [okOpGroup("malformed IPP request")],
        };
      } else {
        responseSpec = this.dispatchIpp(decoded, fault);
      }

      if (fault?.requestId !== undefined) {
        responseSpec = {
          ...responseSpec,
          requestId:
            typeof fault.requestId === "function"
              ? fault.requestId(decoded?.requestId ?? 0)
              : fault.requestId,
        };
      }

      let wire = encodeResponse(responseSpec);
      if (fault?.truncateBytes !== undefined) {
        wire = wire.slice(0, Math.max(0, fault.truncateBytes));
      }

      await this.writeRawResponse(req, res, wire, fault);
    } catch (err) {
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(500, { "Content-Type": "text/plain" });
      }
      if (!res.writableEnded && !res.destroyed) {
        res.end(String(err));
      }
    }
  }

  async writeRawResponse(req, res, wire, fault) {
    const headers = { ...(fault?.headers ?? {}) };
    if (fault?.contentType === undefined) {
      headers["Content-Type"] = "application/ipp";
    } else if (fault.contentType !== null) {
      headers["Content-Type"] = fault.contentType;
    }

    if (fault?.truncateMidStream !== undefined) {
      const cut = Math.max(0, Math.min(fault.truncateMidStream, wire.byteLength));
      if (fault.chunked) {
        headers["Transfer-Encoding"] = "chunked";
      } else {
        headers["Content-Length"] = String(Math.max(wire.byteLength, cut + 16));
      }
      res.writeHead(200, headers);
      if (cut > 0) {
        res.write(wire.subarray(0, cut));
      }
      await this.sleep(5, req);
      res.destroy();
      return;
    }

    if (fault?.chunked) {
      const chunkCfg = typeof fault.chunked === "object" ? fault.chunked : {};
      const chunkSize = Math.max(1, chunkCfg.chunkSize ?? 11);
      const chunkDelayMs = chunkCfg.chunkDelayMs ?? 0;
      headers["Transfer-Encoding"] = "chunked";
      res.writeHead(200, headers);
      res.flushHeaders?.();

      for (let offset = 0; offset < wire.byteLength; offset += chunkSize) {
        if (res.destroyed || res.writableEnded) return;
        const piece = wire.subarray(offset, Math.min(offset + chunkSize, wire.byteLength));
        res.write(piece);
        if (chunkDelayMs > 0 && offset + chunkSize < wire.byteLength) {
          const stillOpen = await this.sleep(chunkDelayMs, req);
          if (!stillOpen || res.destroyed || res.writableEnded) return;
        }
      }
      if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
      return;
    }

    headers["Content-Length"] = String(wire.byteLength);
    res.writeHead(200, headers);
    res.end(wire);
  }

  dispatchIpp(req, fault) {
    const reqVersion = formatVersion(req.version);

    if (fault?.ippStatus !== undefined) {
      const groups = [okOpGroup(fault.statusMessage ?? "injected status")];
      if (fault.extraGroups) groups.push(...fault.extraGroups);
      return {
        version: fault.version ?? req.version,
        requestId: req.requestId,
        statusCode: fault.ippStatus,
        groups,
      };
    }

    // RFC 8011 §4.1.8: accept same-major unsupported-minor (answering with the
    // closest supported minor), and reject unsupported major versions with 0x0503.
    const responseVersion = this.resolveResponseVersion(req.version);
    if (!responseVersion) {
      return {
        version: this.closestSupportedVersion(req.version),
        requestId: req.requestId,
        statusCode: StatusCode.ServerErrorVersionNotSupported,
        groups: [okOpGroup(`IPP version ${reqVersion} is not supported`)],
      };
    }

    const effectiveReq =
      responseVersion.major === req.version.major &&
      responseVersion.minor === req.version.minor
        ? req
        : { ...req, version: responseVersion };

    // RFC 8011 §4.1.2: request-id must be in 1..2^31-1
    if (!Number.isInteger(req.requestId) || req.requestId < 1) {
      return {
        version: responseVersion,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorBadRequest,
        groups: [okOpGroup("request-id must be >= 1")],
      };
    }

    // RFC 8011 §4.1.4: operation-attributes-tag first, with attributes-charset
    // first and attributes-natural-language second.
    const firstGroup = req.groups[0];
    if (!firstGroup || firstGroup.tag !== DelimiterTag.OperationAttributes) {
      return {
        version: responseVersion,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorBadRequest,
        groups: [okOpGroup("missing operation-attributes-tag")],
      };
    }

    const opKeys = Object.keys(firstGroup.attributes);
    if (
      opKeys[0] !== "attributes-charset" ||
      opKeys[1] !== "attributes-natural-language"
    ) {
      return {
        version: responseVersion,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorBadRequest,
        groups: [
          okOpGroup(
            "attributes-charset must be first and attributes-natural-language must be second",
          ),
        ],
      };
    }

    const charset = firstGroup.attributes["attributes-charset"]?.[0];
    if (typeof charset !== "string" || !this.charsetSupported.includes(charset.toLowerCase())) {
      return {
        version: responseVersion,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorCharsetNotSupported,
        groups: [okOpGroup(`unsupported charset ${String(charset)}`)],
      };
    }
    const responseCharset = charset.toLowerCase();

    const opAttrs = firstGroup.attributes;
    // RFC 8011 §4.1.5: validate required operation target attributes.
    if (PRINTER_TARGET_OPERATIONS.has(req.operation)) {
      const printerUri = opAttrs["printer-uri"]?.[0];
      if (typeof printerUri !== "string" || printerUri.length === 0) {
        return {
          version: responseVersion,
          requestId: req.requestId,
          statusCode: StatusCode.ClientErrorBadRequest,
          groups: [
            okOpGroup(
              "missing required printer-uri operation attribute",
              responseCharset,
            ),
          ],
        };
      }
    } else if (JOB_TARGET_OPERATIONS.has(req.operation)) {
      const jobUri = opAttrs["job-uri"]?.[0];
      const printerUri = opAttrs["printer-uri"]?.[0];
      const jobId = opAttrs["job-id"]?.[0];
      const hasJobUri = typeof jobUri === "string" && jobUri.length > 0;
      const hasPrinterAndId =
        typeof printerUri === "string" &&
        printerUri.length > 0 &&
        typeof jobId === "number";
      if (!hasJobUri && !hasPrinterAndId) {
        return {
          version: responseVersion,
          requestId: req.requestId,
          statusCode: StatusCode.ClientErrorBadRequest,
          groups: [
            okOpGroup(
              "missing required job target (job-uri or printer-uri + job-id)",
              responseCharset,
            ),
          ],
        };
      }
    }

    let result;
    switch (req.operation) {
      case Operation.GetPrinterAttributes:
        result = this.handleGetPrinterAttributes(effectiveReq, opAttrs);
        break;
      case Operation.ValidateJob:
        result = this.handleValidateJob(effectiveReq, opAttrs);
        break;
      case Operation.PrintJob:
        result = this.handlePrintJob(effectiveReq, opAttrs);
        break;
      case Operation.CreateJob:
        result = this.handleCreateJob(effectiveReq, opAttrs);
        break;
      case Operation.SendDocument:
        result = this.handleSendDocument(effectiveReq, opAttrs);
        break;
      case Operation.GetJobs:
        result = this.handleGetJobs(effectiveReq, opAttrs);
        break;
      case Operation.GetJobAttributes:
        result = this.handleGetJobAttributes(effectiveReq, opAttrs);
        break;
      case Operation.CancelJob:
        result = this.handleCancelJob(effectiveReq, opAttrs);
        break;
      case Operation.IdentifyPrinter:
        result = {
          version: responseVersion,
          requestId: req.requestId,
          statusCode: StatusCode.SuccessfulOk,
          groups: [okOpGroup("successful-ok", responseCharset)],
        };
        break;
      default:
        result = {
          version: responseVersion,
          requestId: req.requestId,
          statusCode: StatusCode.ServerErrorOperationNotSupported,
          groups: [
            okOpGroup(
              `operation 0x${req.operation.toString(16)} not supported`,
              responseCharset,
            ),
          ],
        };
        break;
    }

    // RFC 8011 §4.1.4.1: echo the client's validated attributes-charset in the response.
    if (
      result.groups[0]?.tag === DelimiterTag.OperationAttributes &&
      result.groups[0].attributes["attributes-charset"] !== responseCharset
    ) {
      return {
        ...result,
        groups: [
          {
            ...result.groups[0],
            attributes: {
              ...result.groups[0].attributes,
              "attributes-charset": responseCharset,
            },
          },
          ...result.groups.slice(1),
        ],
      };
    }
    return result;
  }

  buildAllPrinterAttributes() {
    const queuedCount = [...this.jobs.values()].filter((j) =>
      ACTIVE_JOB_STATES.has(j.state),
    ).length;

    const attrs = {
      "printer-uri-supported": [this.ippUrl],
      "uri-security-supported": ["none"],
      "uri-authentication-supported": [this.authConfig ? "basic" : "none"],
      "printer-name": this.printerName,
      "printer-info": this.printerInfo,
      "printer-make-and-model": this.makeAndModel,
      "printer-location": this.location,
      "printer-more-info": `${this.baseHttpUrl}/`,
      "printer-state": this.printerState,
      "printer-state-reasons": [...this.printerStateReasons],
      ...(this.printerStateMessage !== undefined
        ? { "printer-state-message": this.printerStateMessage }
        : {}),
      "printer-is-accepting-jobs": this.isAcceptingJobs,
      "queued-job-count": queuedCount,
      "color-supported": this.colorSupported,
      "pages-per-minute": 20,
      ...(this.colorSupported ? { "pages-per-minute-color": 10 } : {}),
      "ipp-versions-supported": [...this.supportedVersions],
      "operations-supported": [...DEFAULT_OPERATIONS],
      "multiple-document-jobs-supported": false,
      "charset-configured": "utf-8",
      "charset-supported": [...this.charsetSupported],
      "natural-language-configured": this.naturalLanguageConfigured,
      "generated-natural-language-supported": [this.naturalLanguageConfigured],
      "document-format-default": "application/octet-stream",
      "document-format-supported": [...this.documentFormatsSupported],
      "pdl-override-supported": "attempted",
      "compression-supported": ["none"],
      "printer-up-time": this.upTimeSeconds(),
      "ipp-features-supported": ["ipp-everywhere"],
      "which-jobs-supported": ["completed", "not-completed", "all"],
      "copies-default": 1,
      "copies-supported": { min: 1, max: this.maxCopies },
      "sides-default": "one-sided",
      "sides-supported": [...this.sidesSupported],
      "media-default": this.mediaSupported[0] ?? "na_letter_8.5x11in",
      "media-supported": [...this.mediaSupported],
      "media-ready": [...this.mediaSupported],
      "media-col-default": {
        "media-size": { "x-dimension": 21590, "y-dimension": 27940 },
        "media-source": "main",
        "media-type": "stationery",
      },
      "media-col-ready": {
        "media-size": { "x-dimension": 21590, "y-dimension": 27940 },
        "media-source": "main",
        "media-type": "stationery",
      },
      "media-col-supported": ["media-size", "media-source", "media-type"],
      "page-ranges-supported": true,
      "print-quality-default": 4,
      "print-quality-supported": [3, 4, 5],
      "orientation-requested-default": 3,
      "orientation-requested-supported": [3, 4, 5, 6],
      "print-color-mode-default": this.colorSupported ? "auto" : "monochrome",
      "print-color-mode-supported": this.colorSupported
        ? ["auto", "color", "monochrome"]
        : ["monochrome"],
      "printer-resolution-default": { x: 600, y: 600, units: "dpi" },
      "printer-resolution-supported": [
        { x: 300, y: 300, units: "dpi" },
        { x: 600, y: 600, units: "dpi" },
      ],
      "finishings-default": 3,
      "finishings-supported": [3],
      "marker-names": ["Black Toner"],
      "marker-colors": ["#000000"],
      "marker-types": ["toner"],
      "marker-levels": [85],
      "marker-low-levels": [10],
      "marker-high-levels": [100],
    };
    return attrs;
  }

  handleGetPrinterAttributes(req, opAttrs) {
    const allAttrs = this.buildAllPrinterAttributes();
    const requested = opAttrs["requested-attributes"];
    if (!requested || requested.length === 0 || requested.includes("all")) {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.SuccessfulOk,
        groups: [
          okOpGroup(),
          { tag: DelimiterTag.PrinterAttributes, attributes: allAttrs },
        ],
      };
    }

    const filtered = {};
    for (const name of requested) {
      if (name === "printer-description") {
        for (const k of PRINTER_DESCRIPTION_ATTRS) {
          if (Object.prototype.hasOwnProperty.call(allAttrs, k)) {
            filtered[k] = allAttrs[k];
          }
        }
      } else if (name === "job-template") {
        for (const k of JOB_TEMPLATE_ATTRS) {
          if (Object.prototype.hasOwnProperty.call(allAttrs, k)) {
            filtered[k] = allAttrs[k];
          }
        }
      } else if (Object.prototype.hasOwnProperty.call(allAttrs, name)) {
        filtered[name] = allAttrs[name];
      }
    }

    return {
      version: req.version,
      requestId: req.requestId,
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        okOpGroup(),
        { tag: DelimiterTag.PrinterAttributes, attributes: filtered },
      ],
    };
  }

  validateJobRequest(opAttrs, jobAttrs) {
    const unsupported = {};
    const docFormat = opAttrs["document-format"]?.[0];
    if (
      docFormat !== undefined &&
      !this.documentFormatsSupported.includes(docFormat)
    ) {
      return {
        statusCode: StatusCode.ClientErrorDocumentFormatNotSupported,
        statusMessage: `document-format "${String(docFormat)}" is not supported`,
        unsupported: { "document-format": docFormat },
      };
    }

    const colorModes = this.colorSupported
      ? ["auto", "color", "monochrome"]
      : ["monochrome"];

    for (const [name, values] of Object.entries(jobAttrs ?? {})) {
      const first = values[0];
      switch (name) {
        case "copies": {
          if (
            typeof first !== "number" ||
            !Number.isInteger(first) ||
            first < 1 ||
            first > this.maxCopies
          ) {
            unsupported[name] = values;
          }
          break;
        }
        case "sides": {
          if (typeof first !== "string" || !this.sidesSupported.includes(first)) {
            unsupported[name] = values;
          }
          break;
        }
        case "media": {
          if (typeof first !== "string" || !this.mediaSupported.includes(first)) {
            unsupported[name] = values;
          }
          break;
        }
        case "print-quality": {
          if (typeof first !== "number" || ![3, 4, 5].includes(first)) {
            unsupported[name] = values;
          }
          break;
        }
        case "orientation-requested": {
          if (typeof first !== "number" || ![3, 4, 5, 6].includes(first)) {
            unsupported[name] = values;
          }
          break;
        }
        case "print-color-mode": {
          if (typeof first !== "string" || !colorModes.includes(first)) {
            unsupported[name] = values;
          }
          break;
        }
        case "page-ranges": {
          const invalid = values.some(
            (v) =>
              typeof v !== "object" ||
              v === null ||
              typeof v.min !== "number" ||
              typeof v.max !== "number" ||
              v.min < 1 ||
              v.max < v.min,
          );
          if (invalid) unsupported[name] = values;
          break;
        }
        case "media-col":
        case "finishings":
        case "number-up":
        case "job-priority":
        case "job-hold-until":
        case "printer-resolution":
          break;
        default:
          unsupported[name] = IPP_UNSUPPORTED;
          break;
      }
    }

    const hasUnsupported = Object.keys(unsupported).length > 0;
    if (!hasUnsupported) {
      return {
        statusCode: StatusCode.SuccessfulOk,
        statusMessage: "successful-ok",
        unsupported: null,
      };
    }

    const fidelity = opAttrs["ipp-attribute-fidelity"]?.[0] === true;
    if (fidelity) {
      return {
        statusCode: StatusCode.ClientErrorAttributesOrValuesNotSupported,
        statusMessage: "unsupported job attributes or values",
        unsupported,
      };
    }

    return {
      statusCode: StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes,
      statusMessage: "ignored or substituted unsupported attributes",
      unsupported,
    };
  }

  handleValidateJob(req, opAttrs) {
    const jobAttrs = getGroups(req, DelimiterTag.JobAttributes)[0] ?? {};
    const verdict = this.validateJobRequest(opAttrs, jobAttrs);
    const groups = [okOpGroup(verdict.statusMessage)];
    if (verdict.unsupported) {
      groups.push({
        tag: DelimiterTag.UnsupportedAttributes,
        attributes: verdict.unsupported,
      });
    }
    return {
      version: req.version,
      requestId: req.requestId,
      statusCode: verdict.statusCode,
      groups,
    };
  }

  buildJobAttrsObject(job) {
    const attrs = {
      "job-id": job.id,
      "job-uri": job.uri,
      "job-printer-uri": this.ippUrl,
      "job-printer-up-time": this.upTimeSeconds(),
      "job-name": job.name,
      "job-originating-user-name": job.user,
      "job-state": job.state,
      "job-state-reasons": [...job.stateReasons],
      "document-format": job.documentFormat,
      "time-at-creation": job.timeAtCreation,
    };
    if (job.stateMessage !== undefined) {
      attrs["job-state-message"] = job.stateMessage;
    }
    if (job.timeAtProcessing !== undefined) {
      attrs["time-at-processing"] = job.timeAtProcessing;
    }
    if (job.timeAtCompleted !== undefined) {
      attrs["time-at-completed"] = job.timeAtCompleted;
    }
    return attrs;
  }

  handlePrintJob(req, opAttrs) {
    if (!this.isAcceptingJobs) {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.ServerErrorNotAcceptingJobs,
        groups: [okOpGroup("printer is not accepting jobs")],
      };
    }

    const jobAttrs = getGroups(req, DelimiterTag.JobAttributes)[0] ?? {};
    const verdict = this.validateJobRequest(opAttrs, jobAttrs);
    if (verdict.statusCode >= 0x0400) {
      const groups = [okOpGroup(verdict.statusMessage)];
      if (verdict.unsupported) {
        groups.push({
          tag: DelimiterTag.UnsupportedAttributes,
          attributes: verdict.unsupported,
        });
      }
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: verdict.statusCode,
        groups,
      };
    }

    const user = opAttrs["requesting-user-name"]?.[0] ?? "anonymous";
    const name = opAttrs["job-name"]?.[0] ?? "untitled";
    const documentFormat =
      opAttrs["document-format"]?.[0] ?? "application/octet-stream";
    const documentName = opAttrs["document-name"]?.[0];

    const job = this.seedJob({
      name: typeof name === "string" ? name : name.value,
      user: typeof user === "string" ? user : user.value,
      state: this.defaultJobState,
      documentFormat,
      documentName,
      jobAttributes: jobAttrs,
      data: req.data,
    });

    const groups = [
      okOpGroup(verdict.statusMessage),
      ...(verdict.unsupported
        ? [
            {
              tag: DelimiterTag.UnsupportedAttributes,
              attributes: verdict.unsupported,
            },
          ]
        : []),
      {
        tag: DelimiterTag.JobAttributes,
        attributes: {
          "job-id": job.id,
          "job-uri": job.uri,
          "job-name": job.name,
          "job-state": job.state,
          "job-state-reasons": [...job.stateReasons],
        },
      },
    ];

    return {
      version: req.version,
      requestId: req.requestId,
      statusCode: verdict.statusCode,
      groups,
    };
  }

  handleCreateJob(req, opAttrs) {
    if (!this.isAcceptingJobs) {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.ServerErrorNotAcceptingJobs,
        groups: [okOpGroup("printer is not accepting jobs")],
      };
    }

    const jobAttrs = getGroups(req, DelimiterTag.JobAttributes)[0] ?? {};
    const verdict = this.validateJobRequest(opAttrs, jobAttrs);
    if (verdict.statusCode >= 0x0400) {
      const groups = [okOpGroup(verdict.statusMessage)];
      if (verdict.unsupported) {
        groups.push({
          tag: DelimiterTag.UnsupportedAttributes,
          attributes: verdict.unsupported,
        });
      }
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: verdict.statusCode,
        groups,
      };
    }

    const user = opAttrs["requesting-user-name"]?.[0] ?? "anonymous";
    const name = opAttrs["job-name"]?.[0] ?? "untitled";
    const job = this.seedJob({
      name: typeof name === "string" ? name : name.value,
      user: typeof user === "string" ? user : user.value,
      state: JobState.PendingHeld,
      stateReasons: ["job-data-insufficient"],
      jobAttributes: jobAttrs,
    });

    return {
      version: req.version,
      requestId: req.requestId,
      statusCode: verdict.statusCode,
      groups: [
        okOpGroup(verdict.statusMessage),
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "job-id": job.id,
            "job-uri": job.uri,
            "job-state": job.state,
            "job-state-reasons": [...job.stateReasons],
          },
        },
      ],
    };
  }

  handleSendDocument(req, opAttrs) {
    const job = this.findJobByTarget(opAttrs);
    if (!job) {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorNotFound,
        groups: [okOpGroup("job not found")],
      };
    }
    if (TERMINAL_JOB_STATES.has(job.state)) {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorNotPossible,
        groups: [okOpGroup("job is already in a terminal state")],
      };
    }
    const docFormat = opAttrs["document-format"]?.[0];
    if (docFormat !== undefined) {
      if (!this.documentFormatsSupported.includes(docFormat)) {
        return {
          version: req.version,
          requestId: req.requestId,
          statusCode: StatusCode.ClientErrorDocumentFormatNotSupported,
          groups: [
            okOpGroup(`unsupported document-format ${docFormat}`),
            {
              tag: DelimiterTag.UnsupportedAttributes,
              attributes: { "document-format": docFormat },
            },
          ],
        };
      }
      job.documentFormat = docFormat;
    }
    job.data = req.data.slice();
    if (opAttrs["last-document"]?.[0] === true) {
      this.setJobState(job.id, this.defaultJobState);
    }

    return {
      version: req.version,
      requestId: req.requestId,
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        okOpGroup(),
        {
          tag: DelimiterTag.JobAttributes,
          attributes: {
            "job-id": job.id,
            "job-uri": job.uri,
            "job-state": job.state,
            "job-state-reasons": [...job.stateReasons],
          },
        },
      ],
    };
  }

  findJobByTarget(opAttrs) {
    const jobId = opAttrs["job-id"]?.[0];
    if (typeof jobId === "number") {
      return this.jobs.get(jobId) ?? null;
    }
    const jobUri = opAttrs["job-uri"]?.[0];
    if (typeof jobUri === "string") {
      for (const job of this.jobs.values()) {
        if (job.uri === jobUri) return job;
      }
      const match = /\/jobs\/(\d+)$/.exec(jobUri);
      if (match) {
        return this.jobs.get(Number(match[1])) ?? null;
      }
    }
    return null;
  }

  handleGetJobs(req, opAttrs) {
    const which = opAttrs["which-jobs"]?.[0] ?? "not-completed";
    const myJobs = opAttrs["my-jobs"]?.[0] === true;
    const rawUser = opAttrs["requesting-user-name"]?.[0];
    const requestingUser =
      typeof rawUser === "string"
        ? rawUser
        : rawUser?.value ?? "anonymous";
    const limit = opAttrs["limit"]?.[0];
    const requested = opAttrs["requested-attributes"];

    let list = [...this.jobs.values()];
    if (which === "not-completed") {
      list = list.filter((j) => ACTIVE_JOB_STATES.has(j.state));
    } else if (which === "completed") {
      // RFC 8011 §4.2.6.2: completed jobs are ordered most-recently-completed first.
      list = list
        .filter((j) => TERMINAL_JOB_STATES.has(j.state))
        .sort((a, b) => (b.completedSeq ?? 0) - (a.completedSeq ?? 0));
    } else if (which !== "all") {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorAttributesOrValuesNotSupported,
        groups: [
          okOpGroup(`unsupported which-jobs value "${String(which)}"`),
          {
            tag: DelimiterTag.UnsupportedAttributes,
            attributes: { "which-jobs": which },
          },
        ],
      };
    }

    if (myJobs) {
      list = list.filter((j) => j.user === requestingUser);
    }

    if (typeof limit === "number" && limit > 0) {
      list = list.slice(0, limit);
    }

    const groups = [
      okOpGroup(),
      ...list.map((job) => ({
        tag: DelimiterTag.JobAttributes,
        attributes: filterJobAttributes(this.buildJobAttrsObject(job), requested),
      })),
    ];

    return {
      version: req.version,
      requestId: req.requestId,
      statusCode: StatusCode.SuccessfulOk,
      groups,
    };
  }

  handleGetJobAttributes(req, opAttrs) {
    const job = this.findJobByTarget(opAttrs);
    if (!job) {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorNotFound,
        groups: [okOpGroup("job not found")],
      };
    }

    const all = this.buildJobAttrsObject(job);
    const requested = opAttrs["requested-attributes"];
    const attrs =
      requested && requested.length > 0 && !requested.includes("all")
        ? filterJobAttributes(all, requested)
        : all;

    return {
      version: req.version,
      requestId: req.requestId,
      statusCode: StatusCode.SuccessfulOk,
      groups: [
        okOpGroup(),
        { tag: DelimiterTag.JobAttributes, attributes: attrs },
      ],
    };
  }

  handleCancelJob(req, opAttrs) {
    const job = this.findJobByTarget(opAttrs);
    if (!job) {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorNotFound,
        groups: [okOpGroup("job not found")],
      };
    }

    const rawUser = opAttrs["requesting-user-name"]?.[0];
    const requestingUser =
      typeof rawUser === "string"
        ? rawUser
        : rawUser?.value ?? "anonymous";

    if (this.enforceJobOwnership && job.user !== requestingUser) {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorNotAuthorized,
        groups: [
          okOpGroup(
            `user "${requestingUser}" is not authorized to cancel job ${job.id}`,
          ),
        ],
      };
    }

    // RFC 8011 §4.3.3: completed, canceled, or aborted jobs cannot be canceled.
    if (TERMINAL_JOB_STATES.has(job.state)) {
      return {
        version: req.version,
        requestId: req.requestId,
        statusCode: StatusCode.ClientErrorNotPossible,
        groups: [
          okOpGroup(`job ${job.id} is already in a terminal state`),
        ],
      };
    }

    const rawMsg = opAttrs["message"]?.[0];
    if (rawMsg !== undefined) {
      job.cancelMessage = typeof rawMsg === "string" ? rawMsg : rawMsg.value;
    }

    this.setJobState(
      job.id,
      JobState.Canceled,
      ["job-canceled-by-user"],
      job.cancelMessage,
    );

    return {
      version: req.version,
      requestId: req.requestId,
      statusCode: StatusCode.SuccessfulOk,
      groups: [okOpGroup("job canceled")],
    };
  }
}

export async function createMockPrinter(options = {}) {
  const printer = new MockPrinter(options);
  await printer.start();
  return printer;
}

export async function withMockPrinter(optionsOrFn, maybeFn) {
  const options = typeof optionsOrFn === "function" ? {} : optionsOrFn;
  const fn = typeof optionsOrFn === "function" ? optionsOrFn : maybeFn;
  const mock = await createMockPrinter(options);
  try {
    return await fn(mock);
  } finally {
    await mock.close();
  }
}
