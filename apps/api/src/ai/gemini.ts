import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import type { z } from 'zod';
import { env } from '../config.js';

/**
 * Asks Gemini for JSON and checks it against `schema`. The model's answer is untrusted input: anything that
 * does not parse or validate is rejected, never repaired. Callers must not put student records in `prompt` (D10).
 */
export async function generateJson<T>(prompt: string, schema: z.ZodType<T>): Promise<T> {
  if (!env.GEMINI_API_KEY) throw new ServiceUnavailableException('AI is not configured on this server. Ask the operator to set GEMINI_API_KEY.');
  let res: Response;
  try {
    res = await fetch(`${env.GEMINI_BASE_URL}/v1beta/models/${env.GEMINI_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.4 } }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new BadGatewayException('The AI service did not answer. Try again in a minute.');
  }
  if (!res.ok) throw new BadGatewayException(`The AI service returned an error (${res.status}). Try again in a minute.`);
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BadGatewayException('The AI answer was not valid JSON. Try again.');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new BadGatewayException('The AI answer did not have the expected shape. Try again.');
  return parsed.data;
}

/** Citation markers like [2] or [1, 3] in `text`. */
export function citedNumbers(text: string): number[] {
  return [...text.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)].flatMap((m) => m[1]!.split(',').map((n) => Number(n.trim())));
}

/** OpenAlex stores abstracts as word → positions; rebuild the text. */
export function abstractFromIndex(index: Record<string, number[]> | null | undefined): string | null {
  if (!index) return null;
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) for (const p of positions) words[p] = word;
  return words.filter(Boolean).join(' ') || null;
}
