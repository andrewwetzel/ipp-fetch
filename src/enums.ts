import { ValueTag } from "./tags.ts";
import type {
  IppDecodedAttributes,
  IppDecodedCollection,
  IppDecodedValue,
} from "./types.ts";

/**
 * IPP enum value tables, CUPS `printer-type` bitmask constants, known keyword
 * lists for `job-state-reasons` and `printer-state-reasons`, and bidirectional
 * `enumName` / `enumValue` lookup helpers.
 */

export const PrintQuality = {
  Draft: 3,
  Normal: 4,
  High: 5,
} as const;

export type PrintQuality = (typeof PrintQuality)[keyof typeof PrintQuality];

export type PrintQualityName = "draft" | "normal" | "high";

export const Orientation = {
  Portrait: 3,
  Landscape: 4,
  ReverseLandscape: 5,
  ReversePortrait: 6,
  None: 7,
} as const;

export type Orientation = (typeof Orientation)[keyof typeof Orientation];

export type OrientationName =
  | "portrait"
  | "landscape"
  | "reverse-landscape"
  | "reverse-portrait"
  | "none";

export const Finishings = {
  None: 3,
  Staple: 4,
  Punch: 5,
  Cover: 6,
  Bind: 7,
  SaddleStitch: 8,
  EdgeStitch: 9,
  Fold: 10,
  Trim: 11,
  Bale: 12,
  BookletMaker: 13,
  JogOffset: 14,
  Coat: 15,
  Laminate: 16,
  StapleTopLeft: 20,
  StapleBottomLeft: 21,
  StapleTopRight: 22,
  StapleBottomRight: 23,
  EdgeStitchLeft: 24,
  EdgeStitchTop: 25,
  EdgeStitchRight: 26,
  EdgeStitchBottom: 27,
  StapleDualLeft: 28,
  StapleDualTop: 29,
  StapleDualRight: 30,
  StapleDualBottom: 31,
  StapleTripleLeft: 32,
  StapleTripleTop: 33,
  StapleTripleRight: 34,
  StapleTripleBottom: 35,
  BindLeft: 50,
  BindTop: 51,
  BindRight: 52,
  BindBottom: 53,
  TrimAfterPages: 60,
  TrimAfterDocuments: 61,
  TrimAfterCopies: 62,
  TrimAfterJob: 63,
  PunchTopLeft: 70,
  PunchBottomLeft: 71,
  PunchTopRight: 72,
  PunchBottomRight: 73,
  PunchDualLeft: 74,
  PunchDualTop: 75,
  PunchDualRight: 76,
  PunchDualBottom: 77,
  PunchTripleLeft: 78,
  PunchTripleTop: 79,
  PunchTripleRight: 80,
  PunchTripleBottom: 81,
  PunchQuadLeft: 82,
  PunchQuadTop: 83,
  PunchQuadRight: 84,
  PunchQuadBottom: 85,
  PunchMultipleLeft: 86,
  PunchMultipleTop: 87,
  PunchMultipleRight: 88,
  PunchMultipleBottom: 89,
  FoldAccordion: 90,
  FoldDoubleGate: 91,
  FoldGate: 92,
  FoldHalf: 93,
  FoldHalfZ: 94,
  FoldLeftGate: 95,
  FoldLetter: 96,
  FoldParallel: 97,
  FoldPoster: 98,
  FoldRightGate: 99,
  FoldZ: 100,
  FoldEngineeringZ: 101,
} as const;

export type Finishings = (typeof Finishings)[keyof typeof Finishings];

