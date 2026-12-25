import { resolveAttribute, type AttributeDefinition } from "./attributes.ts";
import {
  isBinaryInput,
  isDate,
  isPlainRecord,
  isUint8Array,
  toUint8Array,
} from "./binary.ts";
import { decodeResponse, getGroups } from "./decode.ts";
import { encodeRequest } from "./encode.ts";
import {
  enumNames,
  enumValue,
  withEnumNames,
  type FinishingName,
  type OrientationName,
  type PrintQualityName,
} from "./enums.ts";
import { Operation, StatusCode, isSuccessStatus, statusName } from "./operations.ts";
import { DelimiterTag, ValueTag } from "./tags.ts";
import {
  IppDecodeError,
  isOutOfBand,
  type IppAttributeGroupInput,
  type IppAttributeInput,
  type IppAttributeSingleInput,
  type IppAttributesInput,
  type IppBinaryInput,
  type IppCollectionInput,
  type IppDecodedAttributes,
  type IppDecodedResponse,
  type IppDecodedTaggedValue,
  type IppDecodedValue,
  type IppRange,
  type IppTaggedValue,
  type IppTextWithLanguage,
  type IppUnknownValue,
  type IppVersion,
} from "./types.ts";

const DEFAULT_VERSION: IppVersion = { major: 2, minor: 0 };
const IPP_1_1: IppVersion = { major: 1, minor: 1 };
const MAX_OFFERS_TAKEN = 2;
// The one charset every printer must accept (RFC 8011 §4.1.4.1), and the one
// the encoder writes.
const CHARSET = "utf-8";
const DEFAULT_LANGUAGE = "en-us";
const DEFAULT_IPP_PORT = "631";
const MAX_REDIRECTS = 3;
const MAX_INT32 = 0x7fffffff;
const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

const REDIRECT_STATUSES = new Set([301, 302, 307, 308]);
// What a printer that can't do Validate-Job may answer it with. The rest (401,
// 404) would refuse Print-Job too.
const UNUSABLE_CHECK_STATUSES: ReadonlySet<number> = new Set([
  400, 405, 500, 501,
]);
const SENSITIVE_REDIRECT_HEADERS = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
]);
const DEFAULT_JOB_ATTRIBUTES: readonly string[] = [
  "job-id",
  "job-uri",
  "job-name",
  "job-state",
  "job-state-reasons",
  "job-state-message",
];
const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const utf8Encoder = new TextEncoder();

export const PrinterState = {
  Idle: 3,
  Processing: 4,
  Stopped: 5,
} as const;

export type PrinterState = (typeof PrinterState)[keyof typeof PrinterState];

const PRINTER_STATE_NAMES: Readonly<Record<number, string>> = {
  [PrinterState.Idle]: "idle",
  [PrinterState.Processing]: "processing",
  [PrinterState.Stopped]: "stopped",
};

export function printerStateName(state: number): string {
  return PRINTER_STATE_NAMES[state] ?? String(state);
}

export const JobState = {
  Pending: 3,
  PendingHeld: 4,
  Processing: 5,
  ProcessingStopped: 6,
  Canceled: 7,
  Aborted: 8,
  Completed: 9,
} as const;

export type JobState = (typeof JobState)[keyof typeof JobState];

const JOB_STATE_NAMES: Readonly<Record<number, string>> = {
  [JobState.Pending]: "pending",
  [JobState.PendingHeld]: "pending-held",
  [JobState.Processing]: "processing",
  [JobState.ProcessingStopped]: "processing-stopped",
  [JobState.Canceled]: "canceled",
  [JobState.Aborted]: "aborted",
  [JobState.Completed]: "completed",
};

export function jobStateName(state: number): string {
  return JOB_STATE_NAMES[state] ?? String(state);
}

export type IppVersionInput = IppVersion | `${number}.${number}`;

export interface IppUrlLike {
  readonly href: string;
}

export interface IppHeadersLike {
  forEach(callbackfn: (value: string, key: string) => void): void;
}

export type IppHeadersInit =
  | Readonly<Record<string, string>>
  | Iterable<readonly [string, string]>
  | IppHeadersLike;

export interface IppAbortSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(
    type: "abort",
    listener: () => void,
    options?: { readonly once?: boolean },
  ): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

/**
 * The runtime's own `Request` type (DOM, Node, Workers, Deno or Bun), so `fetch`
 * from any of them fits `IppFetch`, or a minimal shape when no web types are loaded.
 */
type WebRequest = typeof globalThis extends {
  Request: { prototype: infer T extends { signal: unknown; body: unknown } };
}
  ? T
  : { signal: IppAbortSignal; body: IppReadableStreamLike };

export interface IppFetchInit {
  readonly method: "POST";
  readonly headers: Record<string, string>;
  /** The whole request, or a stream when the document was given as one. */
  readonly body: ArrayBuffer | NonNullable<WebRequest["body"]>;
  /** Set with a stream body, where Node's `fetch` requires it. */
  readonly duplex?: "half";
  readonly redirect: "manual";
  readonly signal?: WebRequest["signal"];
}

export interface IppFetchHeaders {
  get(name: string): string | null;
}

export interface IppFetchBody {
  getReader?(): IppReadableStreamReaderLike;
  cancel?(reason?: unknown): Promise<unknown>;
}

export interface IppFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText?: string;
  readonly type?: string;
  readonly headers: IppFetchHeaders;
  readonly body?: IppFetchBody | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type IppFetch = (
  input: string,
  init: IppFetchInit,
) => Promise<IppFetchResponse>;

