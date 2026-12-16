# IPP Response Fixtures

Synthetic IPP wire responses modeled after real printer families. All printer
names, hostnames (`printer.local`, `192.168.1.10`), UUIDs, and usernames are
synthetic.

Files are stored as whitespace-separated hex with `#` comments and loaded by
`test/support/fixtures.js`.

## Fixtures

| File | Modeled family / scenario | How it was made |
|---|---|---|
| `01-cups-get-printer-attributes.hex` | CUPS 2.4 `Get-Printer-Attributes` with 165+ attributes, `1setOf` media/formats/operations, `-05:00` dates, `octetString` supplies/trays, and collections | Built with `test/support/fixture-builder.js` |
| `02-ipp-everywhere-printer.hex` | IPP Everywhere (PWG 5100.14) color MFP: 12-entry nested `media-col-database` (including custom `rangeOfInteger` dimensions and `media-source-properties`), `1setOf` `dpi`/`dpcm` resolutions, `printer-icons` URIs, `finishings-col-database` | Built with `test/support/fixture-builder.js` |
| `03-get-jobs-empty.hex` | `Get-Jobs` returning 0 jobs (`operation-attributes-tag` only) | Hand-written hex |
| `04-get-jobs-single.hex` | `Get-Jobs` returning 1 active job with `+01:00` `dateTime` | Hand-written hex |
| `05-get-jobs-twenty-five.hex` | `Get-Jobs` returning 25 jobs across all IPP job states (`3..9`), `no-value` timestamps, and `nameWithLanguage` job names | Built with `test/support/fixture-builder.js` |
| `06-out-of-band-all-tags.hex` | Every RFC 8010/3380 out-of-band tag (`0x10`, `0x11`, `0x12`, `0x13`, `0x15`, `0x16`, `0x17`) plus a stray payload on `no-value` (`0x13`) | Hand-written hex |
| `07-non-ascii-name-with-language.hex` | `nameWithLanguage` (`0x36`) and `textWithLanguage` (`0x35`) in Japanese, Greek, Arabic, Traditional Chinese, and a non-ASCII language tag | Hand-written hex |
| `08-unknown-vendor-tags.hex` | Unknown vendor tags (`0x5e`, `0x6a`, `0x7f`, unassigned `0x14`) at top level and inside a collection (`0x5f`) | Hand-written hex |
| `09-error-status-with-message.hex` | Error status `0x040a` (`client-error-document-format-not-supported`) with `status-message`, `detailed-status-message`, and `unsupported-attributes-tag` | Hand-written hex |
| `10-additional-groups-unsupported.hex` | `0x0001` response with `operation`, `unsupported`, `job`, `document`, and `subscription` attribute groups | Hand-written hex |
| `11-ipp11-legacy-laser.hex` | IPP/1.1 legacy laser with firmware quirks (2-byte int, `0x02` boolean, month 13 date, bad resolution unit, year-70 RTC, `+05:30` offset) | Built with `test/support/fixture-builder.js` |
| `12-thermal-label-printer.hex` | Thermal label printer (PWG 5100.7) with roll/gap/mark tracking, `rangeOfInteger` media dimensions, 203/300 dpi, zero-margin `media-col-ready` | Built with `test/support/fixture-builder.js` |
| `13-cups-get-printers-multi.hex` | `CUPS-Get-Printers` response with 3 repeated `printer-attributes-tag` groups and `marker-*` supply arrays | Built with `test/support/fixture-builder.js` |
| `14-binary-payload-and-dates.hex` | Non-UTF-8 `octetString` alerts/firmware, year `0..99` dates including `0000-02-29`, and 64 bytes of binary data after `0x03` | Built with `test/support/fixture-builder.js` |

## Regenerating builder fixtures

`test/support/fixture-builder.js` is an independent RFC 8010 wire writer (it does
not import `src/encode.ts`) so the fixtures test `decode()` without circularity.
Regenerate the builder-produced `.hex` files with:

```sh
node test/support/fixture-builder.js --write
```