export const FINISHINGS_ENUM: Readonly<Record<number, string>> = {
  [Finishings.None]: "none",
  [Finishings.Staple]: "staple",
  [Finishings.Punch]: "punch",
  [Finishings.Cover]: "cover",
  [Finishings.Bind]: "bind",
  [Finishings.SaddleStitch]: "saddle-stitch",
  [Finishings.EdgeStitch]: "edge-stitch",
  [Finishings.Fold]: "fold",
  [Finishings.Trim]: "trim",
  [Finishings.Bale]: "bale",
  [Finishings.BookletMaker]: "booklet-maker",
  [Finishings.JogOffset]: "jog-offset",
  [Finishings.Coat]: "coat",
  [Finishings.Laminate]: "laminate",
  [Finishings.StapleTopLeft]: "staple-top-left",
  [Finishings.StapleBottomLeft]: "staple-bottom-left",
  [Finishings.StapleTopRight]: "staple-top-right",
  [Finishings.StapleBottomRight]: "staple-bottom-right",
  [Finishings.EdgeStitchLeft]: "edge-stitch-left",
  [Finishings.EdgeStitchTop]: "edge-stitch-top",
  [Finishings.EdgeStitchRight]: "edge-stitch-right",
  [Finishings.EdgeStitchBottom]: "edge-stitch-bottom",
  [Finishings.StapleDualLeft]: "staple-dual-left",
  [Finishings.StapleDualTop]: "staple-dual-top",
  [Finishings.StapleDualRight]: "staple-dual-right",
  [Finishings.StapleDualBottom]: "staple-dual-bottom",
  [Finishings.StapleTripleLeft]: "staple-triple-left",
  [Finishings.StapleTripleTop]: "staple-triple-top",
  [Finishings.StapleTripleRight]: "staple-triple-right",
  [Finishings.StapleTripleBottom]: "staple-triple-bottom",
  [Finishings.BindLeft]: "bind-left",
  [Finishings.BindTop]: "bind-top",
  [Finishings.BindRight]: "bind-right",
  [Finishings.BindBottom]: "bind-bottom",
  [Finishings.TrimAfterPages]: "trim-after-pages",
  [Finishings.TrimAfterDocuments]: "trim-after-documents",
  [Finishings.TrimAfterCopies]: "trim-after-copies",
  [Finishings.TrimAfterJob]: "trim-after-job",
  [Finishings.PunchTopLeft]: "punch-top-left",
  [Finishings.PunchBottomLeft]: "punch-bottom-left",
  [Finishings.PunchTopRight]: "punch-top-right",
  [Finishings.PunchBottomRight]: "punch-bottom-right",
  [Finishings.PunchDualLeft]: "punch-dual-left",
  [Finishings.PunchDualTop]: "punch-dual-top",
  [Finishings.PunchDualRight]: "punch-dual-right",
  [Finishings.PunchDualBottom]: "punch-dual-bottom",
  [Finishings.PunchTripleLeft]: "punch-triple-left",
  [Finishings.PunchTripleTop]: "punch-triple-top",
  [Finishings.PunchTripleRight]: "punch-triple-right",
  [Finishings.PunchTripleBottom]: "punch-triple-bottom",
  [Finishings.PunchQuadLeft]: "punch-quad-left",
  [Finishings.PunchQuadTop]: "punch-quad-top",
  [Finishings.PunchQuadRight]: "punch-quad-right",
  [Finishings.PunchQuadBottom]: "punch-quad-bottom",
  [Finishings.PunchMultipleLeft]: "punch-multiple-left",
  [Finishings.PunchMultipleTop]: "punch-multiple-top",
  [Finishings.PunchMultipleRight]: "punch-multiple-right",
  [Finishings.PunchMultipleBottom]: "punch-multiple-bottom",
  [Finishings.FoldAccordion]: "fold-accordion",
  [Finishings.FoldDoubleGate]: "fold-double-gate",
  [Finishings.FoldGate]: "fold-gate",
  [Finishings.FoldHalf]: "fold-half",
  [Finishings.FoldHalfZ]: "fold-half-z",
  [Finishings.FoldLeftGate]: "fold-left-gate",
  [Finishings.FoldLetter]: "fold-letter",
  [Finishings.FoldParallel]: "fold-parallel",
  [Finishings.FoldPoster]: "fold-poster",
  [Finishings.FoldRightGate]: "fold-right-gate",
  [Finishings.FoldZ]: "fold-z",
  [Finishings.FoldEngineeringZ]: "fold-engineering-z",
};

export type FinishingName =
  | "none"
  | "staple"
  | "punch"
  | "cover"
  | "bind"
  | "saddle-stitch"
  | "edge-stitch"
  | "fold"
  | "trim"
  | "bale"
  | "booklet-maker"
  | "jog-offset"
  | "coat"
  | "laminate"
  | "staple-top-left"
  | "staple-bottom-left"
  | "staple-top-right"
  | "staple-bottom-right"
  | "edge-stitch-left"
  | "edge-stitch-top"
  | "edge-stitch-right"
  | "edge-stitch-bottom"
  | "staple-dual-left"
  | "staple-dual-top"
  | "staple-dual-right"
  | "staple-dual-bottom"
  | "staple-triple-left"
  | "staple-triple-top"
  | "staple-triple-right"
  | "staple-triple-bottom"
  | "bind-left"
  | "bind-top"
  | "bind-right"
  | "bind-bottom"
  | "trim-after-pages"
  | "trim-after-documents"
  | "trim-after-copies"
  | "trim-after-job"
  | "punch-top-left"
  | "punch-bottom-left"
  | "punch-top-right"
  | "punch-bottom-right"
  | "punch-dual-left"
  | "punch-dual-top"
  | "punch-dual-right"
  | "punch-dual-bottom"
  | "punch-triple-left"
  | "punch-triple-top"
  | "punch-triple-right"
  | "punch-triple-bottom"
  | "punch-quad-left"
  | "punch-quad-top"
  | "punch-quad-right"
  | "punch-quad-bottom"
  | "punch-multiple-left"
  | "punch-multiple-top"
  | "punch-multiple-right"
  | "punch-multiple-bottom"
  | "fold-accordion"
  | "fold-double-gate"
  | "fold-gate"
  | "fold-half"
  | "fold-half-z"
  | "fold-left-gate"
  | "fold-letter"
  | "fold-parallel"
  | "fold-poster"
  | "fold-right-gate"
  | "fold-z"
  | "fold-engineering-z";

