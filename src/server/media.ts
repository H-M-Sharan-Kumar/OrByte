import { eq } from "drizzle-orm";
import { db } from "@/db";
import { mediaFiles } from "@/db/schema";
import { sha256 } from "./auth";
import { badRequest, notFound } from "./core";
import { MAX_MEDIA_BYTES, sniffImage } from "./vision";

/** Stores an uploaded attendance photo exactly as received. */
export async function saveImage(facultyId: string, data: Buffer) {
  if (!data.length) throw badRequest("The image is empty.");
  if (data.length > MAX_MEDIA_BYTES) throw badRequest(`The image is larger than ${Math.round(MAX_MEDIA_BYTES / 1048576)} MB.`);
  const mime = sniffImage(data);
  if (!mime) throw badRequest("Send a JPEG, PNG or WebP photo.");
  const [row] = await db.insert(mediaFiles).values({ facultyId, mime, data, sha256: sha256(data) })
    .returning({ id: mediaFiles.id, mime: mediaFiles.mime, sha256: mediaFiles.sha256 });
  return row;
}

export async function getImage(id: string, facultyId?: string) {
  const row = await db.query.mediaFiles.findFirst({ where: eq(mediaFiles.id, id) });
  if (!row || (facultyId && row.facultyId !== facultyId)) throw notFound("Image");
  return row;
}
