import { isBinaryInput, toUint8Array } from "./binary.ts";
import { decodeResponse, getGroups } from "./decode.ts";
import { encodeRequest } from "./encode.ts";
import { Operation, StatusCode, isSuccessStatus, statusName } from "./operations.ts";
import { DelimiterTag } from "./tags.ts";
import {
  IppDecodeError,
  type IppAttributeGroupInput,
  type IppAttributesInput,
  type IppBinaryInput,
  type IppDecodedAttributes,
  type IppDecodedResponse,
  type IppDecodedValue,
  type IppRange,
  type IppTextWithLanguage,
  type IppVersion,
} from "./types.ts";

const DEFAULT_VERSION: IppVersion = { major: 2, minor: 0 };
const FALLBACK_VERSION: IppVersion = { major: 1, minor: 1 };
const DEFAULT_CHARSET = "utf-8";
const DEFAULT_LANGUAGE = "en-us";
const DEFAULT_IPP_PORT = "631";
const MAX_REDIRECTS = 3;
const MAX_INT32 = 0x7fffffff;

const REDIRECT_STATUSES = new Set([301, 302, 307, 308]);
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

export const PRINTER_STATE_NAMES: Readonly<Record<number, string>> = {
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

export const JOB_STATE_NAMES: Readonly<Record<number, string>> = {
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

export interface IppFetchInit {
  readonly method: "POST";
  readonly headers: Record<string, string>;
  readonly body: ArrayBuffer;
  readonly redirect: "manual";
  // Typed as `any` so native `fetch` from DOM, @types/node, and
  // @cloudflare/workers-types is directly assignable without naming a global
  // AbortSignal type in emitted declarations.
  readonly signal?: any;
}

export interface IppFetchHeaders {
  get(name: string): string | null;
}

export interface IppFetchBody {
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
  init?: IppFetchInit,
) => Promise<IppFetchResponse>;

export interface IppBlobLike {
  readonly size?: number;
  readonly type?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface IppReadableStreamReaderLike {
  read(): Promise<{ readonly done: boolean; readonly value?: unknown }>;
  releaseLock?(): void;
  cancel?(reason?: unknown): Promise<unknown>;
}

export interface IppReadableStreamLike {
  getReader(): IppReadableStreamReaderLike;
}

export type IppDocumentData =
  | IppBinaryInput
  | IppBlobLike
  | IppReadableStreamLike;

export interface IppRequestOptions {
  readonly headers?: IppHeadersInit;
  readonly signal?: IppAbortSignal;
  readonly timeout?: number;
  readonly version?: IppVersionInput;
}

export interface PrinterOptions {
  readonly headers?: IppHeadersInit;
  readonly fetch?: IppFetch;
  readonly signal?: IppAbortSignal;
  readonly timeout?: number;
  readonly version?: IppVersionInput;
  readonly charset?: string;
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
  readonly fidelity?: boolean;
  readonly copies?: number;
  readonly sides?: PrintSides;
  readonly media?: string;
  readonly pageRanges?: IppRange | readonly IppRange[];
  readonly printQuality?: number;
  readonly orientation?: number;
  readonly colorMode?: string;
  readonly operationAttributes?: IppAttributesInput;
  readonly jobAttributes?: IppAttributesInput;
}

export type ValidateOptions = PrintOptions;

export interface GetPrinterAttributesOptions extends IppRequestOptions {
  readonly requestedAttributes?: readonly string[];
  readonly documentFormat?: string;
  readonly requestingUserName?: string;
}

export type WhichJobs = "not-completed" | "completed" | "all" | (string & {});

export interface GetJobsOptions extends IppRequestOptions {
  readonly whichJobs?: WhichJobs;
  readonly myJobs?: boolean;
  readonly limit?: number;
  readonly requestedAttributes?: readonly string[];
  readonly requestingUserName?: string;
}

export interface GetJobAttributesOptions extends IppRequestOptions {
  readonly requestedAttributes?: readonly string[];
  readonly requestingUserName?: string;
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

export interface PrinterAttributesResult {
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
  readonly statusCode: number;
  readonly statusName: string;
  readonly statusMessage?: string;
  readonly unsupportedAttributes?: IppDecodedAttributes;
  readonly response: IppDecodedResponse;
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

export interface PrintResult extends IppJob {
  readonly statusCode: number;
  readonly statusName: string;
  readonly statusMessage?: string;
  readonly unsupportedAttributes?: IppDecodedAttributes;
  readonly response: IppDecodedResponse;
}

export interface JobResult extends IppJob {
  readonly statusCode: number;
  readonly statusName: string;
  readonly statusMessage?: string;
  readonly unsupportedAttributes?: IppDecodedAttributes;
  readonly response: IppDecodedResponse;
}

export interface ValidateResult {
  readonly statusCode: number;
  readonly statusName: string;
  readonly statusMessage?: string;
  readonly unsupportedAttributes?: IppDecodedAttributes;
  readonly response: IppDecodedResponse;
}

export interface CancelResult {
  readonly statusCode: number;
  readonly statusName: string;
  readonly statusMessage?: string;
  readonly response: IppDecodedResponse;
}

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
  if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout < 0) {
    throw new RangeError(
      `Invalid timeout ${String(timeout)}: expected a non-negative finite number of milliseconds`,
    );
  }
  return timeout;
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
  onAbort?: () => void,
): Promise<T> {
  if (signal === undefined) return promise;
  if (signal.aborted) {
    onAbort?.();
    // Prevent unhandled rejection if the underlying promise rejects after abort.
    promise.catch(() => {});
    return Promise.reject(normalizeAbortReason(signal.reason));
  }

  return new Promise<T>((resolve, reject) => {
    const handleAbort = (): void => {
      onAbort?.();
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

async function readDocumentData(
  data: IppDocumentData,
  signal: IppAbortSignal | undefined,
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw normalizeAbortReason(signal.reason);
  }

  if (isBinaryInput(data)) {
    return toUint8Array(data, "Document data");
  }

  if (isBlobLike(data)) {
    const ab = await raceWithSignal(data.arrayBuffer(), signal);
    return toUint8Array(ab, "Blob document data");
  }

  if (isReadableStreamLike(data)) {
    const reader = data.getReader();
    const chunks: Uint8Array[] = [];
    let totalLength = 0;
    try {
      while (true) {
        const result = await raceWithSignal(reader.read(), signal, () => {
          void reader.cancel?.(normalizeAbortReason(signal?.reason)).catch(
            () => {},
          );
        });
        if (result.done) break;
        if (result.value !== undefined) {
          const chunk = toUint8Array(result.value, "ReadableStream chunk");
          if (chunk.byteLength > 0) {
            chunks.push(chunk);
            totalLength += chunk.byteLength;
          }
        }
      }
    } catch (err) {
      await reader.cancel?.(err).catch(() => {});
      throw err;
    } finally {
      reader.releaseLock?.();
    }

    if (chunks.length === 0) return new Uint8Array(0);
    if (chunks.length === 1) return chunks[0]!;
    const out = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  throw new TypeError(
    "Document data must be a Uint8Array, ArrayBuffer, ArrayBufferView, Blob, or ReadableStream",
  );
}

function detectDocumentFormat(bytes: Uint8Array): string {
  // PDF magic header "%PDF-" (0x25 0x50 0x44 0x46 0x2d)
  if (
    bytes.byteLength >= 5 &&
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

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength &&
    Object.prototype.toString.call(bytes.buffer) === "[object ArrayBuffer]"
  ) {
    return bytes.buffer as ArrayBuffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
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
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  if (isTextWithLanguage(value)) return value.value;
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
  return typeof values[0] === "number" ? values[0] : undefined;
}

function readNumberArray(
  attrs: IppDecodedAttributes | undefined,
  name: string,
): number[] {
  const values = attrs?.[name];
  if (!values) return [];
  const out: number[] = [];
  for (const val of values) {
    if (typeof val === "number") out.push(val);
  }
  return out;
}

function readFirstBoolean(
  attrs: IppDecodedAttributes | undefined,
  name: string,
): boolean | undefined {
  const values = attrs?.[name];
  if (!values || values.length === 0) return undefined;
  return typeof values[0] === "boolean" ? values[0] : undefined;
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
    const levelVal = levels?.[i];
    const lowVal = lowLevels?.[i];
    const highVal = highLevels?.[i];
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

function parseJobAttributes(attrs: IppDecodedAttributes): IppJob {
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
    attributes: attrs,
  };
}

function isGreaterThanVersion11(version: IppVersion): boolean {
  return version.major > 1 || (version.major === 1 && version.minor > 1);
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
  private readonly charset: string;
  private readonly language: string;
  private readonly requestingUserName: string | undefined;
  private currentVersion: IppVersion;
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
    this.currentVersion = parseVersion(options.version);
    this.charset = options.charset ?? DEFAULT_CHARSET;
    this.language = options.language ?? DEFAULT_LANGUAGE;
    this.requestingUserName = options.requestingUserName;
  }

  /** Active IPP version sent by default on new requests. */
  get version(): IppVersion {
    return this.currentVersion;
  }

  /**
   * Fetch printer attributes (`Get-Printer-Attributes`).
   */
  async attributes(
    namesOrOptions?: readonly string[] | GetPrinterAttributesOptions,
    maybeOptions?: GetPrinterAttributesOptions,
  ): Promise<PrinterAttributesResult> {
    let names: readonly string[] | undefined;
    let options: GetPrinterAttributesOptions;

    if (Array.isArray(namesOrOptions)) {
      names = namesOrOptions;
      options = maybeOptions ?? {};
    } else if (namesOrOptions !== undefined) {
      const opts = namesOrOptions as GetPrinterAttributesOptions;
      names = opts.requestedAttributes;
      options = opts;
    } else {
      options = maybeOptions ?? {};
      names = options.requestedAttributes;
    }

    const opAttrs: Record<string, IppAttributesInput[string]> = {
      "attributes-charset": this.charset,
      "attributes-natural-language": this.language,
      "printer-uri": this.uri,
    };
    const user = options.requestingUserName ?? this.requestingUserName;
    if (user !== undefined) opAttrs["requesting-user-name"] = user;
    if (names !== undefined && names.length > 0) {
      opAttrs["requested-attributes"] = names;
    }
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
    const statusMessage = extractStatusMessage(response);
    const unsupportedAttributes = extractUnsupportedAttributes(response);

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
      attributes: printerAttrs,
      statusCode: response.statusCode,
      statusName: statusName(response.statusCode),
      ...(statusMessage !== undefined ? { statusMessage } : {}),
      ...(unsupportedAttributes !== undefined ? { unsupportedAttributes } : {}),
      response,
    };
  }

  /**
   * Submit a document to print (`Print-Job`).
   */
  async print(
    data: IppDocumentData,
    options: PrintOptions = {},
  ): Promise<PrintResult> {
    const response = await this.withRequestLifecycle(
      options,
      async (effectiveSignal) => {
        const docBytes = await readDocumentData(data, effectiveSignal);
        const documentFormat =
          options.documentFormat ?? detectDocumentFormat(docBytes);
        const groups = this.buildPrintGroups(options, documentFormat);
        return this.executeWithSignal(
          Operation.PrintJob,
          groups,
          docBytes,
          options,
          effectiveSignal,
        );
      },
    );

    const jobAttrs = getGroups(response, DelimiterTag.JobAttributes)[0] ?? {};
    const statusMessage = extractStatusMessage(response);
    const unsupportedAttributes = extractUnsupportedAttributes(response);

    return {
      ...parseJobAttributes(jobAttrs),
      statusCode: response.statusCode,
      statusName: statusName(response.statusCode),
      ...(statusMessage !== undefined ? { statusMessage } : {}),
      ...(unsupportedAttributes !== undefined ? { unsupportedAttributes } : {}),
      response,
    };
  }

  /**
   * Validate job attributes without printing (`Validate-Job`).
   */
  async validate(options: ValidateOptions = {}): Promise<ValidateResult> {
    const groups = this.buildPrintGroups(options, options.documentFormat);
    const response = await this.execute(
      Operation.ValidateJob,
      groups,
      undefined,
      options,
    );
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

  /**
   * List jobs on the printer (`Get-Jobs`). Always returns an array.
   */
  async jobs(options: GetJobsOptions = {}): Promise<IppJob[]> {
    const opAttrs: Record<string, IppAttributesInput[string]> = {
      "attributes-charset": this.charset,
      "attributes-natural-language": this.language,
      "printer-uri": this.uri,
    };
    const user = options.requestingUserName ?? this.requestingUserName;
    if (user !== undefined) opAttrs["requesting-user-name"] = user;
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

    return getGroups(response, DelimiterTag.JobAttributes).map(
      parseJobAttributes,
    );
  }

  /**
   * Fetch attributes for a single job (`Get-Job-Attributes`).
   */
  async job(
    id: number | string,
    namesOrOptions?: readonly string[] | GetJobAttributesOptions,
    maybeOptions?: GetJobAttributesOptions,
  ): Promise<JobResult> {
    let names: readonly string[] | undefined;
    let options: GetJobAttributesOptions;

    if (Array.isArray(namesOrOptions)) {
      names = namesOrOptions;
      options = maybeOptions ?? {};
    } else if (namesOrOptions !== undefined) {
      const opts = namesOrOptions as GetJobAttributesOptions;
      names = opts.requestedAttributes;
      options = opts;
    } else {
      options = maybeOptions ?? {};
      names = options.requestedAttributes;
    }

    const opAttrs = this.buildJobTargetAttributes(id);
    const user = options.requestingUserName ?? this.requestingUserName;
    if (user !== undefined) opAttrs["requesting-user-name"] = user;
    if (names !== undefined && names.length > 0) {
      opAttrs["requested-attributes"] = names;
    }

    const response = await this.execute(
      Operation.GetJobAttributes,
      [{ tag: DelimiterTag.OperationAttributes, attributes: opAttrs }],
      undefined,
      options,
    );

    const jobAttrs = getGroups(response, DelimiterTag.JobAttributes)[0] ?? {};
    const statusMessage = extractStatusMessage(response);
    const unsupportedAttributes = extractUnsupportedAttributes(response);

    return {
      ...parseJobAttributes(jobAttrs),
      statusCode: response.statusCode,
      statusName: statusName(response.statusCode),
      ...(statusMessage !== undefined ? { statusMessage } : {}),
      ...(unsupportedAttributes !== undefined ? { unsupportedAttributes } : {}),
      response,
    };
  }

  /**
   * Cancel a job (`Cancel-Job`).
   */
  async cancel(
    id: number | string,
    options: CancelJobOptions = {},
  ): Promise<CancelResult> {
    const opAttrs = this.buildJobTargetAttributes(id);
    const user = options.requestingUserName ?? this.requestingUserName;
    if (user !== undefined) opAttrs["requesting-user-name"] = user;
    if (options.message !== undefined) opAttrs["message"] = options.message;

    const response = await this.execute(
      Operation.CancelJob,
      [{ tag: DelimiterTag.OperationAttributes, attributes: opAttrs }],
      undefined,
      options,
    );

    const statusMessage = extractStatusMessage(response);
    return {
      statusCode: response.statusCode,
      statusName: statusName(response.statusCode),
      ...(statusMessage !== undefined ? { statusMessage } : {}),
      response,
    };
  }

  /**
   * Raw IPP escape hatch for any operation (including Create-Job, Send-Document,
   * CUPS-Get-Printers, CUPS-Get-Default, etc.).
   */
  async execute(
    operation: number,
    groups: readonly IppAttributeGroupInput[],
    data?: IppDocumentData,
    options: IppRequestOptions = {},
  ): Promise<IppDecodedResponse> {
    return this.withRequestLifecycle(options, async (effectiveSignal) => {
      const payload =
        data !== undefined
          ? await readDocumentData(data, effectiveSignal)
          : undefined;
      return this.executeWithSignal(
        operation,
        groups,
        payload,
        options,
        effectiveSignal,
      );
    });
  }

  private buildJobTargetAttributes(
    id: number | string,
  ): Record<string, IppAttributesInput[string]> {
    const opAttrs: Record<string, IppAttributesInput[string]> = {
      "attributes-charset": this.charset,
      "attributes-natural-language": this.language,
    };
    if (typeof id === "number") {
      if (!Number.isInteger(id) || id < 1 || id > MAX_INT32) {
        throw new RangeError(
          `Invalid job id ${id}: expected integer in 1..${MAX_INT32}`,
        );
      }
      opAttrs["printer-uri"] = this.uri;
      opAttrs["job-id"] = id;
    } else if (typeof id === "string") {
      if (/^[0-9]+$/.test(id)) {
        const numericId = Number(id);
        if (!Number.isInteger(numericId) || numericId < 1 || numericId > MAX_INT32) {
          throw new RangeError(
            `Invalid job id "${id}": expected integer in 1..${MAX_INT32}`,
          );
        }
        opAttrs["printer-uri"] = this.uri;
        opAttrs["job-id"] = numericId;
      } else {
        try {
          new URL(id);
        } catch {
          throw new TypeError(
            `Invalid job identifier "${id}": expected a positive integer job-id or an absolute job URI`,
          );
        }
        opAttrs["job-uri"] = id;
      }
    } else {
      throw new TypeError("Job id must be a positive integer or absolute job URI string");
    }
    return opAttrs;
  }

  private buildPrintGroups(
    options: PrintOptions,
    documentFormat: string | undefined,
  ): IppAttributeGroupInput[] {
    const opAttrs: Record<string, IppAttributesInput[string]> = {
      "attributes-charset": this.charset,
      "attributes-natural-language": this.language,
      "printer-uri": this.uri,
    };
    const user = options.requestingUserName ?? this.requestingUserName;
    if (user !== undefined) opAttrs["requesting-user-name"] = user;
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
    const first = groups[0];
    if (first === undefined || first.tag !== DelimiterTag.OperationAttributes) {
      return [
        {
          tag: DelimiterTag.OperationAttributes,
          attributes: {
            "attributes-charset": this.charset,
            "attributes-natural-language": this.language,
          },
        },
        ...groups,
      ];
    }

    const attrs = first.attributes;
    const charsetValue = hasOwnDefined(attrs, "attributes-charset")
      ? attrs["attributes-charset"]
      : this.charset;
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

  private async executeWithSignal(
    operation: number,
    groups: readonly IppAttributeGroupInput[],
    payload: Uint8Array | undefined,
    options: IppRequestOptions,
    effectiveSignal: IppAbortSignal | undefined,
  ): Promise<IppDecodedResponse> {
    const normalizedGroups = this.normalizeOperationGroups(groups);
    const headers = buildRequestHeaders(
      this.urlAuthorization,
      this.baseHeaders,
      options.headers,
    );

    const hasExplicitVersion = options.version !== undefined;
    const initialVersion = hasExplicitVersion
      ? parseVersion(options.version)
      : this.currentVersion;

    let decoded = await this.sendOnce(
      operation,
      normalizedGroups,
      payload,
      initialVersion,
      headers,
      effectiveSignal,
    );

    if (
      decoded.statusCode === StatusCode.ServerErrorVersionNotSupported &&
      isGreaterThanVersion11(initialVersion)
    ) {
      decoded = await this.sendOnce(
        operation,
        normalizedGroups,
        payload,
        FALLBACK_VERSION,
        headers,
        effectiveSignal,
      );
      if (
        decoded.statusCode !== StatusCode.ServerErrorVersionNotSupported &&
        !hasExplicitVersion
      ) {
        this.currentVersion = FALLBACK_VERSION;
      }
    }

    if (!isSuccessStatus(decoded.statusCode)) {
      throw new IppError(decoded);
    }

    return decoded;
  }

  private async sendOnce(
    operation: number,
    groups: readonly IppAttributeGroupInput[],
    payload: Uint8Array | undefined,
    version: IppVersion,
    requestHeaders: Record<string, string>,
    effectiveSignal: IppAbortSignal | undefined,
  ): Promise<IppDecodedResponse> {
    const fetchFn = this.resolveFetch();
    const requestId = this.allocateRequestId();
    const encoded = encodeRequest({
      version,
      operation,
      requestId,
      groups,
      ...(payload !== undefined ? { data: payload } : {}),
    });
    const body = toExactArrayBuffer(encoded);

    let currentUrl = this.url;
    let currentHeaders = requestHeaders;
    let redirects = 0;

    while (true) {
      const init: IppFetchInit =
        effectiveSignal !== undefined
          ? {
              method: "POST",
              headers: currentHeaders,
              body,
              redirect: "manual",
              signal: effectiveSignal,
            }
          : {
              method: "POST",
              headers: currentHeaders,
              body,
              redirect: "manual",
            };

      const res = await raceWithSignal(
        fetchFn(currentUrl, init),
        effectiveSignal,
      );

      if (res.type === "opaqueredirect" || res.status === 0) {
        await res.body?.cancel?.().catch(() => {});
        throw new IppHttpError(
          res.status,
          res.statusText ?? "",
          currentUrl,
          "HTTP redirect not followable in this runtime (opaque redirect response)",
        );
      }

      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers.get("location");
        await res.body?.cancel?.().catch(() => {});

        if (!location) {
          throw new IppHttpError(
            res.status,
            res.statusText ?? "",
            currentUrl,
            `HTTP ${res.status} redirect missing Location header`,
          );
        }

        if (redirects >= MAX_REDIRECTS) {
          throw new IppHttpError(
            res.status,
            res.statusText ?? "",
            currentUrl,
            `Too many redirects (exceeded maximum of ${MAX_REDIRECTS})`,
          );
        }

        const prevParsed = new URL(currentUrl);
        let nextParsed: URL;
        try {
          nextParsed = new URL(location, currentUrl);
        } catch {
          throw new IppHttpError(
            res.status,
            res.statusText ?? "",
            currentUrl,
            `HTTP ${res.status} redirect has invalid Location header`,
          );
        }

        if (
          nextParsed.protocol !== "http:" &&
          nextParsed.protocol !== "https:"
        ) {
          throw new IppHttpError(
            res.status,
            res.statusText ?? "",
            currentUrl,
            `HTTP ${res.status} redirect to unsupported scheme "${nextParsed.protocol}"`,
          );
        }

        nextParsed.username = "";
        nextParsed.password = "";
        nextParsed.hash = "";

        if (!shouldKeepRedirectCredentials(prevParsed, nextParsed)) {
          currentHeaders = stripSensitiveRedirectHeaders(currentHeaders);
        }

        currentUrl = nextParsed.href;
        redirects += 1;
        continue;
      }

      if (res.status < 200 || res.status >= 300) {
        await res.body?.cancel?.().catch(() => {});
        throw new IppHttpError(res.status, res.statusText ?? "", currentUrl);
      }

      const buf = await raceWithSignal(res.arrayBuffer(), effectiveSignal);
      const decoded = decodeResponse(buf);
      if (decoded.requestId !== requestId) {
        throw new IppDecodeError(
          `Mismatched IPP response request-id: expected ${requestId}, got ${decoded.requestId}`,
          4,
        );
      }
      return decoded;
    }
  }
}