export const PRINT_QUALITY_ENUM: Readonly<Record<number, string>> = {
  [PrintQuality.Draft]: "draft",
  [PrintQuality.Normal]: "normal",
  [PrintQuality.High]: "high",
};

export const ORIENTATION_REQUESTED_ENUM: Readonly<Record<number, string>> = {
  [Orientation.Portrait]: "portrait",
  [Orientation.Landscape]: "landscape",
  [Orientation.ReverseLandscape]: "reverse-landscape",
  [Orientation.ReversePortrait]: "reverse-portrait",
  [Orientation.None]: "none",
};

export const MEDIA_SOURCE_FEED_ORIENTATION_ENUM: Readonly<
  Record<number, string>
> = {
  [Orientation.Portrait]: "portrait",
  [Orientation.Landscape]: "landscape",
  [Orientation.ReverseLandscape]: "reverse-landscape",
  [Orientation.ReversePortrait]: "reverse-portrait",
};

export const PRINTER_STATE_ENUM: Readonly<Record<number, string>> = {
  3: "idle",
  4: "processing",
  5: "stopped",
};

export const JOB_STATE_ENUM: Readonly<Record<number, string>> = {
  3: "pending",
  4: "pending-held",
  5: "processing",
  6: "processing-stopped",
  7: "canceled",
  8: "aborted",
  9: "completed",
};

export const DOCUMENT_STATE_ENUM: Readonly<Record<number, string>> = {
  3: "pending",
  5: "processing",
  6: "processing-stopped",
  7: "canceled",
  8: "aborted",
  9: "completed",
};

export const RESOURCE_STATE_ENUM: Readonly<Record<number, string>> = {
  3: "pending",
  4: "available",
  5: "installed",
  6: "canceled",
  7: "aborted",
};

export const CLIENT_TYPE_ENUM: Readonly<Record<number, string>> = {
  3: "application",
  4: "operating-system",
  5: "driver",
  6: "other",
};

export const JOB_COLLATION_TYPE_ENUM: Readonly<Record<number, string>> = {
  1: "other",
  2: "unknown",
  3: "uncollated-sheets",
  4: "collated-documents",
  5: "uncollated-documents",
};

export const PrinterWifiState = {
  Off: 3,
  NotConfigured: 4,
  NotVisible: 5,
  CannotJoin: 6,
  Joining: 7,
  On: 8,
} as const;

export type PrinterWifiState =
  (typeof PrinterWifiState)[keyof typeof PrinterWifiState];

export const PRINTER_WIFI_STATE_ENUM: Readonly<Record<number, string>> = {
  [PrinterWifiState.Off]: "off",
  [PrinterWifiState.NotConfigured]: "not-configured",
  [PrinterWifiState.NotVisible]: "not-visible",
  [PrinterWifiState.CannotJoin]: "cannot-join",
  [PrinterWifiState.Joining]: "joining",
  [PrinterWifiState.On]: "on",
};

/**
 * IANA IPP `operations-supported` enum values (RFC 8011, RFC 3380,
 * RFC 3995/3996/3998, PWG 5100.5/11/13/14/15/18/22, and CUPS extensions).
 */
