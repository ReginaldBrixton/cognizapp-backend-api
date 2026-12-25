#!/usr/bin/env bun

const accessToken = process.env.META_WHATSAPP_ACCESS_TOKEN?.trim();
const businessAccountId = process.env.META_WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
const apiVersion = process.env.META_WHATSAPP_API_VERSION?.trim() || "v27.0";
const templateName = process.env.META_WHATSAPP_TEMPLATE_NAME?.trim() || "cognizapp_notification";
const language = process.env.META_WHATSAPP_TEMPLATE_LANGUAGE?.trim() || "en_US";

if (!accessToken || !businessAccountId) {
  console.error("Set META_WHATSAPP_ACCESS_TOKEN and META_WHATSAPP_BUSINESS_ACCOUNT_ID before running this script.");
  process.exit(1);
}

const version = apiVersion.startsWith("v") ? apiVersion : `v${apiVersion}`;
const baseUrl = `https://graph.facebook.com/${version}/${encodeURIComponent(businessAccountId)}/message_templates`;
const headers = {
  Authorization: `Bearer ${accessToken}`,
  "Content-Type": "application/json",
  Accept: "application/json",
};

async function readJson(response) {
  return response.json().catch(() => ({}));
}

const existingResponse = await fetch(`${baseUrl}?name=${encodeURIComponent(templateName)}`, { headers });
const existingData = await readJson(existingResponse);
if (!existingResponse.ok) {
  console.error("Could not list existing WhatsApp templates:", existingData);
  process.exit(1);
}

const existing = Array.isArray(existingData.data)
  ? existingData.data.find((template) => template.name === templateName && template.language === language)
  : undefined;

if (existing) {
  console.log(`Template ${templateName} (${language}) already exists with status ${existing.status || "unknown"}.`);
  process.exit(0);
}

const createResponse = await fetch(baseUrl, {
  method: "POST",
  headers,
  body: JSON.stringify({
    name: templateName,
    language,
    category: "utility",
    parameter_format: "positional",
    components: [
      {
        type: "body",
        text: "CogniZap update: {{1}}\n\n{{2}}\n\nOpen your secure CogniZap portal for details, files, and downloads: {{3}}",
        example: {
          body_text: [[
            "Payment received (REQ-123)",
            "Your deposit payment was confirmed and your support request is now active.",
            "https://cognizapp.com/settings/notifications",
          ]],
        },
      },
      {
        type: "footer",
        text: "Manage WhatsApp notifications in CogniZap settings.",
      },
    ],
  }),
});
const createData = await readJson(createResponse);
if (!createResponse.ok) {
  console.error("Could not create WhatsApp notification template:", createData);
  process.exit(1);
}

console.log(`Template ${templateName} (${language}) submitted for Meta review.`, createData);