export interface IppBlobLike {
  readonly size?: number;
  readonly type?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface IppReadableStreamReaderLike {
  read(): Promise<{ readonly done: boolean; readonly value?: unknown }>;
  cancel?(reason?: unknown): Promise<unknown>;
}

export interface IppReadableStreamLike {
  getReader(): IppReadableStreamReaderLike;
}

/**
 * A document to send. A stream is sent as it is read, never held in memory. It
 * belongs to the call from then on: it is read to the end, or canceled if the
 * call fails. It goes out without a length, so a printer that answers HTTP 411
 * needs bytes instead.
 */
export type IppDocumentData =
  | IppBinaryInput
  | IppBlobLike
  | IppReadableStreamLike;

export interface IppRequestOptions {
  readonly headers?: IppHeadersInit;
  readonly signal?: IppAbortSignal;
  /** Positive number of milliseconds for the whole call. Omit for no timeout. */
  readonly timeout?: number;
  /** Maximum HTTP response body size in bytes (default `16_777_216`, 16 MiB). */
  readonly maxResponseBytes?: number;
  /** IPP version for this call only. */
  readonly version?: IppVersionInput;
}

export interface PrinterOptions {
  readonly headers?: IppHeadersInit;
  /** Used instead of the global `fetch`, e.g. to trust a self-signed certificate. */
  readonly fetch?: IppFetch;
  readonly signal?: IppAbortSignal;
  /** Positive number of milliseconds for each call. Omit for no timeout. */
  readonly timeout?: number;
  /** Maximum HTTP response body size in bytes for each call (default `16_777_216`, 16 MiB). */
  readonly maxResponseBytes?: number;
  /** IPP version to try first (default 2.0), before one the printer asks for. */
  readonly version?: IppVersionInput;
  /** Language for the printer's messages (default `en-us`). */
  readonly language?: string;
  readonly requestingUserName?: string;
}

export type PrintSides =
  | "one-sided"
  | "two-sided-long-edge"
  | "two-sided-short-edge"
  | (string & {});

export interface PrintOptions extends IppRequestOptions {
  readonly jobName?: string;
  readonly documentName?: string;
  readonly documentFormat?: string;
  readonly requestingUserName?: string;
  /** Refuse the job, rather than print without them, if options aren't supported. */
  readonly fidelity?: boolean;
  readonly copies?: number;
  readonly sides?: PrintSides;
  readonly media?: string;
  readonly pageRanges?: IppRange | readonly IppRange[];
  /** Print quality enum value or readable name (`"draft"`, `"normal"`, `"high"`). */
  readonly printQuality?: PrintQualityName | number;
  /** Orientation enum value or readable name (`"portrait"`, `"landscape"`, `"reverse-landscape"`, `"reverse-portrait"`, `"none"`). */
  readonly orientation?: OrientationName | number;
  /** Finishings enum value(s) or readable name(s) (e.g. `"staple"`, `["staple", "punch"]`). */
  readonly finishings?:
    | FinishingName
    | number
    | readonly (FinishingName | number)[];
  readonly colorMode?: string;
  /**
   * Any other operation attribute, such as `compression`. Text is sent as UTF-8,
   * so `attributes-charset` can't be changed to another charset.
   */
  readonly operationAttributes?: IppAttributesInput;
  /** Any other job attribute, such as `finishings` or `media-col`. */
  readonly jobAttributes?: IppAttributesInput;
}

export interface GetPrinterAttributesOptions extends IppRequestOptions {
  readonly documentFormat?: string;
  readonly requestingUserName?: string;
  /**
   * When `true`, map known enum numbers in `result.attributes` to readable
   * names (via `withEnumNames`). Unknown enum numbers stay numbers. Defaults
   * to `false` so numeric enum values remain the default.
   */
  readonly enumNames?: boolean;
}

export type WhichJobs = "not-completed" | "completed" | "all" | (string & {});

export interface GetJobsOptions extends IppRequestOptions {
  readonly whichJobs?: WhichJobs;
  readonly myJobs?: boolean;
  readonly limit?: number;
  readonly requestedAttributes?: readonly string[];
  readonly requestingUserName?: string;
  /**
   * When `true`, map known enum numbers in each job's `attributes` to
   * readable names (via `withEnumNames`). Defaults to `false`.
   */
  readonly enumNames?: boolean;
}

export interface GetJobAttributesOptions extends IppRequestOptions {
  readonly requestingUserName?: string;
  /**
   * When `true`, map known enum numbers in `result.attributes` to readable
   * names (via `withEnumNames`). Defaults to `false`.
   */
  readonly enumNames?: boolean;
}

export interface CancelJobOptions extends IppRequestOptions {
  readonly message?: string;
  readonly requestingUserName?: string;
}

export interface PrinterSupply {
  readonly name?: string;
  readonly color?: string;
  readonly type?: string;
  readonly level?: number;
  readonly lowLevel?: number;
  readonly highLevel?: number;
}

/** What every operation returns: the printer's status and the full response. */
export interface IppResult {
  readonly statusCode: number;
  readonly statusName: string;
  readonly statusMessage?: string;
  /** Attributes the printer ignored or changed. */
  readonly unsupportedAttributes?: IppDecodedAttributes;
  readonly response: IppDecodedResponse;
}

export interface PrinterAttributesResult extends IppResult {
  readonly state?: number;
  readonly stateName?: string;
  readonly stateReasons: readonly string[];
  readonly stateMessage?: string;
  readonly isAcceptingJobs?: boolean;
  readonly name?: string;
  readonly info?: string;
  readonly makeAndModel?: string;
  readonly location?: string;
  readonly queuedJobCount?: number;
  readonly colorSupported?: boolean;
  readonly documentFormatsSupported: readonly string[];
  readonly sidesSupported: readonly string[];
  readonly mediaSupported: readonly string[];
  readonly ippVersionsSupported: readonly string[];
  readonly operationsSupported: readonly number[];
  readonly supplies: readonly PrinterSupply[];
  readonly attributes: IppDecodedAttributes;
}

export interface IppJob {
  readonly id?: number;
  readonly uri?: string;
  readonly name?: string;
  readonly state?: number;
  readonly stateName?: string;
  readonly stateReasons: readonly string[];
  readonly stateMessage?: string;
  readonly attributes: IppDecodedAttributes;
}

export interface JobResult extends IppJob, IppResult {}

/**
 * The printer answered with an IPP error status, or answered before the whole of
 * a streamed document was sent. `response` has the full answer either way.
 */
export class IppError extends Error {
  readonly statusCode: number;
  readonly statusName: string;
  readonly statusMessage: string | undefined;
  readonly response: IppDecodedResponse;

  constructor(response: IppDecodedResponse, message?: string) {
    const name = statusName(response.statusCode);
    const statusMsg = extractStatusMessage(response);
    const hex = `0x${response.statusCode.toString(16).padStart(4, "0")}`;
    const defaultMessage = statusMsg
      ? `IPP error ${name} (${hex}): ${statusMsg}`
      : `IPP error ${name} (${hex})`;
    super(message ?? defaultMessage);
    this.name = "IppError";
    this.statusCode = response.statusCode;
    this.statusName = name;
    this.statusMessage = statusMsg;
    this.response = response;
  }
}

export class IppHttpError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly url: string;

  constructor(
    status: number,
    statusText: string,
    url: string,
    message?: string,
  ) {
    super(
      message ??
        (statusText ? `HTTP ${status} ${statusText}` : `HTTP ${status}`),
    );
    this.name = "IppHttpError";
    this.status = status;
    this.statusText = statusText;
    this.url = url;
  }
}

function encodeBase64Utf8(text: string): string {
  const bytes = utf8Encoder.encode(text);
  let out = "";
  for (let i = 0; i < bytes.byteLength; i += 3) {
    const b0 = bytes[i]!;
    const has1 = i + 1 < bytes.byteLength;
    const has2 = i + 2 < bytes.byteLength;
    const b1 = has1 ? bytes[i + 1]! : 0;
    const b2 = has2 ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >>> 18) & 0x3f]!;
    out += BASE64_ALPHABET[(triple >>> 12) & 0x3f]!;
    out += has1 ? BASE64_ALPHABET[(triple >>> 6) & 0x3f]! : "=";
    out += has2 ? BASE64_ALPHABET[triple & 0x3f]! : "=";
  }
  return out;
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

interface ResolvedPrinterUrl {
  readonly httpUrl: string;
  readonly printerUri: string;
  readonly authorization: string | undefined;
}

function resolvePrinterUrl(input: string | IppUrlLike): ResolvedPrinterUrl {
  const raw = typeof input === "string" ? input : input.href;
  const parsed = new URL(raw);
  const scheme = parsed.protocol;

  if (
    scheme !== "ipp:" &&
    scheme !== "ipps:" &&
    scheme !== "http:" &&
    scheme !== "https:"
  ) {
    throw new TypeError(
      `Unsupported printer URL scheme "${scheme}": expected ipp:, ipps:, http:, or https:`,
    );
  }

  let httpParsed: URL;
  let explicitPort: string | undefined;

  if (scheme === "ipp:" || scheme === "ipps:") {
    if (!parsed.href.startsWith(`${scheme}//`)) {
      throw new TypeError(`Invalid ${scheme} URL: missing authority ("//")`);
    }
    if (parsed.hostname === "") {
      throw new TypeError(`Invalid ${scheme} URL: missing hostname`);
    }
    explicitPort = parsed.port;
    const httpScheme = scheme === "ipps:" ? "https:" : "http:";
    httpParsed = new URL(httpScheme + parsed.href.slice(scheme.length));
    if (explicitPort === "") {
      httpParsed.port = DEFAULT_IPP_PORT;
    }
  } else {
    httpParsed = parsed;
  }

  let authorization: string | undefined;
  if (httpParsed.username !== "" || httpParsed.password !== "") {
    const user = safeDecodeUriComponent(httpParsed.username);
    const pass = safeDecodeUriComponent(httpParsed.password);
    authorization = `Basic ${encodeBase64Utf8(`${user}:${pass}`)}`;
    httpParsed.username = "";
    httpParsed.password = "";
  }
  httpParsed.hash = "";

  const httpUrl = httpParsed.href;
  let printerUri: string;
  if (scheme === "ipp:" || scheme === "ipps:") {
    const portSuffix =
      explicitPort !== undefined && explicitPort !== ""
        ? `:${explicitPort}`
        : "";
    printerUri = `${scheme}//${httpParsed.hostname}${portSuffix}${httpParsed.pathname}${httpParsed.search}`;
  } else {
    printerUri = httpUrl;
  }

  return { httpUrl, printerUri, authorization };
}

function parseVersion(input: IppVersionInput | undefined): IppVersion {
  if (input === undefined) return DEFAULT_VERSION;
  let major: number;
  let minor: number;
  if (typeof input === "string") {
    const match = /^(\d+)\.(\d+)$/.exec(input.trim());
    if (!match) {
      throw new RangeError(
        `Invalid IPP version "${input}": expected "<major>.<minor>" (e.g. "2.0")`,
      );
    }
    major = Number(match[1]);
    minor = Number(match[2]);
  } else {
    major = input.major;
    minor = input.minor;
  }
  if (
    !Number.isInteger(major) ||
    major < 0 ||
    major > 127 ||
    !Number.isInteger(minor) ||
    minor < 0 ||
    minor > 127
  ) {
    throw new RangeError(`Invalid IPP version ${major}.${minor}`);
  }
  return { major, minor };
}