export const OPERATIONS_SUPPORTED_ENUM: Readonly<Record<number, string>> = {
  0x0002: "Print-Job",
  0x0003: "Print-URI",
  0x0004: "Validate-Job",
  0x0005: "Create-Job",
  0x0006: "Send-Document",
  0x0007: "Send-URI",
  0x0008: "Cancel-Job",
  0x0009: "Get-Job-Attributes",
  0x000a: "Get-Jobs",
  0x000b: "Get-Printer-Attributes",
  0x000c: "Hold-Job",
  0x000d: "Release-Job",
  0x000e: "Restart-Job",
  0x0010: "Pause-Printer",
  0x0011: "Resume-Printer",
  0x0012: "Purge-Jobs",
  0x0013: "Set-Printer-Attributes",
  0x0014: "Set-Job-Attributes",
  0x0015: "Get-Printer-Supported-Values",
  0x0016: "Create-Printer-Subscriptions",
  0x0017: "Create-Job-Subscriptions",
  0x0018: "Get-Subscription-Attributes",
  0x0019: "Get-Subscriptions",
  0x001a: "Renew-Subscription",
  0x001b: "Cancel-Subscription",
  0x001c: "Get-Notifications",
  0x001e: "Get-Resource-Attributes",
  0x0020: "Get-Resources",
  0x0022: "Enable-Printer",
  0x0023: "Disable-Printer",
  0x0024: "Pause-Printer-After-Current-Job",
  0x0025: "Hold-New-Jobs",
  0x0026: "Release-Held-New-Jobs",
  0x0027: "Deactivate-Printer",
  0x0028: "Activate-Printer",
  0x0029: "Restart-Printer",
  0x002a: "Shutdown-Printer",
  0x002b: "Startup-Printer",
  0x002c: "Reprocess-Job",
  0x002d: "Cancel-Current-Job",
  0x002e: "Suspend-Current-Job",
  0x002f: "Resume-Job",
  0x0030: "Promote-Job",
  0x0031: "Schedule-Job-After",
  0x0033: "Cancel-Document",
  0x0034: "Get-Document-Attributes",
  0x0035: "Get-Documents",
  0x0036: "Delete-Document",
  0x0037: "Set-Document-Attributes",
  0x0038: "Cancel-Jobs",
  0x0039: "Cancel-My-Jobs",
  0x003a: "Resubmit-Job",
  0x003b: "Close-Job",
  0x003c: "Identify-Printer",
  0x003d: "Validate-Document",
  0x003e: "Add-Document-Images",
  0x003f: "Acknowledge-Document",
  0x0040: "Acknowledge-Identify-Printer",
  0x0041: "Acknowledge-Job",
  0x0042: "Fetch-Document",
  0x0043: "Fetch-Job",
  0x0044: "Get-Output-Device-Attributes",
  0x0045: "Update-Active-Jobs",
  0x0046: "Deregister-Output-Device",
  0x0047: "Update-Document-Status",
  0x0048: "Update-Job-Status",
  0x0049: "Update-Output-Device-Attributes",
  0x004a: "Get-Next-Document-Data",
  0x004b: "Allocate-Printer-Resources",
  0x004c: "Create-Printer",
  0x004d: "Deallocate-Printer-Resources",
  0x004e: "Delete-Printer",
  0x004f: "Get-Printers",
  0x0050: "Shutdown-One-Printer",
  0x0051: "Startup-One-Printer",
  0x0052: "Cancel-Resource",
  0x0053: "Create-Resource",
  0x0054: "Install-Resource",
  0x0055: "Send-Resource-Data",
  0x0056: "Set-Resource-Attributes",
  0x0057: "Create-Resource-Subscriptions",
  0x0058: "Create-System-Subscriptions",
  0x0059: "Disable-All-Printers",
  0x005a: "Enable-All-Printers",
  0x005b: "Get-System-Attributes",
  0x005c: "Get-System-Supported-Values",
  0x005d: "Pause-All-Printers",
  0x005e: "Pause-All-Printers-After-Current-Job",
  0x005f: "Register-Output-Device",
  0x0060: "Restart-System",
  0x0061: "Resume-All-Printers",
  0x0062: "Set-System-Attributes",
  0x0063: "Shutdown-All-Printers",
  0x0064: "Startup-All-Printers",
  0x0065: "Get-Printer-Resources",
  0x0066: "Get-User-Printer-Attributes",
  0x0067: "Restart-One-Printer",
  0x0068: "Acknowledge-Encrypted-Job-Attributes",
  0x0069: "Fetch-Encrypted-Job-Attributes",
  0x006a: "Get-Encrypted-Job-Attributes",

  // CUPS extensions
  0x4001: "CUPS-Get-Default",
  0x4002: "CUPS-Get-Printers",
  0x4003: "CUPS-Add-Modify-Printer",
  0x4004: "CUPS-Delete-Printer",
  0x4005: "CUPS-Get-Classes",
  0x4006: "CUPS-Add-Modify-Class",
  0x4007: "CUPS-Delete-Class",
  0x4008: "CUPS-Accept-Jobs",
  0x4009: "CUPS-Reject-Jobs",
  0x400a: "CUPS-Set-Default",
  0x400b: "CUPS-Get-Devices",
  0x400c: "CUPS-Get-PPDs",
  0x400d: "CUPS-Move-Job",
  0x400e: "CUPS-Authenticate-Job",
  0x400f: "CUPS-Get-PPD",
  0x4027: "CUPS-Get-Document",
  0x4028: "CUPS-Create-Local-Printer",
};

/**
 * CUPS `printer-type` bitmask constants (`cups_ptype_e`).
 */
export const PrinterType = {
  Local: 0x00000000,
  Class: 0x00000001,
  Remote: 0x00000002,
  Bw: 0x00000004,
  Color: 0x00000008,
  Duplex: 0x00000010,
  Staple: 0x00000020,
  Copies: 0x00000040,
  Collate: 0x00000080,
  Punch: 0x00000100,
  Cover: 0x00000200,
  Bind: 0x00000400,
  Sort: 0x00000800,
  Small: 0x00001000,
  Medium: 0x00002000,
  Large: 0x00004000,
  Variable: 0x00008000,
  Default: 0x00020000,
  Fax: 0x00040000,
  Rejecting: 0x00080000,
  NotShared: 0x00200000,
  Authenticated: 0x00400000,
  Commands: 0x00800000,
  Discovered: 0x01000000,
  Scanner: 0x02000000,
  Mfp: 0x04000000,
  ThreeD: 0x08000000,
  Fold: 0x10000000,
} as const;

