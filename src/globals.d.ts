/**
 * Minimal ambient declarations for runtime Web API globals available in
 * Cloudflare Workers, Node, Deno, and Bun, allowing tsconfig to exclude the
 * DOM lib. Public declarations in dist/*.d.ts must never reference these names.
 */

interface TextEncoder {
  readonly encoding: string;
  encode(input?: string): Uint8Array;
  encodeInto(
    source: string,
    destination: Uint8Array,
  ): { readonly read: number; readonly written: number };
}

declare var TextEncoder: {
  prototype: TextEncoder;
  new (): TextEncoder;
};

interface TextDecoderOptions {
  fatal?: boolean;
  ignoreBOM?: boolean;
}

interface TextDecodeOptions {
  stream?: boolean;
}

interface TextDecoder {
  readonly encoding: string;
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;
  decode(input?: ArrayBufferView | ArrayBuffer, options?: TextDecodeOptions): string;
}

declare var TextDecoder: {
  prototype: TextDecoder;
  new (label?: string, options?: TextDecoderOptions): TextDecoder;
};

interface URL {
  href: string;
  readonly origin: string;
  protocol: string;
  username: string;
  password: string;
  hostname: string;
  port: string;
  pathname: string;
  search: string;
  hash: string;
  toString(): string;
}

declare var URL: {
  prototype: URL;
  new (url: string, base?: string | URL): URL;
};

interface AbortSignal {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(
    type: "abort",
    listener: () => void,
    options?: { readonly once?: boolean },
  ): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

interface AbortController {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
}

declare var AbortController: {
  prototype: AbortController;
  new (): AbortController;
};

interface Headers {
  get(name: string): string | null;
  forEach(callbackfn: (value: string, key: string) => void): void;
}

interface ReadableStreamReadResult<T> {
  readonly done: boolean;
  readonly value?: T;
}

interface ReadableStreamDefaultReader<R = Uint8Array> {
  read(): Promise<ReadableStreamReadResult<R>>;
  releaseLock(): void;
  cancel(reason?: unknown): Promise<void>;
}

interface ReadableStream<R = Uint8Array> {
  getReader(): ReadableStreamDefaultReader<R>;
  cancel(reason?: unknown): Promise<void>;
}

declare var ReadableStream: {
  prototype: ReadableStream;
  new <R = Uint8Array>(
    source: {
      pull?(controller: {
        enqueue(chunk: R): void;
        close(): void;
      }): Promise<void> | void;
      cancel?(reason?: unknown): Promise<void> | void;
    },
    strategy?: { readonly highWaterMark?: number },
  ): ReadableStream<R>;
};

interface Blob {
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface RequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: ArrayBuffer | Uint8Array | null;
  redirect?: "follow" | "error" | "manual";
  signal?: AbortSignal | null;
}

interface Request {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
}

interface Response {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly type: string;
  readonly headers: Headers;
  readonly body: ReadableStream<Uint8Array> | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

declare function fetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response>;

declare function setTimeout(callback: () => void, ms?: number): unknown;
declare function clearTimeout(id: unknown): void;
