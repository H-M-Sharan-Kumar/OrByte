import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

/**
 * Reads an attendance sheet photo into raw rows. It only transcribes; matching rows to students,
 * and every save, happen later against the roster and only after the faculty confirms.
 */
export const SheetReading = z.object({
  rows: z.array(z.object({
    identifier: z.string().describe("Student identifier exactly as written (full USN or last digits). Empty string if unreadable."),
    mark: z.enum(["present", "absent", "unclear"]).describe("unclear when the mark is missing, smudged, ambiguous or uses an unexplained symbol"),
    note: z.string().describe("Why it is unclear, or empty"),
  })),
  sheetNotes: z.string().describe("Anything about the sheet as a whole the teacher should check, or empty"),
});
export type SheetReading = z.infer<typeof SheetReading>;

export type VisionResult =
  | { ok: true; reading: SheetReading; model: string }
  | { ok: false; reason: "not_configured" | "unreadable" | "failed"; message: string };

export const visionConfigured = () => Boolean(process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY);

const PROMPT = `This is a photo of a class attendance sheet written by a college teacher.
Transcribe one row per student entry you can see.
- identifier: copy the student identifier exactly as written. Students are identified by a USN such as 3BR25AI006, or only by its last digits such as 006. Keep leading zeros. Do not invent or complete identifiers you cannot read; use an empty string.
- mark: "present" or "absent" only when the sheet clearly shows it (a legend, P/A letters, ticks versus crosses with a clear meaning, or a heading such as "Absentees" or "Present"). If the sheet is just a list under a heading, apply that heading to each listed identifier.
- Use "unclear" whenever a mark is blank, smudged, overwritten, ambiguous, or a symbol whose meaning is not stated. Never guess.
Do not include rows for students who are not on the sheet.`;

export async function readAttendanceSheet(image: Buffer, mime: string): Promise<VisionResult> {
  if (!visionConfigured()) {
    return { ok: false, reason: "not_configured", message: "Photo reading is not set up on this OrByte server." };
  }
  if (process.env.GEMINI_API_KEY) return readWithGemini(image, mime);
  const model = process.env.VISION_MODEL || "claude-opus-5-6";
  const client = new Anthropic({ timeout: 120_000, maxRetries: 2 });
  try {
    const response = await client.messages.parse({
      model,
      max_tokens: 16000,
      output_config: { format: zodOutputFormat(SheetReading), effort: "medium" },
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mime as "image/jpeg" | "image/png" | "image/webp", data: image.toString("base64") } },
          { type: "text", text: PROMPT },
        ],
      }],
    });
    if (response.stop_reason !== "end_turn" || !response.parsed_output) {
      return { ok: false, reason: "unreadable", message: "The photo could not be read reliably." };
    }
    return { ok: true, reading: response.parsed_output, model };
  } catch (e) {
    console.error("vision request failed", e instanceof Error ? e.message : e);
    return { ok: false, reason: "failed", message: "The photo could not be read right now." };
  }
}

/** Same transcription through Google Gemini's REST API, used when GEMINI_API_KEY is set. Output is validated like Claude's. */
async function readWithGemini(image: Buffer, mime: string): Promise<VisionResult> {
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash";
  const body = {
    contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: image.toString("base64") } }, { text: PROMPT }] }],
    generationConfig: { responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(SheetReading) },
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 3) { await new Promise((r) => setTimeout(r, attempt * 2000)); continue; }
      if (!res.ok) {
        console.error("gemini request failed", res.status, (await res.text()).slice(0, 300));
        return { ok: false, reason: "failed", message: "The photo could not be read right now." };
      }
      const json = await res.json() as { candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[] };
      const c = json.candidates?.[0];
      const text = c?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      const parsed = c?.finishReason === "STOP" ? SheetReading.safeParse(JSON.parse(text || "null")) : null;
      if (!parsed?.success) return { ok: false, reason: "unreadable", message: "The photo could not be read reliably." };
      return { ok: true, reading: parsed.data, model };
    } catch (e) {
      if (attempt < 3) continue;
      console.error("gemini request failed", e instanceof Error ? e.message : e);
    }
  }
  return { ok: false, reason: "failed", message: "The photo could not be read right now." };
}

/** Splits a reading into the attendance request shape. Unreadable or unclear rows become blocking issues. */
export function readingToTokens(reading: SheetReading) {
  const present: string[] = [];
  const absent: string[] = [];
  const unclear: { token: string; note: string }[] = [];
  reading.rows.forEach((r, i) => {
    const id = r.identifier.replace(/\s+/g, "");
    if (!id) unclear.push({ token: "", note: `row ${i + 1}: identifier could not be read${r.note ? ` (${r.note})` : ""}` });
    else if (r.mark === "unclear") unclear.push({ token: id, note: r.note || "mark is unclear" });
    else (r.mark === "present" ? present : absent).push(id);
  });
  return { present, absent, unclear };
}

const MAGIC: [string, number[]][] = [["image/jpeg", [0xff, 0xd8, 0xff]], ["image/png", [0x89, 0x50, 0x4e, 0x47]], ["image/webp", [0x52, 0x49, 0x46, 0x46]]];
export const MAX_MEDIA_BYTES = Number(process.env.MAX_MEDIA_BYTES || 10 * 1024 * 1024);

/** Trust the bytes, not the declared type. */
export function sniffImage(data: Buffer): string | null {
  for (const [mime, sig] of MAGIC) {
    if (sig.every((b, i) => data[i] === b) && (mime !== "image/webp" || data.subarray(8, 12).toString() === "WEBP")) return mime;
  }
  return null;
}