export type PrinterType = (typeof PrinterType)[keyof typeof PrinterType];

export const PRINTER_TYPE_BITS: Readonly<Record<number, string>> = {
  [PrinterType.Local]: "local",
  [PrinterType.Class]: "class",
  [PrinterType.Remote]: "remote",
  [PrinterType.Bw]: "bw",
  [PrinterType.Color]: "color",
  [PrinterType.Duplex]: "duplex",
  [PrinterType.Staple]: "staple",
  [PrinterType.Copies]: "copies",
  [PrinterType.Collate]: "collate",
  [PrinterType.Punch]: "punch",
  [PrinterType.Cover]: "cover",
  [PrinterType.Bind]: "bind",
  [PrinterType.Sort]: "sort",
  [PrinterType.Small]: "small",
  [PrinterType.Medium]: "medium",
  [PrinterType.Large]: "large",
  [PrinterType.Variable]: "variable",
  [PrinterType.Default]: "default",
  [PrinterType.Fax]: "fax",
  [PrinterType.Rejecting]: "rejecting",
  [PrinterType.NotShared]: "not-shared",
  [PrinterType.Authenticated]: "authenticated",
  [PrinterType.Commands]: "commands",
  [PrinterType.Discovered]: "discovered",
  [PrinterType.Scanner]: "scanner",
  [PrinterType.Mfp]: "mfp",
  [PrinterType.ThreeD]: "3d",
  [PrinterType.Fold]: "fold",
};

const PRINTER_TYPE_FLAG_ENTRIES: readonly (readonly [number, string])[] =
  Object.entries(PRINTER_TYPE_BITS)
    .map(([bit, name]) => [Number(bit), name] as const)
    .filter(([bit]) => bit !== 0)
    .sort((a, b) => a[0] - b[0]);

/**
 * Decode a CUPS `printer-type` bitmask into its list of set flag names.
 * Returns `["local"]` for `0` and `[]` for non-integers or masks with no known bits.
 */
export function printerTypeFlags(mask: number): string[] {
  if (!Number.isInteger(mask)) return [];
  if (mask === 0) return ["local"];
  const flags: string[] = [];
  for (const [bit, name] of PRINTER_TYPE_FLAG_ENTRIES) {
    if ((mask & bit) !== 0) {
      flags.push(name);
    }
  }
  return flags;
}

/**
 * Known `job-state-reasons` keywords (RFC 8011 §5.3.8, PWG 5100.3/7/11/13/14).
 * These are IPP keywords (wire tag `0x44`), not enums.
 */
export const JOB_STATE_REASONS: readonly string[] = [
  "aborted-by-system",
  "account-authorization-failed",
  "account-closed",
  "account-info-needed",
  "account-limit-reached",
  "compression-error",
  "conflicting-attributes",
  "connected-to-destination",
  "connecting-to-destination",
  "destination-uri-failed",
  "digital-signature-did-not-verify",
  "digital-signature-type-not-supported",
  "document-access-error",
  "document-format-error",
  "document-password-error",
  "document-permission-error",
  "document-security-error",
  "document-unprintable-error",
  "errors-detected",
  "job-canceled-at-device",
  "job-canceled-by-operator",
  "job-canceled-by-user",
  "job-completed-successfully",
  "job-completed-with-errors",
  "job-completed-with-warnings",
  "job-data-insufficient",
  "job-delay-output-until-specified",
  "job-digital-signature-wait",
  "job-fetchable",
  "job-held-for-release",
  "job-held-for-review",
  "job-hold-until-specified",
  "job-incoming",
  "job-interpreting",
  "job-outgoing",
  "job-password-wait",
  "job-printed-successfully",
  "job-printed-with-errors",
  "job-printed-with-warnings",
  "job-printing",
  "job-queued",
  "job-queued-for-marker",
  "job-release-wait",
  "job-restartable",
  "job-resuming",
  "job-saved-successfully",
  "job-saved-with-errors",
  "job-saved-with-warnings",
  "job-saving",
  "job-spooling",
  "job-stored",
  "job-streaming",
  "job-suspended",
  "job-suspended-by-operator",
  "job-suspended-by-system",
  "job-suspended-by-user",
  "job-suspending",
  "job-transferring",
  "job-transforming",
  "none",
  "printer-stopped",
  "printer-stopped-partly",
  "processing-to-stop-point",
  "queued-in-device",
  "resources-are-not-ready",
  "resources-are-not-supported",
  "service-off-line",
  "submission-interrupted",
  "unsupported-attributes-or-values",
  "unsupported-compression",
  "unsupported-document-format",
  "waiting-for-user-action",
  "warnings-detected",
];