function validateTimeout(timeout: number | undefined): number | undefined {
  if (timeout === undefined) return undefined;
  if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0) {
    throw new RangeError(
      `Invalid timeout ${String(timeout)}: expected a positive finite number of milliseconds; omit timeout for no timeout`,
    );
  }
  if (timeout > MAX_INT32) {
    throw new RangeError(
      `Invalid timeout ${String(timeout)}: exceeds maximum timer delay of ${MAX_INT32} ms (2^31 - 1); omit timeout for no timeout`,
    );
  }
  return timeout;
}

function validateMaxResponseBytes(
  limit: number | undefined,
): number | undefined {
  if (limit === undefined) return undefined;
  if (
    typeof limit !== "number" ||
    !Number.isSafeInteger(limit) ||
    limit <= 0
  ) {
    throw new RangeError(
      `Invalid maxResponseBytes ${String(limit)}: expected a positive integer`,
    );
  }
  return limit;
}

function sanitizeJobUri(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new TypeError(
      "Invalid job identifier: expected a positive integer job-id or an ipp:, ipps:, http:, or https: job URI",
    );
  }
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    /^[a-z][a-z0-9+.-]*:\/\/@/i.test(raw)
  ) {
    parsed.username = "";
    parsed.password = "";
    return parsed.href;
  }
  return raw;
}

function collectHeaderEntries(
  headers: IppHeadersInit | undefined,
): [string, string][] {
  if (headers === undefined) return [];
  const entries: [string, string][] = [];

  if (Array.isArray(headers)) {
    for (const pair of headers) {
      entries.push([String(pair[0]), String(pair[1])]);
    }
    return entries;
  }

  if (
    typeof (headers as { forEach?: unknown }).forEach === "function"
  ) {
    (headers as IppHeadersLike).forEach((value, key) => {
      entries.push([String(key), String(value)]);
    });
    return entries;
  }

  if (Symbol.iterator in (headers as object)) {
    for (const pair of headers as Iterable<readonly [string, string]>) {
      entries.push([String(pair[0]), String(pair[1])]);
    }
    return entries;
  }

  for (const [key, value] of Object.entries(
    headers as Readonly<Record<string, string>>,
  )) {
    if (value !== undefined) {
      entries.push([key, String(value)]);
    }
  }
  return entries;
}

function buildRequestHeaders(
  urlAuthorization: string | undefined,
  baseHeaders: readonly (readonly [string, string])[],
  callHeaders: IppHeadersInit | undefined,
): Record<string, string> {
  // Store by lowercase name so overrides replace prior casing cleanly while
  // preserving the winning header's original key casing.
  const byLower = new Map<string, [string, string]>();

  if (urlAuthorization !== undefined) {
    byLower.set("authorization", ["Authorization", urlAuthorization]);
  }
  for (const [key, value] of baseHeaders) {
    byLower.set(key.toLowerCase(), [key, value]);
  }
  for (const [key, value] of collectHeaderEntries(callHeaders)) {
    byLower.set(key.toLowerCase(), [key, value]);
  }
  byLower.set("content-type", ["Content-Type", "application/ipp"]);

  const out: Record<string, string> = {};
  for (const [key, value] of byLower.values()) {
    out[key] = value;
  }
  return out;
}

function effectivePort(url: URL): string {
  if (url.port !== "") return url.port;
  return url.protocol === "https:" ? "443" : "80";
}

function shouldKeepRedirectCredentials(prev: URL, next: URL): boolean {
  if (next.hostname !== prev.hostname) return false;
  if (prev.protocol === "https:" && next.protocol === "http:") return false;
  const prevPort = effectivePort(prev);
  const nextPort = effectivePort(next);
  if (prevPort === nextPort) return true;
  // Allow same-host http (default 80) -> https (default 443) upgrade.
  return (
    prev.protocol === "http:" &&
    next.protocol === "https:" &&
    prevPort === "80" &&
    nextPort === "443"
  );
}

function stripSensitiveRedirectHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (SENSITIVE_REDIRECT_HEADERS.has(key.toLowerCase())) continue;
    out[key] = value;
  }
  return out;
}

function createAbortError(message: string): Error {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function createTimeoutError(timeoutMs: number): Error {
  const err = new Error(`IPP request timed out after ${timeoutMs}ms`);
  err.name = "TimeoutError";
  return err;
}

function normalizeAbortReason(reason: unknown): unknown {
  return reason !== undefined ? reason : createAbortError("IPP request aborted");
}

function raceWithSignal<T>(
  promise: Promise<T>,
  signal: IppAbortSignal | undefined,
): Promise<T> {
  if (signal === undefined) return promise;
  if (signal.aborted) {
    // Prevent unhandled rejection if the underlying promise rejects after abort.
    promise.catch(() => {});
    return Promise.reject(normalizeAbortReason(signal.reason));
  }

  return new Promise<T>((resolve, reject) => {
    const handleAbort = (): void => {
      reject(normalizeAbortReason(signal.reason));
    };
    signal.addEventListener("abort", handleAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", handleAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", handleAbort);
        reject(err);
      },
    );
  });
}

function isBlobLike(value: unknown): value is IppBlobLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { arrayBuffer?: unknown }).arrayBuffer === "function"
  );
}

function isReadableStreamLike(value: unknown): value is IppReadableStreamLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { getReader?: unknown }).getReader === "function"
  );
}

function cancelQuietly(
  target: { cancel?(reason?: unknown): Promise<unknown> } | null | undefined,
  reason?: unknown,
): void {
  try {
    void target?.cancel?.(reason)?.catch?.(() => {});
  } catch {
    // Ignore synchronous cancel failures so the primary error is never masked.
  }
}

