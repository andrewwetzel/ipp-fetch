/**
 * IPP/2.0 operation codes and status codes per RFC 8011, PWG 5100, and CUPS extensions.
 */

export const Operation = {
  PrintJob: 0x0002,
  PrintUri: 0x0003,
  ValidateJob: 0x0004,
  CreateJob: 0x0005,
  SendDocument: 0x0006,
  SendUri: 0x0007,
  CancelJob: 0x0008,
  GetJobAttributes: 0x0009,
  GetJobs: 0x000a,
  GetPrinterAttributes: 0x000b,
  HoldJob: 0x000c,
  ReleaseJob: 0x000d,
  RestartJob: 0x000e,
  PausePrinter: 0x0010,
  ResumePrinter: 0x0011,
  PurgeJobs: 0x0012,
  CancelJobs: 0x0038,
  CancelMyJobs: 0x0039,
  IdentifyPrinter: 0x003c,

  // CUPS extensions (codes exported for raw execute calls)
  CupsGetDefault: 0x4001,
  CupsGetPrinters: 0x4002,
} as const;

export type Operation = (typeof Operation)[keyof typeof Operation];

export const OPERATION_NAMES: Readonly<Record<number, string>> = {
  [Operation.PrintJob]: "Print-Job",
  [Operation.PrintUri]: "Print-URI",
  [Operation.ValidateJob]: "Validate-Job",
  [Operation.CreateJob]: "Create-Job",
  [Operation.SendDocument]: "Send-Document",
  [Operation.SendUri]: "Send-URI",
  [Operation.CancelJob]: "Cancel-Job",
  [Operation.GetJobAttributes]: "Get-Job-Attributes",
  [Operation.GetJobs]: "Get-Jobs",
  [Operation.GetPrinterAttributes]: "Get-Printer-Attributes",
  [Operation.HoldJob]: "Hold-Job",
  [Operation.ReleaseJob]: "Release-Job",
  [Operation.RestartJob]: "Restart-Job",
  [Operation.PausePrinter]: "Pause-Printer",
  [Operation.ResumePrinter]: "Resume-Printer",
  [Operation.PurgeJobs]: "Purge-Jobs",
  [Operation.CancelJobs]: "Cancel-Jobs",
  [Operation.CancelMyJobs]: "Cancel-My-Jobs",
  [Operation.IdentifyPrinter]: "Identify-Printer",
  [Operation.CupsGetDefault]: "CUPS-Get-Default",
  [Operation.CupsGetPrinters]: "CUPS-Get-Printers",
};

export function operationName(code: number): string {
  return (
    OPERATION_NAMES[code] ?? `0x${code.toString(16).padStart(4, "0")}`
  );
}

export const StatusCode = {
  // Successful (0x0000 - 0x00FF)
  SuccessfulOk: 0x0000,
  SuccessfulOkIgnoredOrSubstitutedAttributes: 0x0001,
  SuccessfulOkConflictingAttributes: 0x0002,
  SuccessfulOkIgnoredSubscriptions: 0x0003,
  SuccessfulOkTooManyEvents: 0x0005,
  SuccessfulOkEventsComplete: 0x0007,

  // Redirection (0x0300 - 0x03FF)
  RedirectionOtherSite: 0x0300,

  // Client Error (0x0400 - 0x04FF)
  ClientErrorBadRequest: 0x0400,
  ClientErrorForbidden: 0x0401,
  ClientErrorNotAuthenticated: 0x0402,
  ClientErrorNotAuthorized: 0x0403,
  ClientErrorNotPossible: 0x0404,
  ClientErrorTimeout: 0x0405,
  ClientErrorNotFound: 0x0406,
  ClientErrorGone: 0x0407,
  ClientErrorRequestEntityTooLarge: 0x0408,
  ClientErrorRequestValueTooLong: 0x0409,
  ClientErrorDocumentFormatNotSupported: 0x040a,
  ClientErrorAttributesOrValuesNotSupported: 0x040b,
  ClientErrorUriSchemeNotSupported: 0x040c,
  ClientErrorCharsetNotSupported: 0x040d,
  ClientErrorConflictingAttributes: 0x040e,
  ClientErrorCompressionNotSupported: 0x040f,
  ClientErrorCompressionError: 0x0410,
  ClientErrorDocumentFormatError: 0x0411,
  ClientErrorDocumentAccessError: 0x0412,
  ClientErrorAttributesNotSettable: 0x0413,
  ClientErrorIgnoredAllSubscriptions: 0x0414,
  ClientErrorTooManySubscriptions: 0x0415,
  ClientErrorDocumentPasswordError: 0x0418,
  ClientErrorDocumentPermissionError: 0x0419,
  ClientErrorDocumentSecurityError: 0x041a,
  ClientErrorDocumentUnprintableError: 0x041b,
  ClientErrorAccountInfoNeeded: 0x041c,
  ClientErrorAccountClosed: 0x041d,
  ClientErrorAccountLimitReached: 0x041e,
  ClientErrorAccountAuthorizationFailed: 0x041f,
  ClientErrorNotFetchable: 0x0420,

  // Server Error (0x0500 - 0x05FF)
  ServerErrorInternalError: 0x0500,
  ServerErrorOperationNotSupported: 0x0501,
  ServerErrorServiceUnavailable: 0x0502,
  ServerErrorVersionNotSupported: 0x0503,
  ServerErrorDeviceError: 0x0504,
  ServerErrorTemporaryError: 0x0505,
  ServerErrorNotAcceptingJobs: 0x0506,
  ServerErrorBusy: 0x0507,
  ServerErrorJobCanceled: 0x0508,
  ServerErrorMultipleDocumentJobsNotSupported: 0x0509,
  ServerErrorPrinterIsDeactivated: 0x050a,
  ServerErrorTooManyJobs: 0x050b,
  ServerErrorTooManyDocuments: 0x050c,
} as const;

