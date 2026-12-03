/** Binary size convention matches the storage UI. */
export const FREE_STORAGE_QUOTA_BYTES = 100 * 1024 * 1024;
export const STORAGE_QUOTA_ERROR = "account_storage_quota_exceeded";
export const STORAGE_QUOTA_MESSAGE = "Storage limit reached. Free up space or upgrade your plan before adding more files.";
export function isStorageQuotaError(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  return e?.code === "P0001" && e.message === STORAGE_QUOTA_ERROR;
}
