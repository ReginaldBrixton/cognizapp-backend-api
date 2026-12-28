import { inflateRawSync } from "node:zlib";

import { getNextGeminiKey } from "./gemini-keys";

const GEMINI_EXTRACT_MODEL =
  process.env.COGNIZAP_WIZARD_EXTRACT_MODEL?.trim() || "gemini-3.1-flash-lite";
const MAX_DOCX_XML_ENTRY_BYTES = 2 * 1024 * 1024;
const MAX_DOCX_EXTRACTED_BYTES = 8 * 1024 * 1024;

export type GeminiExtractionFile = {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
};

type GeminiPart =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };

const GEMINI_INLINE_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
  "image/heif",
  "text/plain",
  "text/csv",
  "text/markdown",
]);

function filePartToCompletionContent(filePart: GeminiPart) {
  if ("text" in filePart) {
    return [{ type: "text", text: filePart.text }];
  }
  return [
    {
      type: "image_url",
      image_url: {
        url: `data:${filePart.inline_data.mime_type};base64,${filePart.inline_data.data}`,
      },
    },
  ];
}

function getFileExtension(fileName: string) {
  const index = fileName.lastIndexOf(".");
  return index >= 0 ? fileName.slice(index + 1).toLowerCase() : "";
}

function isDocxFile(fileName: string, mimeType: string) {
  return (
    getFileExtension(fileName) === "docx" ||
    mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
}

function isTextLikeFile(fileName: string, mimeType: string) {
  const extension = getFileExtension(fileName);
  return (
    mimeType.startsWith("text/") ||
    ["csv", "txt", "md", "json", "xml", "html", "css", "js", "ts"].includes(extension)
  );
}

async function buildGeminiExtractionPart(file: GeminiExtractionFile): Promise<GeminiPart> {
  if (isDocxFile(file.fileName, file.mimeType)) {
    const text = extractDocxText(file.buffer);
    if (!text.trim()) {
      throw new Error("The DOCX file could not be read. Please upload a readable Word document.");
    }
    return {
      text: [
        `Uploaded file: ${file.fileName}`,
        "The original upload was a DOCX file. Its readable text was extracted server-side because the AI model does not accept DOCX binary MIME input.",
        "",
        text,
      ].join("\n"),
    };
  }

  if (isTextLikeFile(file.fileName, file.mimeType)) {
    return {
      text: [`Uploaded file: ${file.fileName}`, "", file.buffer.toString("utf8")].join("\n"),
    };
  }

  const inlineMimeType = GEMINI_INLINE_MIME_TYPES.has(file.mimeType)
    ? file.mimeType
    : "application/octet-stream";

  return {
    inline_data: {
      mime_type: inlineMimeType,
      data: file.buffer.toString("base64"),
    },
  };
}

function extractDocxText(buffer: Buffer) {
  const entries = readZipEntries(buffer);
  const documentXml = entries.get("word/document.xml") ?? "";
  const commentsXml = entries.get("word/comments.xml") ?? "";
  const footnotesXml = entries.get("word/footnotes.xml") ?? "";
  const endnotesXml = entries.get("word/endnotes.xml") ?? "";

  if (!documentXml) return "";

  return [
    documentXml ? "Document text:\n" + wordXmlToText(documentXml) : "",
    commentsXml ? "Reviewer comments:\n" + wordXmlToText(commentsXml) : "",
    footnotesXml ? "Footnotes:\n" + wordXmlToText(footnotesXml) : "",
    endnotesXml ? "Endnotes:\n" + wordXmlToText(endnotesXml) : "",
  ]
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

function readZipEntries(buffer: Buffer) {
  const entries = new Map<string, string>();
  let extractedBytes = 0;
  const eocdOffset = findEndOfCentralDirectory(buffer);
  if (eocdOffset < 0) return entries;

  const centralDirectorySize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirectoryOffset = buffer.readUInt32LE(eocdOffset + 16);
  const centralDirectoryEnd = centralDirectoryOffset + centralDirectorySize;
  let offset = centralDirectoryOffset;

  while (offset + 46 <= centralDirectoryEnd && offset + 46 <= buffer.length) {
    const signature = buffer.readUInt32LE(offset);
    if (signature !== 0x02014b50) break;

    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraFieldLength = buffer.readUInt16LE(offset + 30);
    const fileCommentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const fileNameStart = offset + 46;
    const fileNameEnd = fileNameStart + fileNameLength;
    const nextOffset = fileNameEnd + extraFieldLength + fileCommentLength;

    if (fileNameEnd > buffer.length) break;

    const localHeaderSignature = buffer.readUInt32LE(localHeaderOffset);
    if (localHeaderSignature !== 0x04034b50) {
      offset = nextOffset;
      continue;
    }

    const localFileNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraFieldLength = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localFileNameLength + localExtraFieldLength;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > buffer.length) break;

    const fileName = buffer.subarray(fileNameStart, fileNameEnd).toString("utf8").replace(/\\/g, "/");
    const compressed = buffer.subarray(dataStart, dataEnd);

    if (
      fileName.endsWith(".xml") &&
      uncompressedSize <= MAX_DOCX_XML_ENTRY_BYTES &&
      extractedBytes + uncompressedSize <= MAX_DOCX_EXTRACTED_BYTES
    ) {
      try {
        const data =
          compressionMethod === 0
            ? compressed
            : compressionMethod === 8
              ? inflateRawSync(compressed, { maxOutputLength: MAX_DOCX_XML_ENTRY_BYTES + 1 })
              : null;

        if (
          data &&
          data.length <= MAX_DOCX_XML_ENTRY_BYTES &&
          extractedBytes + data.length <= MAX_DOCX_EXTRACTED_BYTES
        ) {
          entries.set(fileName, data.toString("utf8"));
          extractedBytes += data.length;
        }
      } catch {
        // Skip malformed or over-expanded entries; other DOCX parts may still be readable.
      }
    }

    offset = nextOffset;
  }

  return entries;
}

function findEndOfCentralDirectory(buffer: Buffer) {
  const minOffset = Math.max(0, buffer.length - 0xffff - 22);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  return -1;
}

function wordXmlToText(xml: string) {
  return decodeXmlEntities(
    xml
      .replace(/<w:tab\s*\/>/g, "\t")
      .replace(/<w:(?:br|cr)(?:\s+[^>]*)?\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<\/w:tr>/g, "\n")
      .replace(/<\/w:tc>/g, "\t")
      .replace(/<[^>]+>/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );
}

function decodeXmlEntities(value: string) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

async function callCompletionExtract(prompt: string, filePart: GeminiPart): Promise<string> {
  const configuredUrl = (
    process.env.COGNIZAP_COMPLETION_URL ||
    "https://api.cognizapp.com/v1/chat/completions"
  )
    .trim()
    .replace(/\/+$/, "");
  const completionUrl = configuredUrl.endsWith("/v1/chat/completions")
    ? configuredUrl
    : `${configuredUrl}/v1/chat/completions`;
  const token = (
    process.env.COGNIZAP_COMPLETION_TOKEN ||
    process.env.COGNIZAP_API_KEY ||
    ""
  ).trim();

  if (!token) {
    throw new Error("AI extraction is not configured on the server");
  }

  const content = filePartToCompletionContent(filePart);
  const response = await fetch(completionUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      model: GEMINI_EXTRACT_MODEL,
      stream: false,
      temperature: 0.1,
      max_tokens: 8192,
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: prompt }, ...content],
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error");
    throw new Error(`AI extraction failed (${response.status}): ${errorText}`);
  }

  const result = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const contentValue = result.choices?.[0]?.message?.content;
  if (typeof contentValue === "string") return contentValue;
  if (Array.isArray(contentValue)) {
    return contentValue.map((part) => part.text ?? "").join("");
  }
  return "";
}

export async function callGeminiExtract(
  prompt: string,
  file: GeminiExtractionFile,
): Promise<string> {
  const apiKey = await getNextGeminiKey();
  const filePart = await buildGeminiExtractionPart(file);
  if (!apiKey) {
    return callCompletionExtract(prompt, filePart);
  }

  const body = {
    contents: [
      {
        parts: [{ text: prompt }, filePart],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 8192,
      responseMimeType: "application/json",
    },
  };

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_EXTRACT_MODEL}:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error");
    throw new Error(`AI extraction failed (${response.status}): ${errorText}`);
  }

  const result = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  return result.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
}

export function safeParseJSON(text: string): unknown {
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  return JSON.parse(cleaned);
}