/** Read an HTTP response body up to `maxBytes`, canceling on limit or abort. */
async function readResponseBytes(
  res: IppFetchResponse,
  maxBytes: number,
  signal: IppAbortSignal | undefined,
  httpError: (message: string) => IppHttpError,
): Promise<Uint8Array> {
  if (signal?.aborted) {
    const reason = normalizeAbortReason(signal.reason);
    cancelQuietly(res.body, reason);
    throw reason;
  }

  const encoding = res.headers.get("content-encoding")?.trim().toLowerCase();
  const contentLength = res.headers.get("content-length")?.trim();
  if (
    (!encoding || encoding === "identity") &&
    contentLength !== undefined &&
    /^\d+$/.test(contentLength) &&
    Number(contentLength) > maxBytes
  ) {
    const limitErr = httpError(
      `IPP response exceeded maximum size of ${maxBytes} bytes`,
    );
    cancelQuietly(res.body, limitErr);
    throw limitErr;
  }

  if (res.body != null && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    let canceled = false;
    try {
      while (true) {
        const { done, value } = await raceWithSignal(reader.read(), signal);
        if (done) break;
        if (value === undefined) continue;
        const chunk = toUint8Array(value, "HTTP response chunk");
        if (chunk.byteLength === 0) continue;
        total += chunk.byteLength;
        if (total > maxBytes) {
          const limitErr = httpError(
            `IPP response exceeded maximum size of ${maxBytes} bytes`,
          );
          canceled = true;
          cancelQuietly(reader, limitErr);
          throw limitErr;
        }
        chunks.push(chunk);
      }
    } catch (err) {
      if (!canceled) {
        cancelQuietly(reader, err);
      }
      throw err;
    }

    if (chunks.length === 0) return new Uint8Array(0);
    if (chunks.length === 1) return chunks[0]!;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  let buf: ArrayBuffer;
  try {
    buf = await raceWithSignal(res.arrayBuffer(), signal);
  } catch (err) {
    cancelQuietly(res.body, err);
    throw err;
  }
  const bytes = toUint8Array(buf, "HTTP response body");
  if (bytes.byteLength > maxBytes) {
    throw httpError(`IPP response exceeded maximum size of ${maxBytes} bytes`);
  }
  return bytes;
}

/** A document that can only be sent once, read as fast as `fetch` takes it. */
class StreamDocument {
  private readonly reader: IppReadableStreamReaderLike;
  private readonly peeked: Uint8Array[] = [];
  private sourceDone = false;
  /** The full request body (header and document) was drained to its end. */
  isRead = false;
  private sourceError: { readonly reason: unknown } | undefined;

  constructor(source: IppReadableStreamLike) {
    this.reader = source.getReader();
  }

  /** The next non-empty chunk, or `undefined` at the end. */
  private async read(): Promise<Uint8Array | undefined> {
    if (this.sourceDone) return undefined;
    try {
      while (true) {
        const { done, value } = await this.reader.read();
        if (done) {
          this.sourceDone = true;
          return undefined;
        }
        if (value === undefined) continue;
        const chunk = toUint8Array(value, "ReadableStream chunk");
        if (chunk.byteLength > 0) return chunk;
      }
    } catch (reason) {
      this.sourceError = { reason };
      throw reason;
    }
  }

  /** Read just enough to tell the document's format, keeping it to send later. */
  async peek(
    length: number,
    signal: IppAbortSignal | undefined,
  ): Promise<Uint8Array> {
    const start: number[] = [];
    while (start.length < length) {
      const chunk = await raceWithSignal(this.read(), signal);
      if (chunk === undefined) break;
      this.peeked.push(chunk);
      start.push(...chunk.subarray(0, length - start.length));
    }
    return Uint8Array.from(start);
  }

  /** `head`, then the document. */
  body(head: Uint8Array): ReadableStream {
    const ready = [head, ...this.peeked.splice(0)];
    return new ReadableStream(
      {
        pull: async (controller) => {
          const chunk = ready.shift() ?? (await this.read());
          if (chunk === undefined) {
            this.isRead = true;
            controller.close();
          } else {
            controller.enqueue(chunk);
          }
        },
        cancel: (reason) => {
          ready.length = 0;
          this.cancel(reason);
        },
      },
      { highWaterMark: 0 },
    );
  }

  cancel(reason: unknown): void {
    cancelQuietly(this.reader, reason);
  }

  /** Let go of the source, and say why the call failed: its own error if it had one. */
  fail(err: unknown): unknown {
    this.cancel(err);
    return this.sourceError !== undefined ? this.sourceError.reason : err;
  }
}

type OutgoingDocument = Uint8Array | StreamDocument;

async function readBytes(
  data: IppDocumentData,
  signal: IppAbortSignal | undefined,
): Promise<Uint8Array> {
  if (isBinaryInput(data)) return toUint8Array(data, "Document data");
  if (isBlobLike(data)) {
    const buffer = await raceWithSignal(data.arrayBuffer(), signal);
    return toUint8Array(buffer, "Blob document data");
  }
  throw new TypeError(
    "Document data must be a Uint8Array, ArrayBuffer, ArrayBufferView, Blob, or ReadableStream",
  );
}

const PDF_MAGIC_LENGTH = 5;

function detectDocumentFormat(bytes: Uint8Array): string {
  // PDF magic header "%PDF-" (0x25 0x50 0x44 0x46 0x2d)
  if (
    bytes.byteLength >= PDF_MAGIC_LENGTH &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }
  return "application/octet-stream";
}

function isDecodedTaggedValue(
  value: unknown,
): value is IppDecodedTaggedValue {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    typeof value["tag"] === "number" &&
    Object.prototype.hasOwnProperty.call(value, "value")
  );
}

function isUnknownInputValue(value: unknown): value is IppUnknownValue {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    typeof value["tag"] === "number" &&
    isUint8Array(value["raw"])
  );
}

function isTaggedInputValue(value: unknown): value is IppTaggedValue {
  return isDecodedTaggedValue(value);
}

function isRangeInput(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    typeof value["min"] === "number" &&
    typeof value["max"] === "number"
  );
}

function isResolutionInput(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 3 &&
    typeof value["x"] === "number" &&
    typeof value["y"] === "number" &&
    (value["units"] === "dpi" || value["units"] === "dpcm")
  );
}

function isTextWithLanguageInput(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    typeof value["lang"] === "string" &&
    typeof value["value"] === "string"
  );
}

function resolveEnumString(attrName: string, name: string): number {
  const code = enumValue(attrName, name);
  if (code !== undefined) return code;
  const known = enumNames(attrName);
  throw new RangeError(
    `Unknown enum name "${name}" for attribute "${attrName}"; known names: ${known?.join(", ") ?? ""}`,
  );
}

const MAX_ENUM_COLLECTION_DEPTH = 32;

function resolveSingleEnumInput(
  attrName: string,
  val: IppAttributeSingleInput,
  depth: number,
  parentDef: AttributeDefinition | undefined,
): IppAttributeSingleInput {
  if (typeof val === "string") {
    return enumNames(attrName) !== undefined
      ? resolveEnumString(attrName, val)
      : val;
  }
  if (
    typeof val !== "object" ||
    val === null ||
    isDate(val) ||
    isUint8Array(val) ||
    isOutOfBand(val) ||
    isUnknownInputValue(val)
  ) {
    return val;
  }

  const def = resolveAttribute(attrName, parentDef, depth > 0);
  const isRegisteredCollection = def?.tag === ValueTag.BegCollection;

  if (isTaggedInputValue(val)) {
    const validTag =
      Number.isInteger(val.tag) && val.tag >= 0x10 && val.tag <= 0xff;
    if (!isRegisteredCollection || validTag) {
      if (
        val.tag === ValueTag.Enum &&
        typeof val.value === "string" &&
        enumNames(attrName) !== undefined
      ) {
        return {
          tag: ValueTag.Enum,
          value: resolveEnumString(attrName, val.value),
        };
      }
      if (val.tag === ValueTag.BegCollection && isPlainRecord(val.value)) {
        return {
          tag: ValueTag.BegCollection,
          value: resolveCollectionEnumNames(
            val.value as IppCollectionInput,
            depth + 1,
            def,
          ),
        };
      }
      return val;
    }
  }

  if (
    isPlainRecord(val) &&
    (isRegisteredCollection ||
      (!isRangeInput(val) &&
        !isResolutionInput(val) &&
        !isTextWithLanguageInput(val)))
  ) {
    return resolveCollectionEnumNames(val as IppCollectionInput, depth + 1, def);
  }

  return val;
}

function resolveAttributeEnumInput(
  attrName: string,
  input: IppAttributeInput,
  depth: number,
  parentDef: AttributeDefinition | undefined,
): IppAttributeInput {
  if (Array.isArray(input)) {
    return input.map((item) =>
      resolveSingleEnumInput(
        attrName,
        item as IppAttributeSingleInput,
        depth,
        parentDef,
      ),
    );
  }
  return resolveSingleEnumInput(
    attrName,
    input as IppAttributeSingleInput,
    depth,
    parentDef,
  );
}

function setOwnProperty<T>(
  target: Record<string, T>,
  key: string,
  value: T,
): void {
  if (key === "__proto__") {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    target[key] = value;
  }
}

function resolveCollectionEnumNames(
  collection: IppCollectionInput,
  depth: number,
  parentDef: AttributeDefinition | undefined,
): IppCollectionInput {
  if (depth >= MAX_ENUM_COLLECTION_DEPTH) return collection;
  const out: Record<string, IppAttributeInput | undefined> = {};
  for (const [k, v] of Object.entries(collection)) {
    if (v === undefined) continue;
    setOwnProperty(out, k, resolveAttributeEnumInput(k, v, depth, parentDef));
  }
  return out;
}

function resolveGroupEnumNames(
  groups: readonly IppAttributeGroupInput[],
): IppAttributeGroupInput[] {
  return groups.map((group) => {
    const out: Record<string, IppAttributeInput | undefined> = {};
    for (const [k, v] of Object.entries(group.attributes)) {
      if (v === undefined) continue;
      setOwnProperty(out, k, resolveAttributeEnumInput(k, v, 0, undefined));
    }
    return { tag: group.tag, attributes: out };
  });
}

function unwrapDecodedValue(
  value: IppDecodedValue | undefined,
): IppDecodedValue | undefined {
  return isDecodedTaggedValue(value) ? value.value : value;
}
function isTextWithLanguage(
  value: IppDecodedValue,
): value is IppTextWithLanguage {
  return (
    typeof value === "object" &&
    value !== null &&
    "lang" in value &&
    "value" in value &&
    typeof (value as { lang?: unknown }).lang === "string" &&
    typeof (value as { value?: unknown }).value === "string"
  );
}

function readTextValue(value: IppDecodedValue | undefined): string | undefined {
  const unwrapped = unwrapDecodedValue(value);
  if (unwrapped === undefined) return undefined;
  if (typeof unwrapped === "string") return unwrapped;
  if (isTextWithLanguage(unwrapped)) return unwrapped.value;
  return undefined;
}

