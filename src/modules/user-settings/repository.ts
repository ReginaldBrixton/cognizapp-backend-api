import { cache } from "../../lib/cache";
import { getDb } from "../../lib/db";
import { normalizeWhatsAppPhoneNumber } from "../../lib/whatsapp";
import type { UserSettings, UserSection } from "./types";
import { ALLOWED_USER_SECTIONS } from "./types";

const ALLOWED_SECTIONS = ["account", "profile", "appearance", "notifications", "preferences", "security", "onboarding", "privacy", "storage", "ai", "institution"] as const;

type Section = (typeof ALLOWED_SECTIONS)[number];

function assertSection(section: string): asserts section is Section {
  if (!(ALLOWED_SECTIONS as readonly string[]).includes(section)) {
    throw new Error(`Unknown user settings section: ${section}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeSectionValue(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) {
    return value.reduce<Record<string, unknown>>((acc, item) => {
      if (typeof item === "string") {
        try {
          const parsed = JSON.parse(item);
          if (isRecord(parsed)) {
            Object.assign(acc, parsed);
          }
        } catch {
          // Ignore malformed legacy fragments.
        }
        return acc;
      }

      if (isRecord(item)) {
        Object.assign(acc, item);
      }
      return acc;
    }, {});
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  return isRecord(value) ? value : {};
}

function pickFirstDefined<T>(...values: T[]): T | undefined {
  return values.find((value) => value !== undefined);
}

function omitKeys(
  record: Record<string, unknown>,
  keys: string[],
): Record<string, unknown> {
  const next = { ...record };
  for (const key of keys) {
    delete next[key];
  }
  return next;
}


function hasAnyKey(record: Record<string, unknown>, keys: string[]) {
  return keys.some((key) => record[key] !== undefined);
}

function withoutUndefinedValues(record: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined),
  );
}

function canonicalizeNotifications(value: unknown, applyDefaults = true) {
  const normalized = normalizeSectionValue(value);
  const email = normalizeSectionValue(normalized.email);
  const inApp = normalizeSectionValue(normalized.inApp);
  const push = normalizeSectionValue(normalized.push);
  const knownKeys = [
    "email",
    "inApp",
    "push",
    "whatsapp",
    "emailEnabled",
    "email_enabled",
    "textEnabled",
    "text_enabled",
    "smsEnabled",
    "sms_enabled",
    "pushEnabled",
    "push_enabled",
    "inAppEnabled",
    "in_app_enabled",
    "desktopEnabled",
    "desktop_enabled",
    "soundEnabled",
    "sound_enabled",
    "digestFrequency",
    "digest_frequency",
    "digestTime",
    "digest_time",
    "dndEnabled",
    "dnd_enabled",
    "soundVolume",
    "sound_volume",
    "quietHours",
    "quiet_hours",
    "mentionNotify",
    "mention_notify",
    "taskAssignNotify",
    "task_assign_notify",
    "projectUpdateNotify",
    "project_update_notify",
    "marketingNotify",
    "marketing_notify",
    "researchUpdates",
    "research_updates",
    "collaborationInvites",
    "collaboration_invites",
    "systemAlerts",
    "system_alerts",
    "whatsappEnabled",
    "whatsapp_enabled",
    "whatsappPhoneNumber",
    "whatsapp_phone_number",
    "whatsappOptInAt",
    "whatsapp_opt_in_at",
  ];
  const result: Record<string, unknown> = omitKeys(normalized, knownKeys);

  const write = (key: string, keys: string[], value: unknown) => {
    if ((applyDefaults || hasAnyKey(normalized, keys)) && value !== undefined) {
      result[key] = value;
    }
  };

  write(
    "emailEnabled",
    ["emailEnabled", "email_enabled", "email"],
    pickFirstDefined(normalized.emailEnabled, normalized.email_enabled, email.enabled, applyDefaults ? true : undefined),
  );
  write(
    "textEnabled",
    ["textEnabled", "text_enabled", "smsEnabled", "sms_enabled"],
    pickFirstDefined(normalized.textEnabled, normalized.text_enabled, normalized.smsEnabled, normalized.sms_enabled, applyDefaults ? false : undefined),
  );
  write(
    "pushEnabled",
    ["pushEnabled", "push_enabled", "push"],
    pickFirstDefined(normalized.pushEnabled, normalized.push_enabled, push.enabled, applyDefaults ? false : undefined),
  );
  write(
    "inAppEnabled",
    ["inAppEnabled", "in_app_enabled", "inApp"],
    pickFirstDefined(normalized.inAppEnabled, normalized.in_app_enabled, inApp.enabled, applyDefaults ? true : undefined),
  );
  write(
    "desktopEnabled",
    ["desktopEnabled", "desktop_enabled", "inApp"],
    pickFirstDefined(normalized.desktopEnabled, normalized.desktop_enabled, inApp.desktop, applyDefaults ? false : undefined),
  );
  write(
    "soundEnabled",
    ["soundEnabled", "sound_enabled", "inApp"],
    pickFirstDefined(normalized.soundEnabled, normalized.sound_enabled, inApp.sound, applyDefaults ? true : undefined),
  );
  write(
    "digestFrequency",
    ["digestFrequency", "digest_frequency", "email"],
    pickFirstDefined(normalized.digestFrequency, normalized.digest_frequency, email.digest, applyDefaults ? "weekly" : undefined),
  );
  write(
    "digestTime",
    ["digestTime", "digest_time"],
    pickFirstDefined(normalized.digestTime, normalized.digest_time, applyDefaults ? "09:00" : undefined),
  );
  write(
    "dndEnabled",
    ["dndEnabled", "dnd_enabled"],
    pickFirstDefined(normalized.dndEnabled, normalized.dnd_enabled, applyDefaults ? false : undefined),
  );
  write(
    "soundVolume",
    ["soundVolume", "sound_volume"],
    pickFirstDefined(normalized.soundVolume, normalized.sound_volume, applyDefaults ? 80 : undefined),
  );
  write(
    "quietHours",
    ["quietHours", "quiet_hours"],
    pickFirstDefined(
      normalized.quietHours,
      normalized.quiet_hours,
      applyDefaults ? { enabled: false, start: "22:00", end: "08:00", timezone: "UTC" } : undefined,
    ),
  );
  write(
    "mentionNotify",
    ["mentionNotify", "mention_notify", "inApp"],
    pickFirstDefined(normalized.mentionNotify, normalized.mention_notify, inApp.mentions, applyDefaults ? true : undefined),
  );
  write(
    "taskAssignNotify",
    ["taskAssignNotify", "task_assign_notify"],
    pickFirstDefined(normalized.taskAssignNotify, normalized.task_assign_notify, applyDefaults ? true : undefined),
  );
  write(
    "projectUpdateNotify",
    ["projectUpdateNotify", "project_update_notify"],
    pickFirstDefined(normalized.projectUpdateNotify, normalized.project_update_notify, applyDefaults ? true : undefined),
  );
  write(
    "marketingNotify",
    ["marketingNotify", "marketing_notify", "email"],
    pickFirstDefined(normalized.marketingNotify, normalized.marketing_notify, email.marketing, applyDefaults ? false : undefined),
  );
  write(
    "researchUpdates",
    ["researchUpdates", "research_updates", "email"],
    pickFirstDefined(normalized.researchUpdates, normalized.research_updates, email.productUpdates, applyDefaults ? true : undefined),
  );
  write(
    "collaborationInvites",
    ["collaborationInvites", "collaboration_invites"],
    pickFirstDefined(normalized.collaborationInvites, normalized.collaboration_invites, applyDefaults ? true : undefined),
  );
  write(
    "systemAlerts",
    ["systemAlerts", "system_alerts", "email"],
    pickFirstDefined(normalized.systemAlerts, normalized.system_alerts, email.securityAlerts, applyDefaults ? true : undefined),
  );
  write(
    "whatsappEnabled",
    ["whatsappEnabled", "whatsapp_enabled"],
    pickFirstDefined(normalized.whatsappEnabled, normalized.whatsapp_enabled, applyDefaults ? false : undefined),
  );

  const rawPhoneNumber = pickFirstDefined(normalized.whatsappPhoneNumber, normalized.whatsapp_phone_number, applyDefaults ? "" : undefined);
  write(
    "whatsappPhoneNumber",
    ["whatsappPhoneNumber", "whatsapp_phone_number"],
    typeof rawPhoneNumber === "string" ? normalizeWhatsAppPhoneNumber(rawPhoneNumber) : rawPhoneNumber,
  );
  write(
    "whatsappOptInAt",
    ["whatsappOptInAt", "whatsapp_opt_in_at"],
    pickFirstDefined(normalized.whatsappOptInAt, normalized.whatsapp_opt_in_at, applyDefaults ? null : undefined),
  );

  if (result.whatsappEnabled === false) {
    result.whatsappOptInAt = null;
  }

  return result;
}

function canonicalizeSection(
  section: Section,
  value: unknown,
  applyDefaults = true,
): Record<string, unknown> {
  const normalized = normalizeSectionValue(value);

  switch (section) {
    case "profile": {
      const rest = omitKeys(normalized, [
        "full_name",
        "fullName",
        "avatar_url",
        "avatarUrl",
        "account_type",
        "accountType",
        "display_name",
        "displayName",
        "job_title",
        "jobTitle",
        "phone_number",
        "phoneNumber",
        "academic_institution",
        "academicInstitution",
        "research_interests",
        "researchInterests",
        "google_scholar_id",
        "googleScholarId",
        "linked_in",
        "linkedIn",
        "profile_completion",
        "profileCompletion",
      ]);

      return {
        ...rest,
        full_name: pickFirstDefined(normalized.full_name, normalized.fullName),
        avatar_url: pickFirstDefined(normalized.avatar_url, normalized.avatarUrl),
        socialLinks:
          normalized.socialLinks === undefined
            ? undefined
            : normalizeSectionValue(normalized.socialLinks),
        account_type: pickFirstDefined(
          normalized.account_type,
          normalized.accountType,
        ),
        display_name: pickFirstDefined(
          normalized.display_name,
          normalized.displayName,
        ),
        bio: normalized.bio,
        company: normalized.company,
        job_title: pickFirstDefined(normalized.job_title, normalized.jobTitle),
        location: normalized.location,
        website: normalized.website,
        phone_number: pickFirstDefined(
          normalized.phone_number,
          normalized.phoneNumber,
        ),
        timezone: normalized.timezone,
        locale: normalized.locale,
        academic_institution: pickFirstDefined(
          normalized.academic_institution,
          normalized.academicInstitution,
        ),
        role: normalized.role,
        research_interests: pickFirstDefined(
          normalized.research_interests,
          normalized.researchInterests,
        ),
        orcid: normalized.orcid,
        google_scholar_id: pickFirstDefined(
          normalized.google_scholar_id,
          normalized.googleScholarId,
        ),
        linked_in: pickFirstDefined(normalized.linked_in, normalized.linkedIn),
        profile_completion: pickFirstDefined(
          normalized.profile_completion,
          normalized.profileCompletion,
        ),
      };
    }
    case "privacy": {
      const rest = omitKeys(normalized, [
        "profileVisibility",
        "profile_visibility",
        "activityStatus",
        "activity_status",
        "readReceipts",
        "read_receipts",
        "analyticsOptIn",
        "analytics_opt_in",
        "dataExportRequested",
        "data_export_requested",
        "dataRetentionDays",
        "data_retention_days",
      ]);

      return {
        ...rest,
        profileVisibility: pickFirstDefined(
          normalized.profileVisibility,
          normalized.profile_visibility,
        ),
        activityStatus: pickFirstDefined(
          normalized.activityStatus,
          normalized.activity_status,
        ),
        readReceipts: pickFirstDefined(
          normalized.readReceipts,
          normalized.read_receipts,
        ),
        analyticsOptIn: pickFirstDefined(
          normalized.analyticsOptIn,
          normalized.analytics_opt_in,
        ),
        dataExportRequested: pickFirstDefined(
          normalized.dataExportRequested,
          normalized.data_export_requested,
        ),
        dataRetentionDays: pickFirstDefined(
          normalized.dataRetentionDays,
          normalized.data_retention_days,
        ),
      };
    }
    case "notifications":
      return canonicalizeNotifications(value, applyDefaults);
    case "ai": {
      const rest = omitKeys(normalized, [
        "defaultModel",
        "default_model",
        "model",
        "preferredModels",
        "preferred_models",
        "autoComplete",
        "auto_complete",
        "autoSuggestions",
        "auto_suggestions",
        "suggestionsEnabled",
        "suggestions_enabled",
        "historyRetention",
        "history_retention",
        "privacyMode",
        "privacy_mode",
        "enabled",
      ]);

      return {
        ...rest,
        enabled: pickFirstDefined(
          normalized.enabled,
          applyDefaults ? true : undefined,
        ),
        defaultModel: pickFirstDefined(
          normalized.defaultModel,
          normalized.default_model,
          normalized.model,
          applyDefaults ? "gemini-3.1-flash-lite" : undefined,
        ),
        preferredModels: pickFirstDefined(
          normalized.preferredModels,
          normalized.preferred_models,
          applyDefaults ? ["gemini-3.1-flash-lite"] : undefined,
        ),
        autoComplete: pickFirstDefined(
          normalized.autoComplete,
          normalized.auto_complete,
          applyDefaults ? true : undefined,
        ),
        suggestionsEnabled: pickFirstDefined(
          normalized.suggestionsEnabled,
          normalized.suggestions_enabled,
          normalized.autoSuggestions,
          normalized.auto_suggestions,
          applyDefaults ? true : undefined,
        ),
        historyRetention: pickFirstDefined(
          normalized.historyRetention,
          normalized.history_retention,
          applyDefaults ? 30 : undefined,
        ),
        privacyMode: pickFirstDefined(
          normalized.privacyMode,
          normalized.privacy_mode,
          applyDefaults ? false : undefined,
        ),
      };
    }
    case "institution": {
      const rest = omitKeys(normalized, [
        "google_scholar_id",
        "googleScholarId",
        "research_gate_id",
        "researchGateId",
        "research_interests",
        "researchInterests",
        "affiliation_verified",
        "affiliationVerified",
      ]);

      return {
        ...rest,
        name: normalized.name,
        type: normalized.type,
        department: normalized.department,
        position: normalized.position,
        country: normalized.country,
        city: normalized.city,
        website: normalized.website,
        orcid: normalized.orcid,
        google_scholar_id: pickFirstDefined(
          normalized.googleScholarId,
          normalized.google_scholar_id,
        ),
        research_gate_id: pickFirstDefined(
          normalized.researchGateId,
          normalized.research_gate_id,
        ),
        research_interests: pickFirstDefined(
          normalized.researchInterests,
          normalized.research_interests,
          applyDefaults ? [] : undefined,
        ),
        affiliation_verified: pickFirstDefined(
          normalized.affiliationVerified,
          normalized.affiliation_verified,
          applyDefaults ? false : undefined,
        ),
      };
    }
    default:
      return normalized;
  }
}

function normalizeRow(row: Record<string, unknown>): UserSettings {
  const normalized = JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
  for (const section of ALLOWED_SECTIONS) {
    normalized[section] = canonicalizeSection(section, normalized[section]);
  }
  return normalized as UserSettings;
}

type Db = ReturnType<typeof getDb>;

async function syncProfileIdentity(
  db: Db,
  userId: string,
  profile: Record<string, unknown>,
) {
  const displayName = typeof profile.display_name === "string" ? profile.display_name : null;
  const fullName = typeof profile.full_name === "string" ? profile.full_name : null;
  const avatarUrl = typeof profile.avatar_url === "string" ? profile.avatar_url : null;
  if (displayName === null && fullName === null && avatarUrl === null) return;

  await db`
    UPDATE auth.users
    SET display_name = COALESCE(${displayName}, display_name),
        full_name = COALESCE(${fullName}, full_name),
        avatar_url = COALESCE(${avatarUrl}, avatar_url),
        updated_at = NOW()
    WHERE id = ${userId}
  `;
  await db`
    UPDATE user_settings
    SET full_name = COALESCE(${displayName ?? fullName}, full_name),
        avatar_url = COALESCE(${avatarUrl}, avatar_url)
    WHERE user_id = ${userId}
  `;
  await Promise.all([
    cache.deletePattern(`auth:me:${userId}`),
    cache.deletePattern(`auth:resolved:*:${userId}`),
  ]);
}

async function ensureUserSettingsRow(db: Db, userId: string) {
  const users = await db`
    SELECT email, display_name, full_name, avatar_url
    FROM auth.users
    WHERE id = ${userId}
    LIMIT 1
  `;
  const user = users[0] as Record<string, unknown> | undefined;

  await db`
    INSERT INTO user_settings (user_id, email, full_name, avatar_url)
    VALUES (
      ${userId},
      ${String(user?.email ?? "")},
      ${String(user?.display_name ?? user?.full_name ?? "")},
      ${String(user?.avatar_url ?? "")}
    )
    ON CONFLICT (user_id) DO NOTHING
  `;
}

export const settingsRepository = {
  async getUserSettings(userId: string): Promise<UserSettings | null> {
    const db = getDb();
    const rows = await db`SELECT * FROM user_settings WHERE user_id = ${userId} LIMIT 1`;
    if (rows[0]) return normalizeRow(rows[0] as Record<string, unknown>);

    await ensureUserSettingsRow(db, userId);
    const retry = await db`SELECT * FROM user_settings WHERE user_id = ${userId} LIMIT 1`;
    return retry[0] ? normalizeRow(retry[0] as Record<string, unknown>) : null;
  },

  async updateUserSettings(userId: string, section: string, data: Record<string, unknown>): Promise<UserSettings | null> {
    assertSection(section);
    const db = getDb();

    const existingRows = await db`
      SELECT ${db(section)}
      FROM user_settings
      WHERE user_id = ${userId}
      LIMIT 1
    `;
    const existingValue = existingRows[0]?.[section];
    const existingCanonical = canonicalizeSection(section, existingValue, true);
    const patchValue = withoutUndefinedValues(
      canonicalizeSection(section, data, false),
    );
    const mergedValue = canonicalizeSection(
      section,
      { ...existingCanonical, ...patchValue },
      true,
    );

    if (section === "notifications" && mergedValue.whatsappEnabled === true && !mergedValue.whatsappOptInAt) {
      mergedValue.whatsappOptInAt = new Date().toISOString();
    }

    const rows = await db`
      UPDATE user_settings
      SET ${db(section)} = ${db.json(mergedValue as any)},
          updated_at = NOW()
      WHERE user_id = ${userId}
      RETURNING *
    `;
    const shouldSyncIdentity = section === "profile" && ["display_name", "full_name", "avatar_url"].some((key) => patchValue[key] !== undefined);
    if (rows[0]) {
      if (shouldSyncIdentity) {
        await syncProfileIdentity(db, userId, mergedValue);
        rows[0].full_name = typeof mergedValue.display_name === "string" ? mergedValue.display_name : rows[0].full_name;
        rows[0].avatar_url = typeof mergedValue.avatar_url === "string" ? mergedValue.avatar_url : rows[0].avatar_url;
      }
      return normalizeRow(rows[0] as Record<string, unknown>);
    }

    await ensureUserSettingsRow(db, userId);
    const retry = await db`
      UPDATE user_settings
      SET ${db(section)} = ${db.json(mergedValue as any)},
          updated_at = NOW()
      WHERE user_id = ${userId}
      RETURNING *
    `;
    if (retry[0] && shouldSyncIdentity) {
      await syncProfileIdentity(db, userId, mergedValue);
      retry[0].full_name = typeof mergedValue.display_name === "string" ? mergedValue.display_name : retry[0].full_name;
      retry[0].avatar_url = typeof mergedValue.avatar_url === "string" ? mergedValue.avatar_url : retry[0].avatar_url;
    }
    return retry[0] ? normalizeRow(retry[0] as Record<string, unknown>) : null;
  },

  async replaceUserSettingsSection(userId: string, section: string, data: Record<string, unknown>): Promise<UserSettings | null> {
    assertSection(section);
    const db = getDb();
    const rows = await db`
      UPDATE user_settings
      SET ${db(section)} = ${db.json(canonicalizeSection(section, data) as any)},
          updated_at = NOW()
      WHERE user_id = ${userId}
      RETURNING *
    `;
    if (rows[0]) return normalizeRow(rows[0] as Record<string, unknown>);

    await ensureUserSettingsRow(db, userId);
    const retry = await db`
      UPDATE user_settings
      SET ${db(section)} = ${db.json(canonicalizeSection(section, data) as any)},
          updated_at = NOW()
      WHERE user_id = ${userId}
      RETURNING *
    `;
    return retry[0] ? normalizeRow(retry[0] as Record<string, unknown>) : null;
  },
};