const FINISHER_SUBUNIT_PREFIXES = [
  "bander",
  "binder",
  "die-cutter",
  "folder",
  "imprinter",
  "inserter",
  "make-envelope",
  "perforater",
  "puncher",
  "separation-cutter",
  "sheet-rotator",
  "slitter",
  "stacker",
  "stapler",
  "stitcher",
  "trimmer",
  "wrapper",
] as const;

const FINISHER_SUBUNIT_SUFFIXES = [
  "added",
  "almost-empty",
  "almost-full",
  "at-limit",
  "closed",
  "configuration-change",
  "cover-closed",
  "cover-open",
  "empty",
  "full",
  "interlock-closed",
  "interlock-open",
  "jam",
  "life-almost-over",
  "life-over",
  "memory-exhausted",
  "missing",
  "motor-failure",
  "near-limit",
  "offline",
  "opened",
  "over-temperature",
  "power-saver",
  "recoverable-failure",
  "recoverable-storage",
  "removed",
  "resource-added",
  "resource-removed",
  "thermistor-failure",
  "timing-failure",
  "turned-off",
  "turned-on",
  "under-temperature",
  "unrecoverable-failure",
  "unrecoverable-storage-error",
  "warming-up",
] as const;

const SUBUNIT_REASON_SUFFIXES = [
  "added",
  "almost-empty",
  "almost-full",
  "at-limit",
  "closed",
  "cooling-down",
  "empty",
  "full",
  "life-almost-over",
  "life-over",
  "memory-exhausted",
  "missing",
  "motor-failure",
  "near-limit",
  "offline",
  "opened",
  "over-temperature",
  "power-saver",
  "recoverable-failure",
  "recoverable-storage",
  "removed",
  "resource-added",
  "resource-removed",
  "thermistor-failure",
  "timing-failure",
  "turned-off",
  "turned-on",
  "under-temperature",
  "unrecoverable-failure",
  "unrecoverable-storage",
  "warming-up",
] as const;

const BASE_PRINTER_STATE_REASONS: readonly string[] = [
  "alert-removal-of-binary-change-entry",
  "camera-failure",
  "chamber-cooling",
  "chamber-failure",
  "chamber-heating",
  "chamber-temperature-high",
  "chamber-temperature-low",
  "cleaner-life-almost-over",
  "cleaner-life-over",
  "configuration-change",
  "connecting-to-device",
  "cover-open",
  "deactivated",
  "developer-empty",
  "developer-low",
  "door-open",
  "extruder-cooling",
  "extruder-failure",
  "extruder-heating",
  "extruder-jam",
  "extruder-temperature-high",
  "extruder-temperature-low",
  "fan-failure",
  "fax-modem-life-almost-over",
  "fax-modem-life-over",
  "fax-modem-missing",
  "fax-modem-turned-off",
  "fax-modem-turned-on",
  "fuser-over-temp",
  "fuser-under-temp",
  "hold-new-jobs",
  "identify-printer-requested",
  "input-cannot-feed-size-selected",
  "input-manual-input-request",
  "input-media-color-change",
  "input-media-form-parts-change",
  "input-media-size-change",
  "input-media-tray-failure",
  "input-media-tray-feed-error",
  "input-media-tray-jam",
  "input-media-type-change",
  "input-media-weight-change",
  "input-pick-roller-failure",
  "input-pick-roller-life-over",
  "input-pick-roller-life-warn",
  "input-pick-roller-missing",
  "input-tray-elevation-failure",
  "input-tray-missing",
  "input-tray-position-failure",
  "interlock-closed",
  "interlock-open",
  "interpreter-cartridge-added",
  "interpreter-cartridge-deleted",
  "interpreter-complex-page-encountered",
  "interpreter-memory-decrease",
  "interpreter-memory-increase",
  "interpreter-resource-added",
  "interpreter-resource-deleted",
  "interpreter-resource-unavailable",
  "lamp-at-eol",
  "lamp-failure",
  "lamp-near-eol",
  "laser-at-eol",
  "laser-failure",
  "laser-near-eol",
  "marker-adjusting-print-quality",
  "marker-cleaner-missing",
  "marker-developer-almost-empty",
  "marker-developer-empty",
  "marker-developer-missing",
  "marker-fuser-missing",
  "marker-fuser-thermistor-failure",
  "marker-fuser-timing-failure",
  "marker-ink-almost-empty",
  "marker-ink-empty",
  "marker-ink-missing",
  "marker-opc-missing",
  "marker-print-ribbon-almost-empty",
  "marker-print-ribbon-empty",
  "marker-print-ribbon-missing",
  "marker-supply-almost-empty",
  "marker-supply-empty",
  "marker-supply-low",
  "marker-supply-missing",
  "marker-toner-cartridge-missing",
  "marker-toner-missing",
  "marker-waste-almost-full",
  "marker-waste-full",
  "marker-waste-ink-receptacle-almost-full",
  "marker-waste-ink-receptacle-full",
  "marker-waste-ink-receptacle-missing",
  "marker-waste-missing",
  "marker-waste-toner-receptacle-almost-full",
  "marker-waste-toner-receptacle-full",
  "marker-waste-toner-receptacle-missing",
  "material-empty",
  "material-low",
  "material-needed",
  "media-drying",
  "media-empty",
  "media-jam",
  "media-low",
  "media-needed",
  "media-path-cannot-duplex-media-selected",
  "media-path-failure",
  "media-path-input-empty",
  "media-path-input-feed-error",
  "media-path-input-jam",
  "media-path-input-request",
  "media-path-input-tray-missing",
  "media-path-jam",
  "media-path-media-tray-almost-full",
  "media-path-media-tray-full",
  "media-path-media-tray-missing",
  "media-path-output-feed-error",
  "media-path-output-full",
  "media-path-output-jam",
  "media-path-output-tray-missing",
  "media-path-pick-roller-failure",
  "media-path-pick-roller-life-over",
  "media-path-pick-roller-life-warn",
  "media-path-pick-roller-missing",
  "media-path-tray-almost-full",
  "media-path-tray-missing",
  "motor-failure",
  "moving-to-paused",
  "none",
  "opc-life-over",
  "opc-near-eol",
  "other",
  "output-area-almost-full",
  "output-area-full",
  "output-mailbox-select-failure",
  "output-media-tray-failure",
  "output-media-tray-feed-error",
  "output-media-tray-jam",
  "output-tray-missing",
  "paused",
  "platform-cooling",
  "platform-failure",
  "platform-heating",
  "platform-temperature-high",
  "platform-temperature-low",
  "power-down",
  "power-up",
  "printer-manual-reset",
  "printer-nms-reset",
  "printer-ready-to-print",
  "resuming",
  "scanner-light-failure",
  "scanner-light-life-almost-over",
  "scanner-light-life-over",
  "scanner-sensor-failure",
  "scanner-sensor-life-almost-over",
  "scanner-sensor-life-over",
  "shutdown",
  "spool-area-full",
  "standby",
  "stopped-partly",
  "stopping",
  "testing",
  "timed-out",
  "toner-empty",
  "toner-low",
  "unknown",
  "wifi-not-configured",
];