export type StatusCode = (typeof StatusCode)[keyof typeof StatusCode];

export const STATUS_NAMES: Readonly<Record<number, string>> = {
  [StatusCode.SuccessfulOk]: "successful-ok",
  [StatusCode.SuccessfulOkIgnoredOrSubstitutedAttributes]:
    "successful-ok-ignored-or-substituted-attributes",
  [StatusCode.SuccessfulOkConflictingAttributes]:
    "successful-ok-conflicting-attributes",
  [StatusCode.SuccessfulOkIgnoredSubscriptions]:
    "successful-ok-ignored-subscriptions",
  [StatusCode.SuccessfulOkTooManyEvents]: "successful-ok-too-many-events",
  [StatusCode.SuccessfulOkEventsComplete]: "successful-ok-events-complete",

  [StatusCode.RedirectionOtherSite]: "redirection-other-site",

  [StatusCode.ClientErrorBadRequest]: "client-error-bad-request",
  [StatusCode.ClientErrorForbidden]: "client-error-forbidden",
  [StatusCode.ClientErrorNotAuthenticated]: "client-error-not-authenticated",
  [StatusCode.ClientErrorNotAuthorized]: "client-error-not-authorized",
  [StatusCode.ClientErrorNotPossible]: "client-error-not-possible",
  [StatusCode.ClientErrorTimeout]: "client-error-timeout",
  [StatusCode.ClientErrorNotFound]: "client-error-not-found",
  [StatusCode.ClientErrorGone]: "client-error-gone",
  [StatusCode.ClientErrorRequestEntityTooLarge]:
    "client-error-request-entity-too-large",
  [StatusCode.ClientErrorRequestValueTooLong]:
    "client-error-request-value-too-long",
  [StatusCode.ClientErrorDocumentFormatNotSupported]:
    "client-error-document-format-not-supported",
  [StatusCode.ClientErrorAttributesOrValuesNotSupported]:
    "client-error-attributes-or-values-not-supported",
  [StatusCode.ClientErrorUriSchemeNotSupported]:
    "client-error-uri-scheme-not-supported",
  [StatusCode.ClientErrorCharsetNotSupported]:
    "client-error-charset-not-supported",
  [StatusCode.ClientErrorConflictingAttributes]:
    "client-error-conflicting-attributes",
  [StatusCode.ClientErrorCompressionNotSupported]:
    "client-error-compression-not-supported",
  [StatusCode.ClientErrorCompressionError]: "client-error-compression-error",
  [StatusCode.ClientErrorDocumentFormatError]:
    "client-error-document-format-error",
  [StatusCode.ClientErrorDocumentAccessError]:
    "client-error-document-access-error",
  [StatusCode.ClientErrorAttributesNotSettable]:
    "client-error-attributes-not-settable",
  [StatusCode.ClientErrorIgnoredAllSubscriptions]:
    "client-error-ignored-all-subscriptions",
  [StatusCode.ClientErrorTooManySubscriptions]:
    "client-error-too-many-subscriptions",
  [StatusCode.ClientErrorDocumentPasswordError]:
    "client-error-document-password-error",
  [StatusCode.ClientErrorDocumentPermissionError]:
    "client-error-document-permission-error",
  [StatusCode.ClientErrorDocumentSecurityError]:
    "client-error-document-security-error",
  [StatusCode.ClientErrorDocumentUnprintableError]:
    "client-error-document-unprintable-error",
  [StatusCode.ClientErrorAccountInfoNeeded]: "client-error-account-info-needed",
  [StatusCode.ClientErrorAccountClosed]: "client-error-account-closed",
  [StatusCode.ClientErrorAccountLimitReached]:
    "client-error-account-limit-reached",
  [StatusCode.ClientErrorAccountAuthorizationFailed]:
    "client-error-account-authorization-failed",
  [StatusCode.ClientErrorNotFetchable]: "client-error-not-fetchable",

  [StatusCode.ServerErrorInternalError]: "server-error-internal-error",
  [StatusCode.ServerErrorOperationNotSupported]:
    "server-error-operation-not-supported",
  [StatusCode.ServerErrorServiceUnavailable]:
    "server-error-service-unavailable",
  [StatusCode.ServerErrorVersionNotSupported]:
    "server-error-version-not-supported",
  [StatusCode.ServerErrorDeviceError]: "server-error-device-error",
  [StatusCode.ServerErrorTemporaryError]: "server-error-temporary-error",
  [StatusCode.ServerErrorNotAcceptingJobs]: "server-error-not-accepting-jobs",
  [StatusCode.ServerErrorBusy]: "server-error-busy",
  [StatusCode.ServerErrorJobCanceled]: "server-error-job-canceled",
  [StatusCode.ServerErrorMultipleDocumentJobsNotSupported]:
    "server-error-multiple-document-jobs-not-supported",
  [StatusCode.ServerErrorPrinterIsDeactivated]:
    "server-error-printer-is-deactivated",
  [StatusCode.ServerErrorTooManyJobs]: "server-error-too-many-jobs",
  [StatusCode.ServerErrorTooManyDocuments]: "server-error-too-many-documents",
};

export function statusName(code: number): string {
  return STATUS_NAMES[code] ?? `0x${code.toString(16).padStart(4, "0")}`;
}

export function isSuccessStatus(code: number): boolean {
  return code >= 0x0000 && code <= 0x00ff;
}
