# Changelog

## 0.1.0

Initial release.

- IPP/2.0 wire encoder and decoder (`encode`, `decode`, `encodeRequest`, `decodeRequest`, `encodeResponse`, `decodeResponse`, `getGroups`) covering RFC 8010 value syntaxes, out-of-band tags, nested collections, and `IppDecodeError` byte offsets on malformed input.
- `Printer` client over standard `fetch` (`print`, `attributes`, `validate`, `jobs`, `job`, `cancel`, and raw `execute`) with streamed `ReadableStream` uploads, `ipp:`/`ipps:` URL mapping, URL Basic auth extraction, redirect re-POST handling, automatic IPP version negotiation, `maxResponseBytes` response size capping (default 16 MiB), and `AbortSignal` / `timeout` support.
- Exported IPP/2.0 and CUPS operation codes, status codes, delimiter and value tags, and attribute tag registry.
