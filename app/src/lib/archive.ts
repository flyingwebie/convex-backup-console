/**
 * The error message the server sends when a backup's archive isn't open any more (idle for too long,
 * pushed out by newer ones, or its backup was removed). The contents sheet reopens the gate on it.
 */
export const ARCHIVE_CLOSED = 'This archive is no longer open. Open it again to keep browsing.'

export const isArchiveClosed = (err: unknown) => err instanceof Error && err.message.includes(ARCHIVE_CLOSED)