/**
 * Known base `printer-state-reasons` keywords (RFC 8011 §5.4.12, PWG 5100.9,
 * PWG 5100.13/14, and related PWG extensions). Finisher and subunit keywords
 * are generated from the shared PWG 5100.9 prefix and suffix sets so they stay
 * consistent. On the wire, printers may append `-report`, `-warning`, or
 * `-error` severity suffixes. These are IPP keywords (wire tag `0x44`), not enums.
 */
export const PRINTER_STATE_REASONS: readonly string[] = Object.freeze(
  Array.from(
    new Set<string>([
      ...BASE_PRINTER_STATE_REASONS,
      ...FINISHER_SUBUNIT_PREFIXES.flatMap((prefix) =>
        FINISHER_SUBUNIT_SUFFIXES.map((suffix) => `${prefix}-${suffix}`),
      ),
      ...SUBUNIT_REASON_SUFFIXES.map((suffix) => `subunit-${suffix}`),
    ]),
  ).sort(),
);

/**
 * Canonical scalar enum value tables indexed by base IPP attribute name.
 *
 * Note: CUPS `printer-type` / `printer-type-mask` is a bitmask rather than a
 * scalar enum, so it is intentionally omitted here; decode it with
 * `printerTypeFlags(mask)` using `PrinterType` / `PRINTER_TYPE_BITS`.
 */
export const ENUM_TABLES: Readonly<
  Record<string, Readonly<Record<number, string>>>
> = {
  "operations-supported": OPERATIONS_SUPPORTED_ENUM,
  "printer-state": PRINTER_STATE_ENUM,
  "job-state": JOB_STATE_ENUM,
  "document-state": DOCUMENT_STATE_ENUM,
  "resource-state": RESOURCE_STATE_ENUM,
  finishings: FINISHINGS_ENUM,
  "orientation-requested": ORIENTATION_REQUESTED_ENUM,
  "media-source-feed-orientation": MEDIA_SOURCE_FEED_ORIENTATION_ENUM,
  "print-quality": PRINT_QUALITY_ENUM,
  "client-type": CLIENT_TYPE_ENUM,
  "job-collation-type": JOB_COLLATION_TYPE_ENUM,
  "printer-wifi-state": PRINTER_WIFI_STATE_ENUM,
};

const ENUM_ALIASES: Readonly<Record<string, string>> = {
  "image-orientation": "orientation-requested",
  "system-state": "printer-state",
  "resource-states": "resource-state",
  "job-finishings": "finishings",
  "printer-requested-client-type": "client-type",
};