function readFirstText(
  attrs: IppDecodedAttributes | undefined,
  name: string,
): string | undefined {
  const values = attrs?.[name];
  if (!values || values.length === 0) return undefined;
  return readTextValue(values[0]);
}

function readTextArray(
  attrs: IppDecodedAttributes | undefined,
  name: string,
): string[] {
  const values = attrs?.[name];
  if (!values) return [];
  const out: string[] = [];
  for (const val of values) {
    const text = readTextValue(val);
    if (text !== undefined) out.push(text);
  }
  return out;
}

function readFirstNumber(
  attrs: IppDecodedAttributes | undefined,
  name: string,
): number | undefined {
  const values = attrs?.[name];
  if (!values || values.length === 0) return undefined;
  const unwrapped = unwrapDecodedValue(values[0]);
  return typeof unwrapped === "number" ? unwrapped : undefined;
}

function readNumberArray(
  attrs: IppDecodedAttributes | undefined,
  name: string,
): number[] {
  const values = attrs?.[name];
  if (!values) return [];
  const out: number[] = [];
  for (const val of values) {
    const unwrapped = unwrapDecodedValue(val);
    if (typeof unwrapped === "number") out.push(unwrapped);
  }
  return out;
}

function readFirstBoolean(
  attrs: IppDecodedAttributes | undefined,
  name: string,
): boolean | undefined {
  const values = attrs?.[name];
  if (!values || values.length === 0) return undefined;
  const unwrapped = unwrapDecodedValue(values[0]);
  return typeof unwrapped === "boolean" ? unwrapped : undefined;
}

function extractStatusMessage(
  response: IppDecodedResponse,
): string | undefined {
  const opGroups = getGroups(response, DelimiterTag.OperationAttributes);
  return readFirstText(opGroups[0], "status-message");
}

function extractUnsupportedAttributes(
  response: IppDecodedResponse,
): IppDecodedAttributes | undefined {
  const groups = getGroups(response, DelimiterTag.UnsupportedAttributes);
  return groups[0];
}

function resultOf(response: IppDecodedResponse): IppResult {
  const statusMessage = extractStatusMessage(response);
  const unsupportedAttributes = extractUnsupportedAttributes(response);
  return {
    statusCode: response.statusCode,
    statusName: statusName(response.statusCode),
    ...(statusMessage !== undefined ? { statusMessage } : {}),
    ...(unsupportedAttributes !== undefined ? { unsupportedAttributes } : {}),
    response,
  };
}

function parseSupplies(attrs: IppDecodedAttributes): PrinterSupply[] {
  const names = attrs["marker-names"];
  const colors = attrs["marker-colors"];
  const types = attrs["marker-types"];
  const levels = attrs["marker-levels"];
  const lowLevels = attrs["marker-low-levels"];
  const highLevels = attrs["marker-high-levels"];

  const count = Math.max(
    names?.length ?? 0,
    colors?.length ?? 0,
    types?.length ?? 0,
    levels?.length ?? 0,
    lowLevels?.length ?? 0,
    highLevels?.length ?? 0,
  );
  if (count === 0) return [];

  const supplies: PrinterSupply[] = [];
  for (let i = 0; i < count; i++) {
    const name = readTextValue(names?.[i]);
    const color = readTextValue(colors?.[i]);
    const type = readTextValue(types?.[i]);
    const levelVal = unwrapDecodedValue(levels?.[i]);
    const lowVal = unwrapDecodedValue(lowLevels?.[i]);
    const highVal = unwrapDecodedValue(highLevels?.[i]);
    supplies.push({
      ...(name !== undefined ? { name } : {}),
      ...(color !== undefined ? { color } : {}),
      ...(type !== undefined ? { type } : {}),
      ...(typeof levelVal === "number" ? { level: levelVal } : {}),
      ...(typeof lowVal === "number" ? { lowLevel: lowVal } : {}),
      ...(typeof highVal === "number" ? { highLevel: highVal } : {}),
    });
  }
  return supplies;
}

