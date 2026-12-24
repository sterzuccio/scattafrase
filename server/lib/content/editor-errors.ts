import { EDITOR_ERROR_MESSAGES, type EditorErrorCode, type FieldIssue } from '../../../shared/content/editor.ts'

/** Content editor error with a stable code; messages are user-facing and never contain content text or secrets. */
export class EditorError extends Error {
  readonly code: EditorErrorCode
  readonly issues: FieldIssue[] | undefined
  constructor(code: EditorErrorCode, options: { message?: string; issues?: FieldIssue[]; cause?: unknown } = {}) {
    super(options.message ?? EDITOR_ERROR_MESSAGES[code], options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'EditorError'
    this.code = code
    this.issues = options.issues
  }
}

export function isEditorError(error: unknown): error is EditorError {
  return error instanceof EditorError
}

/**
 * Error text safe for the server log: JSON and schema errors are reduced to
 * their kind, because their messages quote the content (phrase text) being
 * parsed. File-system errors keep their message (operation and path only).
 */
export function safeErrorMessage(error: unknown): string {
  if (error instanceof SyntaxError) return 'invalid JSON'
  if (error instanceof Error && error.name === 'ZodError') return 'invalid content'
  if (error instanceof Error) return error.message
  return 'unknown error'
}

export const EDITOR_ERROR_HTTP_STATUS: Record<EditorErrorCode, number> = {
  INVALID_PAYLOAD: 400,
  FORBIDDEN_ORIGIN: 403,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  IMPORT_TOO_LARGE: 413,
  NOT_READY: 503,
  INTERNAL_ERROR: 500,
  EDITOR_LOCKED: 401,
  EDITOR_LOCAL_ONLY: 403,
  LOGIN_FAILED: 401,
  VALIDATION_FAILED: 422,
  STALE_REVISION: 409,
  NOT_FOUND: 404,
  ID_TAKEN: 409,
  ID_RETIRED: 409,
  PROTECTED_WHEEL: 409,
  CONFIRMATION_REQUIRED: 400,
  FILE_INVALID: 409,
  BOOTSTRAP_CONFLICT: 409,
  CONTENT_UNAVAILABLE: 503,
  WRITE_FAILED: 500,
  IMPORT_INVALID: 422,
  IMPORT_UNSUPPORTED: 422,
  BACKUP_NOT_FOUND: 404,
  BACKUP_INVALID: 422,
  IMPORT_BUSY: 409,
  IMPORT_NOT_FOUND: 404,
  IMPORT_PART_INVALID: 422,
  IMPORT_NOT_READY: 409,
  NOT_OFFICIAL: 409
}
