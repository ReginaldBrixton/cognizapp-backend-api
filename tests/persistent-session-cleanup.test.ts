import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const migrationPaths = [
  "src/sql/migrations/012_session_cleanup_and_ownership.sql",
  "src/sql/migrations/020_fix_revoke_session_reason.sql",
  "src/sql/migrations/080_persistent_session_cleanup.sql",
  "src/modules/user-dashboard/repository.ts",
  "scripts/db_cleanup_and_migrate.ts",
];

describe("persistent session cleanup", () => {
  for (const path of migrationPaths) {
    it(path + " uses the refresh deadline for session expiry", () => {
      const source = readFileSync(join(root, path), "utf8");
      expect(source).toContain("COALESCE(refresh_expires_at, expires_at) < NOW()");
      expect(source).not.toMatch(/(?<![,\w.])\bexpires_at\s*<\s*NOW\(\)/i);
    });
  }
  it("ships the same repair in the Vercel inline migrations", () => {
    const migration = readFileSync(join(root, migrationPaths[2]!), "utf8");
    const runner = readFileSync(join(root, "src/lib/migrations.ts"), "utf8");
    expect(runner).toContain(JSON.stringify(migration));
  });
});
