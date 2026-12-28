import { describe, expect, it, mock } from "bun:test";

process.env.JWT_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/cognizap";
process.env.DATABASE_URL_DEV ??= process.env.DATABASE_URL;
process.env.DATABASE_URL_PROD ??= process.env.DATABASE_URL;

let existingRow: Record<string, any> | null = null;
let insertCount = 0;
const calls: string[] = [];

function sql(input: TemplateStringsArray | string, ...values: any[]): any {
  if (typeof input === "string") return input;
  const text = input.join(" ").replace(/\s+/g, " ").trim();
  calls.push(text);

  if (text.startsWith("SELECT") && text.includes("FROM auth.users")) {
    return Promise.resolve([
      {
        email: "user@example.com",
        display_name: "Test User",
        full_name: "Test User",
        avatar_url: "",
      },
    ]);
  }

  if (text.startsWith("INSERT INTO user_settings")) {
    insertCount += 1;
    existingRow = {
      user_id: values[0],
      email: values[1],
      full_name: values[2],
      avatar_url: values[3],
      notifications: {},
    };
    return Promise.resolve([]);
  }

  if (text.startsWith("SELECT") && text.includes("FROM user_settings")) {
    return Promise.resolve(existingRow ? [existingRow] : []);
  }

  if (text.startsWith("UPDATE user_settings")) {
    if (!existingRow) return Promise.resolve([]);
    existingRow[values[0]] = values[1];
    return Promise.resolve([existingRow]);
  }

  return Promise.resolve([]);
}
sql.json = (value: unknown) => value;

mock.module("../src/lib/db", () => ({
  getDb: () => sql,
}));

import { settingsRepository } from "../src/modules/user-settings/repository";

describe("user settings repository row handling", () => {
  it("updates an existing settings row without inserting an incomplete row", async () => {
    existingRow = {
      user_id: "6b137c2a-9abb-49e3-a0d3-6ba33092c09e",
      email: "user@example.com",
      notifications: {
        digestFrequency: "daily",
        whatsappEnabled: true,
        whatsappPhoneNumber: "+233591099003",
        whatsappOptInAt: "2026-12-25T15:22:40.996Z",
      },
    };
    insertCount = 0;
    calls.length = 0;

    const result = await settingsRepository.updateUserSettings(
      "6b137c2a-9abb-49e3-a0d3-6ba33092c09e",
      "notifications",
      {
        digestFrequency: "weekly",
        whatsappPhoneNumber: "+233 591099003",
      },
    );

    expect(insertCount).toBe(0);
    expect(calls.some((call) => call.startsWith("INSERT INTO user_settings"))).toBe(false);
    expect(result?.notifications).toMatchObject({
      digestFrequency: "weekly",
      whatsappEnabled: true,
      whatsappPhoneNumber: "+233591099003",
      whatsappOptInAt: "2026-12-25T15:22:40.996Z",
    });
  });

  it("creates a missing settings row with the required user identity fields", async () => {
    existingRow = null;
    insertCount = 0;
    calls.length = 0;

    const result = await settingsRepository.updateUserSettings(
      "6b137c2a-9abb-49e3-a0d3-6ba33092c09e",
      "notifications",
      { digestFrequency: "weekly" },
    );

    expect(insertCount).toBe(1);
    expect(existingRow).toMatchObject({
      email: "user@example.com",
      full_name: "Test User",
    });
    expect((result?.notifications as Record<string, unknown>).digestFrequency).toBe("weekly");
  });

  it("preserves unrelated privacy fields during partial updates", async () => {
    existingRow = {
      user_id: "6b137c2a-9abb-49e3-a0d3-6ba33092c09e",
      email: "user@example.com",
      privacy: {
        profileVisibility: "workspace",
        activityStatus: true,
        readReceipts: true,
        analyticsOptIn: false,
        dataExportRequested: false,
        dataRetentionDays: 90,
      },
    };

    const result = await settingsRepository.updateUserSettings(
      "6b137c2a-9abb-49e3-a0d3-6ba33092c09e",
      "privacy",
      { dataRetentionDays: 180 },
    );

    expect(result?.privacy).toMatchObject({
      profileVisibility: "workspace",
      activityStatus: true,
      readReceipts: true,
      analyticsOptIn: false,
      dataExportRequested: false,
      dataRetentionDays: 180,
    });
  });



  it("syncs profile display and avatar changes back to the auth identity", async () => {
    existingRow = {
      user_id: "6b137c2a-9abb-49e3-a0d3-6ba33092c09e",
      email: "user@example.com",
      profile: {
        display_name: "Old Name",
        full_name: "Old Name",
        avatar_url: "old-avatar",
      },
    };
    calls.length = 0;

    const result = await settingsRepository.updateUserSettings(
      "6b137c2a-9abb-49e3-a0d3-6ba33092c09e",
      "profile",
      {
        display_name: "New Name",
        avatar_url: "data:image/jpeg;base64,abc",
      },
    );

    expect(result?.profile).toMatchObject({
      display_name: "New Name",
      avatar_url: "data:image/jpeg;base64,abc",
    });
    expect(calls.some((call) => call.includes("UPDATE auth.users"))).toBe(true);
  });


  it("preserves profile social links during partial updates", async () => {
    existingRow = {
      user_id: "6b137c2a-9abb-49e3-a0d3-6ba33092c09e",
      email: "user@example.com",
      profile: {
        display_name: "Test User",
        bio: "Existing bio",
        socialLinks: { linkedin: "https://example.com/in/test" },
      },
    };

    const result = await settingsRepository.updateUserSettings(
      "6b137c2a-9abb-49e3-a0d3-6ba33092c09e",
      "profile",
      { bio: "Updated bio" },
    );

    expect(result?.profile).toMatchObject({
      display_name: "Test User",
      bio: "Updated bio",
      socialLinks: { linkedin: "https://example.com/in/test" },
    });
  });
});