const ENUM_SUFFIXES = ["-default", "-supported", "-ready", "-actual"] as const;

interface CompiledEnumTable {
  readonly byValue: ReadonlyMap<number, string>;
  readonly byName: ReadonlyMap<string, number>;
  readonly names: readonly string[];
}

const COMPILED_TABLES = new Map<string, CompiledEnumTable>();

for (const [attrName, table] of Object.entries(ENUM_TABLES)) {
  const byValue = new Map<number, string>();
  const byName = new Map<string, number>();
  const names: string[] = [];
  for (const [rawKey, name] of Object.entries(table)) {
    const code = Number(rawKey);
    byValue.set(code, name);
    byName.set(name, code);
    names.push(name);
  }
  COMPILED_TABLES.set(attrName, { byValue, byName, names });
}

function resolveEnumTable(attr: string): CompiledEnumTable | undefined {
  const direct = COMPILED_TABLES.get(attr);
  if (direct !== undefined) return direct;

  if (Object.prototype.hasOwnProperty.call(ENUM_ALIASES, attr)) {
    return COMPILED_TABLES.get(ENUM_ALIASES[attr]!);
  }

  for (const suffix of ENUM_SUFFIXES) {
    if (attr.endsWith(suffix)) {
      const base = attr.slice(0, attr.length - suffix.length);
      const fromBase = COMPILED_TABLES.get(base);
      if (fromBase !== undefined) return fromBase;
      if (Object.prototype.hasOwnProperty.call(ENUM_ALIASES, base)) {
        return COMPILED_TABLES.get(ENUM_ALIASES[base]!);
      }
    }
  }

  return undefined;
}

/**
 * Look up the readable name for an IPP enum value, supporting base attribute
 * names as well as `-default`, `-supported`, `-ready`, and `-actual` variants
 * (e.g. `print-quality-supported`, `orientation-requested-default`,
 * `finishings-supported`). Returns `undefined` for unknown attributes or
 * values (and for CUPS `printer-type` bitmasks — use `printerTypeFlags`
 * instead); never throws.
 */
export function enumName(attr: string, value: number): string | undefined {
  if (typeof attr !== "string" || typeof value !== "number") return undefined;
  return resolveEnumTable(attr)?.byValue.get(value);
}

/**
 * Look up the numeric IPP enum value for a readable name, supporting base
 * attribute names as well as `-default`, `-supported`, `-ready`, and `-actual`
 * variants. Returns `undefined` for unknown attributes or names; never throws.
 */
export function enumValue(attr: string, name: string): number | undefined {
  if (typeof attr !== "string" || typeof name !== "string") return undefined;
  return resolveEnumTable(attr)?.byName.get(name);
}

/**
 * Return the list of known readable enum names for an IPP enum attribute (or
 * its `-default`, `-supported`, `-ready`, or `-actual` variant), or `undefined`
 * if the attribute is not a known enum attribute.
 */
export function enumNames(attr: string): readonly string[] | undefined {
  if (typeof attr !== "string") return undefined;
  return resolveEnumTable(attr)?.names;
}

function isDecodedCollection(
  value: IppDecodedValue,
): value is IppDecodedCollection {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const vals = Object.values(value);
  return vals.every((v) => Array.isArray(v));
}

function isDecodedTaggedInteger(
  value: IppDecodedValue,
): value is { readonly tag: number; readonly value: number } {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 2 &&
    (value as { tag?: unknown }).tag === ValueTag.Integer &&
    typeof (value as { value?: unknown }).value === "number"
  );
}

function mapValuesWithEnumNames(
  attrName: string,
  values: readonly IppDecodedValue[],
): IppDecodedValue[] {
  const table = resolveEnumTable(attrName);
  return values.map((val) => {
    if (table !== undefined) {
      if (typeof val === "number") {
        return table.byValue.get(val) ?? val;
      }
      if (isDecodedTaggedInteger(val)) {
        return table.byValue.get(val.value) ?? val;
      }
    }
    if (isDecodedCollection(val)) {
      return withEnumNames(val);
    }
    return val;
  });
}

/**
 * Opt-in helper that returns a copy of decoded IPP attributes with known enum
 * numbers mapped to readable names (recursing into nested collections).
 * Unknown enum numbers and CUPS `printer-type` bitmasks (use `printerTypeFlags`)
 * are preserved as numbers, keywords and other syntaxes pass through unchanged,
 * and the input object is never mutated.
 */
export function withEnumNames(
  attributes: IppDecodedAttributes,
): IppDecodedAttributes {
  const out: Record<string, IppDecodedValue[]> = {};
  for (const [name, values] of Object.entries(attributes)) {
    const mapped = mapValuesWithEnumNames(name, values);
    if (name === "__proto__") {
      Object.defineProperty(out, name, {
        value: mapped,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      out[name] = mapped;
    }
  }
  return out;
}