function parseJobAttributes(
  attrs: IppDecodedAttributes,
  useEnumNames = false,
): IppJob {
  const id = readFirstNumber(attrs, "job-id");
  const uri = readFirstText(attrs, "job-uri");
  const name = readFirstText(attrs, "job-name");
  const state = readFirstNumber(attrs, "job-state");
  const stateReasons = readTextArray(attrs, "job-state-reasons");
  const stateMessage = readFirstText(attrs, "job-state-message");

  return {
    ...(id !== undefined ? { id } : {}),
    ...(uri !== undefined ? { uri } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(state !== undefined
      ? { state, stateName: jobStateName(state) }
      : {}),
    stateReasons,
    ...(stateMessage !== undefined ? { stateMessage } : {}),
    attributes: useEnumNames ? withEnumNames(attrs) : attrs,
  };
}

function isNewerThan11(version: IppVersion): boolean {
  return version.major > 1 || (version.major === 1 && version.minor > 1);
}

function isSameVersion(a: IppVersion, b: IppVersion | undefined): boolean {
  return a.major === b?.major && a.minor === b.minor;
}

function versionKey(version: IppVersion): string {
  return `${version.major}.${version.minor}`;
}

/**
 * The version to try after those in `tried` were refused: the one the printer
 * offered (RFC 8011 §4.1.8), else 1.1, and never the same one twice. Nothing is
 * `offered` with an HTTP 400, which may not be about the version, so then 1.1 is
 * only a step down.
 */
function nextVersion(
  tried: readonly IppVersion[],
  offered?: IppVersion,
): IppVersion | undefined {
  const isNew = (version: IppVersion): boolean =>
    !tried.some((other) => isSameVersion(version, other));
  if (
    offered !== undefined &&
    offered.major > 0 &&
    tried.length <= MAX_OFFERS_TAKEN &&
    isNew(offered)
  ) {
    return offered;
  }
  return (offered !== undefined || tried.some(isNewerThan11)) && isNew(IPP_1_1)
    ? IPP_1_1
    : undefined;
}

/** Where one call's requests go, and how. Redirects and refusals update it. */
interface Route {
  url: string;
  headers: Record<string, string>;
  version: IppVersion;
  /** The caller chose the version for this call, so it isn't remembered. */
  readonly isOneOff: boolean;
  readonly maxResponseBytes: number;
}

function hasOwnDefined(
  record: IppAttributesInput,
  key: string,
): boolean {
  return (
    Object.prototype.hasOwnProperty.call(record, key) &&
    record[key] !== undefined
  );
}

/** Sort out `(names, options)` from `(options)`. */
function splitNames<T extends object>(
  first: readonly string[] | T | undefined,
  second: T | undefined,
): [readonly string[], T | Record<string, never>] {
  return Array.isArray(first)
    ? [first, second ?? {}]
    : [[], (first as T | undefined) ?? second ?? {}];
}

export class Printer {
  /** HTTP/HTTPS URL used for fetch requests (with credentials removed). */
  readonly url: string;
  /** IPP `printer-uri` attribute keeping the caller's scheme (with credentials removed). */
  readonly uri: string;

  private readonly urlAuthorization: string | undefined;
  private readonly baseHeaders: readonly (readonly [string, string])[];
  private readonly fetchImpl: IppFetch | undefined;
  private readonly defaultSignal: IppAbortSignal | undefined;
  private readonly defaultTimeout: number | undefined;
  private readonly defaultMaxResponseBytes: number;
  private readonly language: string;
  private readonly requestingUserName: string | undefined;
  private currentVersion: IppVersion;
  /** Versions this printer has answered, so an HTTP 400 at one isn't about the version. */
  private readonly acceptedVersions = new Set<string>();
  private nextRequestId = 1;

  constructor(url: string | IppUrlLike, options: PrinterOptions = {}) {
    const resolved = resolvePrinterUrl(url);
    this.url = resolved.httpUrl;
    this.uri = resolved.printerUri;
    this.urlAuthorization = resolved.authorization;
    this.baseHeaders = collectHeaderEntries(options.headers);
    this.fetchImpl = options.fetch;
    this.defaultSignal = options.signal;
    this.defaultTimeout = validateTimeout(options.timeout);
    this.defaultMaxResponseBytes =
      validateMaxResponseBytes(options.maxResponseBytes) ??
      DEFAULT_MAX_RESPONSE_BYTES;
    this.currentVersion = parseVersion(options.version);
    this.language = options.language ?? DEFAULT_LANGUAGE;
    this.requestingUserName = options.requestingUserName;
  }

  /** Active IPP version sent by default on new requests. */
  get version(): IppVersion {
    return this.currentVersion;
  }

  /**
   * Fetch printer attributes (`Get-Printer-Attributes`): the ones named, or all.
   *
   * Enum values in `result.attributes` are returned as numbers by default.
   * Pass `{ enumNames: true }` (or call `withEnumNames(result.attributes)` /
   * `enumName(attr, value)`) to obtain readable enum names instead.
   */
  attributes(
    names?: readonly string[],
    options?: GetPrinterAttributesOptions,
  ): Promise<PrinterAttributesResult>;
  attributes(
    options: GetPrinterAttributesOptions,
  ): Promise<PrinterAttributesResult>;
  async attributes(
    namesOrOptions?: readonly string[] | GetPrinterAttributesOptions,
    maybeOptions?: GetPrinterAttributesOptions,
  ): Promise<PrinterAttributesResult> {
    const [names, options] = splitNames(namesOrOptions, maybeOptions);
    const opAttrs = this.operationAttributes(options);
    if (names.length > 0) opAttrs["requested-attributes"] = names;
    if (options.documentFormat !== undefined) {
      opAttrs["document-format"] = options.documentFormat;
    }

    const response = await this.execute(
      Operation.GetPrinterAttributes,
      [{ tag: DelimiterTag.OperationAttributes, attributes: opAttrs }],
      undefined,
      options,
    );

    const printerAttrs =
      getGroups(response, DelimiterTag.PrinterAttributes)[0] ?? {};
    const state = readFirstNumber(printerAttrs, "printer-state");
    const stateMessage = readFirstText(printerAttrs, "printer-state-message");
    const isAcceptingJobs = readFirstBoolean(
      printerAttrs,
      "printer-is-accepting-jobs",
    );
    const name = readFirstText(printerAttrs, "printer-name");
    const info = readFirstText(printerAttrs, "printer-info");
    const makeAndModel = readFirstText(printerAttrs, "printer-make-and-model");
    const location = readFirstText(printerAttrs, "printer-location");
    const queuedJobCount = readFirstNumber(printerAttrs, "queued-job-count");
    const colorSupported = readFirstBoolean(printerAttrs, "color-supported");

    return {
      ...(state !== undefined
        ? { state, stateName: printerStateName(state) }
        : {}),
      stateReasons: readTextArray(printerAttrs, "printer-state-reasons"),
      ...(stateMessage !== undefined ? { stateMessage } : {}),
      ...(isAcceptingJobs !== undefined ? { isAcceptingJobs } : {}),
      ...(name !== undefined ? { name } : {}),
      ...(info !== undefined ? { info } : {}),
      ...(makeAndModel !== undefined ? { makeAndModel } : {}),
      ...(location !== undefined ? { location } : {}),
      ...(queuedJobCount !== undefined ? { queuedJobCount } : {}),
      ...(colorSupported !== undefined ? { colorSupported } : {}),
      documentFormatsSupported: readTextArray(
        printerAttrs,
        "document-format-supported",
      ),
      sidesSupported: readTextArray(printerAttrs, "sides-supported"),
      mediaSupported: readTextArray(printerAttrs, "media-supported"),
      ippVersionsSupported: readTextArray(
        printerAttrs,
        "ipp-versions-supported",
      ),
      operationsSupported: readNumberArray(
        printerAttrs,
        "operations-supported",
      ),
      supplies: parseSupplies(printerAttrs),
      attributes: options.enumNames
        ? withEnumNames(printerAttrs)
        : printerAttrs,
      ...resultOf(response),
    };
  }

  /**
   * Submit a document to print (`Print-Job`).
   *
   * A stream can only be sent once, so the job is checked first with a
   * `Validate-Job` request, which settles redirects, the IPP version and sign-in
   * before any of the stream is sent. If the printer answers before it has the
   * whole stream, that is an `IppError`, and any job it made is in its `response`.
   */
  async print(
    data: IppDocumentData,
    options: PrintOptions = {},
  ): Promise<JobResult> {
    const response = await this.withDocument(
      data,
      options,
      async (document, signal) => {
        const isStream = document instanceof StreamDocument;
        const documentFormat =
          options.documentFormat ??
          detectDocumentFormat(
            isStream ? await document.peek(PDF_MAGIC_LENGTH, signal) : document,
          );
        const groups = this.buildPrintGroups(options, documentFormat);
        const route = this.openRoute(options);
        if (isStream) await this.checkJob(groups, route, signal);
        return this.send(Operation.PrintJob, groups, document, route, signal);
      },
    );

    const jobAttrs = getGroups(response, DelimiterTag.JobAttributes)[0] ?? {};
    return { ...parseJobAttributes(jobAttrs), ...resultOf(response) };
  }

  /**
   * Validate job attributes without printing (`Validate-Job`).
   */
  async validate(options: PrintOptions = {}): Promise<IppResult> {
    return resultOf(
      await this.execute(
        Operation.ValidateJob,
        this.buildPrintGroups(options, options.documentFormat),
        undefined,
        options,
      ),
    );
  }

  /**
   * List jobs on the printer (`Get-Jobs`). Always returns an array.
   */
  async jobs(options: GetJobsOptions = {}): Promise<IppJob[]> {
    const opAttrs = this.operationAttributes(options);
    if (options.limit !== undefined) opAttrs["limit"] = options.limit;
    opAttrs["requested-attributes"] =
      options.requestedAttributes !== undefined &&
      options.requestedAttributes.length > 0
        ? options.requestedAttributes
        : DEFAULT_JOB_ATTRIBUTES;
    if (options.whichJobs !== undefined) {
      opAttrs["which-jobs"] = options.whichJobs;
    }
    if (options.myJobs !== undefined) {
      opAttrs["my-jobs"] = options.myJobs;
    }

    const response = await this.execute(
      Operation.GetJobs,
      [{ tag: DelimiterTag.OperationAttributes, attributes: opAttrs }],
      undefined,
      options,
    );

    return getGroups(response, DelimiterTag.JobAttributes).map((jobAttrs) =>
      parseJobAttributes(jobAttrs, options.enumNames),
    );
  }

  /**
   * Fetch one job's attributes (`Get-Job-Attributes`): the ones named, or all.
   */
  job(
    id: number | string,
    names?: readonly string[],
    options?: GetJobAttributesOptions,
  ): Promise<JobResult>;
  job(
    id: number | string,
    options: GetJobAttributesOptions,
  ): Promise<JobResult>;
  async job(
    id: number | string,
    namesOrOptions?: readonly string[] | GetJobAttributesOptions,
    maybeOptions?: GetJobAttributesOptions,
  ): Promise<JobResult> {
    const [names, options] = splitNames(namesOrOptions, maybeOptions);
    const opAttrs = this.operationAttributes(options, this.jobTarget(id));
    if (names.length > 0) opAttrs["requested-attributes"] = names;

    const response = await this.execute(
      Operation.GetJobAttributes,
      [{ tag: DelimiterTag.OperationAttributes, attributes: opAttrs }],
      undefined,
      options,
    );

    const jobAttrs = getGroups(response, DelimiterTag.JobAttributes)[0] ?? {};
    return {
      ...parseJobAttributes(jobAttrs, options.enumNames),
      ...resultOf(response),
    };
  }

  /**
   * Cancel a job (`Cancel-Job`).
   */
  async cancel(
    id: number | string,
    options: CancelJobOptions = {},
  ): Promise<IppResult> {
    const opAttrs = this.operationAttributes(options, this.jobTarget(id));
    if (options.message !== undefined) opAttrs["message"] = options.message;

    return resultOf(
      await this.execute(
        Operation.CancelJob,
        [{ tag: DelimiterTag.OperationAttributes, attributes: opAttrs }],
        undefined,
        options,
      ),
    );
  }

  /**
   * Raw IPP escape hatch for any operation (including Create-Job, Send-Document,
   * CUPS-Get-Printers, CUPS-Get-Default, etc.).
   *
   * Known enum attributes (such as `print-quality`, `orientation-requested`,
   * and `finishings`) accept readable string names as well as numeric codes;
   * unknown names throw a `RangeError` listing the known names, while unknown
   * numbers pass through unchanged.
   *
   * A stream can only be sent once, so with one a redirect or a refused IPP
   * version is an error here rather than a retry.
   */
  async execute(
    operation: number,
    groups: readonly IppAttributeGroupInput[],
    data?: IppDocumentData,
    options: IppRequestOptions = {},
  ): Promise<IppDecodedResponse> {
    const send = (
      document: OutgoingDocument | undefined,
      signal: IppAbortSignal | undefined,
    ): Promise<IppDecodedResponse> =>
      this.send(operation, groups, document, this.openRoute(options), signal);
    return data !== undefined
      ? this.withDocument(data, options, send)
      : this.withRequestLifecycle(options, (signal) => send(undefined, signal));
  }

  /** The attributes every request starts with, in RFC 8011 §4.1.4's order. */
  private operationAttributes(
    options: { readonly requestingUserName?: string },
    target: IppAttributesInput = { "printer-uri": this.uri },
  ): Record<string, IppAttributesInput[string]> {
    const user = options.requestingUserName ?? this.requestingUserName;
    return {
      "attributes-charset": CHARSET,
      "attributes-natural-language": this.language,
      ...target,
      ...(user !== undefined ? { "requesting-user-name": user } : {}),
    };
  }

  private jobTarget(id: number | string): IppAttributesInput {
    if (typeof id === "number") {
      if (!Number.isInteger(id) || id < 1 || id > MAX_INT32) {
        throw new RangeError(
          `Invalid job id ${id}: expected integer in 1..${MAX_INT32}`,
        );
      }
      return { "printer-uri": this.uri, "job-id": id };
    }
    if (typeof id === "string") {
      if (/^[0-9]+$/.test(id)) {
        const numericId = Number(id);
        if (!Number.isInteger(numericId) || numericId < 1 || numericId > MAX_INT32) {
          throw new RangeError(
            `Invalid job id "${id}": expected integer in 1..${MAX_INT32}`,
          );
        }
        return { "printer-uri": this.uri, "job-id": numericId };
      }
      let parsed: URL;
      try {
        parsed = new URL(id);
      } catch {
        throw new TypeError(
          "Invalid job identifier: expected a positive integer job-id or an ipp:, ipps:, http:, or https: job URI",
        );
      }
      const scheme = parsed.protocol;
      if (
        scheme !== "ipp:" &&
        scheme !== "ipps:" &&
        scheme !== "http:" &&
        scheme !== "https:"
      ) {
        throw new TypeError(
          `Unsupported job URI scheme "${scheme}": expected ipp:, ipps:, http:, or https:`,
        );
      }
      if (scheme === "ipp:" || scheme === "ipps:") {
        if (!parsed.href.startsWith(`${scheme}//`)) {
          throw new TypeError(`Invalid ${scheme} job URI: missing authority ("//")`);
        }
        if (parsed.hostname === "") {
          throw new TypeError(`Invalid ${scheme} job URI: missing hostname`);
        }
        const httpScheme = scheme === "ipps:" ? "https:" : "http:";
        try {
          new URL(httpScheme + parsed.href.slice(scheme.length));
        } catch {
          throw new TypeError(`Invalid ${scheme} job URI`);
        }
      }
      return { "job-uri": sanitizeJobUri(id) };
    }
    throw new TypeError("Job id must be a positive integer or absolute job URI string");
  }

  private buildPrintGroups(
    options: PrintOptions,
    documentFormat: string | undefined,
  ): IppAttributeGroupInput[] {
    const opAttrs = this.operationAttributes(options);
    if (options.jobName !== undefined) opAttrs["job-name"] = options.jobName;
    if (options.fidelity !== undefined) {
      opAttrs["ipp-attribute-fidelity"] = options.fidelity;
    }
    if (options.documentName !== undefined) {
      opAttrs["document-name"] = options.documentName;
    }
    if (documentFormat !== undefined) {
      opAttrs["document-format"] = documentFormat;
    }
    if (options.operationAttributes !== undefined) {
      for (const [k, v] of Object.entries(options.operationAttributes)) {
        if (v !== undefined) opAttrs[k] = v;
      }
    }

    const groups: IppAttributeGroupInput[] = [
      { tag: DelimiterTag.OperationAttributes, attributes: opAttrs },
    ];

    const jobAttrs: Record<string, IppAttributesInput[string]> = {};
    if (options.copies !== undefined) jobAttrs["copies"] = options.copies;
    if (options.sides !== undefined) jobAttrs["sides"] = options.sides;
    if (options.media !== undefined) jobAttrs["media"] = options.media;
    if (options.pageRanges !== undefined) {
      jobAttrs["page-ranges"] = options.pageRanges;
    }
    if (options.printQuality !== undefined) {
      jobAttrs["print-quality"] = options.printQuality;
    }
    if (options.orientation !== undefined) {
      jobAttrs["orientation-requested"] = options.orientation;
    }
    if (options.finishings !== undefined) {
      jobAttrs["finishings"] = options.finishings;
    }
    if (options.colorMode !== undefined) {
      jobAttrs["print-color-mode"] = options.colorMode;
    }
    if (options.jobAttributes !== undefined) {
      for (const [k, v] of Object.entries(options.jobAttributes)) {
        if (v !== undefined) jobAttrs[k] = v;
      }
    }

    if (Object.keys(jobAttrs).length > 0) {
      groups.push({ tag: DelimiterTag.JobAttributes, attributes: jobAttrs });
    }

    return groups;
  }

  private normalizeOperationGroups(
    groups: readonly IppAttributeGroupInput[],
  ): readonly IppAttributeGroupInput[] {
    let opGroupIndex = -1;
    for (let i = 0; i < groups.length; i++) {
      if (groups[i]!.tag === DelimiterTag.OperationAttributes) {
        if (opGroupIndex !== -1) {
          throw new TypeError(
            "IPP request may contain at most one OperationAttributes group (RFC 8010 §3.1.1)",
          );
        }
        opGroupIndex = i;
      }
    }
    if (opGroupIndex > 0) {
      throw new TypeError(
        "OperationAttributes group must be the first group in an IPP request (RFC 8010 §3.1.1)",
      );
    }

    const first = groups[0];
    if (first === undefined || first.tag !== DelimiterTag.OperationAttributes) {
      return [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": CHARSET,
            "attributes-natural-language": this.language,
          },
        },
        ...groups,
      ];
    }

    const attrs = first.attributes;
    const charsetValue = hasOwnDefined(attrs, "attributes-charset")
      ? attrs["attributes-charset"]
      : CHARSET;
    const languageValue = hasOwnDefined(attrs, "attributes-natural-language")
      ? attrs["attributes-natural-language"]
      : this.language;

    const merged: Record<string, IppAttributesInput[string]> = {
      "attributes-charset": charsetValue,
      "attributes-natural-language": languageValue,
    };
    for (const [k, v] of Object.entries(attrs)) {
      if (
        v === undefined ||
        k === "attributes-charset" ||
        k === "attributes-natural-language"
      ) {
        continue;
      }
      merged[k] = v;
    }

    return [
      { tag: DelimiterTag.OperationAttributes, attributes: merged },
      ...groups.slice(1),
    ];
  }

  private allocateRequestId(): number {
    const id = this.nextRequestId;
    this.nextRequestId = id >= MAX_INT32 ? 1 : id + 1;
    return id;
  }

  private resolveFetch(): IppFetch {
    if (this.fetchImpl !== undefined) return this.fetchImpl;
    const globalFetch = (globalThis as { fetch?: unknown }).fetch;
    if (typeof globalFetch !== "function") {
      throw new Error(
        "Global fetch is unavailable; pass a custom fetch implementation via PrinterOptions.fetch",
      );
    }
    return globalFetch as IppFetch;
  }

  private async withRequestLifecycle<T>(
    options: IppRequestOptions,
    run: (signal: IppAbortSignal | undefined) => Promise<T>,
  ): Promise<T> {
    const timeout =
      options.timeout !== undefined
        ? validateTimeout(options.timeout)
        : this.defaultTimeout;
    validateMaxResponseBytes(options.maxResponseBytes);

    const signals: IppAbortSignal[] = [];
    if (this.defaultSignal !== undefined) signals.push(this.defaultSignal);
    if (options.signal !== undefined && options.signal !== this.defaultSignal) {
      signals.push(options.signal);
    }

    for (const sig of signals) {
      if (sig.aborted) {
        throw normalizeAbortReason(sig.reason);
      }
    }

    if (signals.length === 0 && timeout === undefined) {
      return run(undefined);
    }

    const controller = new AbortController();
    let timedOut = false;
    let timeoutError: Error | undefined;
    let timer: unknown;
    const cleanups: (() => void)[] = [];

    for (const sig of signals) {
      const onAbort = (): void => {
        controller.abort(normalizeAbortReason(sig.reason));
      };
      sig.addEventListener("abort", onAbort, { once: true });
      cleanups.push(() => sig.removeEventListener("abort", onAbort));
    }

    if (timeout !== undefined) {
      timer = setTimeout(() => {
        timedOut = true;
        timeoutError = createTimeoutError(timeout);
        controller.abort(timeoutError);
      }, timeout);
    }

    try {
      return await run(controller.signal);
    } catch (err) {
      if (timedOut && timeoutError !== undefined) {
        throw timeoutError;
      }
      throw err;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      for (const cleanup of cleanups) {
        cleanup();
      }
    }
  }

  /** Run `send` with the document ready, letting go of a stream if it fails. */
  private async withDocument(
    data: IppDocumentData,
    options: IppRequestOptions,
    send: (
      document: OutgoingDocument,
      signal: IppAbortSignal | undefined,
    ) => Promise<IppDecodedResponse>,
  ): Promise<IppDecodedResponse> {
    if (!isReadableStreamLike(data)) {
      return this.withRequestLifecycle(options, async (signal) =>
        send(await readBytes(data, signal), signal),
      );
    }
    const stream = new StreamDocument(data);
    try {
      const response = await this.withRequestLifecycle(options, (signal) =>
        send(stream, signal),
      );
      if (!stream.isRead) {
        throw new IppError(
          response,
          `The printer answered ${statusName(response.statusCode)} before the whole document was sent`,
        );
      }
      return response;
    } catch (err) {
      throw stream.fail(err);
    }
  }

  private openRoute(options: IppRequestOptions): Route {
    return {
      url: this.url,
      headers: buildRequestHeaders(
        this.urlAuthorization,
        this.baseHeaders,
        options.headers,
      ),
      version:
        options.version !== undefined
          ? parseVersion(options.version)
          : this.currentVersion,
      isOneOff: options.version !== undefined,
      maxResponseBytes:
        validateMaxResponseBytes(options.maxResponseBytes) ??
        this.defaultMaxResponseBytes,
    };
  }

  /** Validate the job, leaving `route` where the printer took the request. */
  private async checkJob(
    groups: readonly IppAttributeGroupInput[],
    route: Route,
    signal: IppAbortSignal | undefined,
  ): Promise<void> {
    try {
      await this.send(Operation.ValidateJob, groups, undefined, route, signal);
    } catch (err) {
      // Some printers don't do Validate-Job properly but print fine.
      const isUnusable =
        err instanceof IppError
          ? err.statusCode === StatusCode.ServerErrorOperationNotSupported ||
            err.statusCode === StatusCode.ClientErrorBadRequest
          : err instanceof IppHttpError &&
            UNUSABLE_CHECK_STATUSES.has(err.status);
      if (!isUnusable) throw err;
    }
  }

  /** Send a request, trying another IPP version if the printer refuses this one. */
  private async send(
    operation: number,
    groups: readonly IppAttributeGroupInput[],
    document: OutgoingDocument | undefined,
    route: Route,
    signal: IppAbortSignal | undefined,
  ): Promise<IppDecodedResponse> {
    const normalizedGroups = resolveGroupEnumNames(
      this.normalizeOperationGroups(groups),
    );
    const canResend = !(document instanceof StreamDocument);
    const tried: IppVersion[] = [];
    // If an HTTP 400 triggers a speculative downgrade and the retry also fails
    // with HTTP 400, restore the original version so checkJob() does not hand
    // Print-Job an unconfirmed downgrade.
    let speculativeFrom: IppVersion | undefined;

    while (true) {
      const version = route.version;
      tried.push(version);

      let response: IppDecodedResponse;
      try {
        response = await this.sendOnce(
          operation,
          normalizedGroups,
          document,
          route,
          signal,
        );
      } catch (err) {
        // Some printers older than IPP/2.0 answer it with HTTP 400 rather than
        // server-error-version-not-supported.
        const next =
          err instanceof IppHttpError &&
          err.status === 400 &&
          canResend &&
          !this.acceptedVersions.has(versionKey(version))
            ? nextVersion(tried)
            : undefined;
        if (next === undefined) {
          if (
            speculativeFrom !== undefined &&
            err instanceof IppHttpError &&
            err.status === 400
          ) {
            route.version = speculativeFrom;
          }
          throw err;
        }
        speculativeFrom ??= version;
        route.version = next;
        continue;
      }

      speculativeFrom = undefined;
      if (response.statusCode !== StatusCode.ServerErrorVersionNotSupported) {
        this.acceptedVersions.add(versionKey(version));
        if (!route.isOneOff) this.currentVersion = version;
        if (!isSuccessStatus(response.statusCode)) throw new IppError(response);
        return response;
      }

      const next = nextVersion(tried, response.version);
      if (next === undefined) throw new IppError(response);
      if (!canResend) {
        // Too late for this stream, but the next call starts where the printer asked.
        if (!route.isOneOff) this.currentVersion = next;
        throw new IppError(response);
      }
      route.version = next;
    }
  }

  /** Send a request at `route.version`, following redirects. */
  private async sendOnce(
    operation: number,
    groups: readonly IppAttributeGroupInput[],
    document: OutgoingDocument | undefined,
    route: Route,
    signal: IppAbortSignal | undefined,
  ): Promise<IppDecodedResponse> {
    const fetchFn = this.resolveFetch();
    const requestId = this.allocateRequestId();
    const stream = document instanceof StreamDocument ? document : undefined;
    const encoded = encodeRequest({
      version: route.version,
      operation,
      requestId,
      groups,
      ...(document !== undefined && !(document instanceof StreamDocument)
        ? { data: document }
        : {}),
    });

    for (let redirects = 0; ; redirects++) {
      const url = route.url;
      const init: IppFetchInit = {
        method: "POST",
        headers: route.headers,
        // The encoder's array is exactly the message, so its buffer is too.
        body: stream?.body(encoded) ?? (encoded.buffer as ArrayBuffer),
        ...(stream !== undefined ? { duplex: "half" } : {}),
        redirect: "manual",
        ...(signal !== undefined ? { signal } : {}),
      };
      const fetchPromise = fetchFn(url, init);
      if (signal !== undefined) {
        fetchPromise.then(
          (lateRes) => {
            if (signal.aborted) {
              cancelQuietly(lateRes.body, normalizeAbortReason(signal.reason));
            }
          },
          () => {},
        );
      }
      const res = await raceWithSignal(fetchPromise, signal);
      const httpError = (message?: string): IppHttpError =>
        new IppHttpError(res.status, res.statusText ?? "", url, message);

      if (res.type !== "opaqueredirect" && res.status >= 200 && res.status < 300) {
        const bytes = await readResponseBytes(
          res,
          route.maxResponseBytes,
          signal,
          httpError,
        );
        const decoded = decodeResponse(bytes);
        // An error status stands without a matching request-id: a printer can
        // refuse a request before it has read one.
        if (
          isSuccessStatus(decoded.statusCode) &&
          decoded.requestId !== requestId
        ) {
          throw new IppDecodeError(
            `Mismatched IPP response request-id: expected ${requestId}, got ${decoded.requestId}`,
            4,
          );
        }
        return decoded;
      }

      const location = res.headers.get("location");
      cancelQuietly(res.body);

      if (res.type === "opaqueredirect" || res.status === 0) {
        throw httpError(
          "HTTP redirect not followable in this runtime (opaque redirect response)",
        );
      }
      if (!REDIRECT_STATUSES.has(res.status)) throw httpError();
      if (!location) {
        throw httpError(`HTTP ${res.status} redirect missing Location header`);
      }
      if (redirects >= MAX_REDIRECTS) {
        throw httpError(
          `Too many redirects (exceeded maximum of ${MAX_REDIRECTS})`,
        );
      }

      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        throw httpError(`HTTP ${res.status} redirect has invalid Location header`);
      }
      if (next.protocol !== "http:" && next.protocol !== "https:") {
        throw httpError(
          `HTTP ${res.status} redirect to unsupported scheme "${next.protocol}"`,
        );
      }
      next.username = "";
      next.password = "";
      next.hash = "";
      if (stream !== undefined) {
        throw httpError(
          `HTTP ${res.status} redirect to ${next.href}, but a stream can't be sent again`,
        );
      }

      if (!shouldKeepRedirectCredentials(new URL(url), next)) {
        route.headers = stripSensitiveRedirectHeaders(route.headers);
      }
      route.url = next.href;
    }
  }
}
