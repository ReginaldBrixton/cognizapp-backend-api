import { describe, expect, it } from "bun:test";
import { FREE_STORAGE_QUOTA_BYTES, isStorageQuotaError } from "../src/lib/storage-quota";
describe("account storage quota", () => {
 it("uses the UI's binary 100 MB convention", () => expect(FREE_STORAGE_QUOTA_BYTES).toBe(104857600));
 it("maps only the storage limit database exception", () => {
   expect(isStorageQuotaError({code:"P0001",message:"account_storage_quota_exceeded"})).toBe(true);
   expect(isStorageQuotaError({code:"P0001",message:"other"})).toBe(false);
   expect(isStorageQuotaError(null)).toBe(false);
 });
});
