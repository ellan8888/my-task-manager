// lib/joinShot.ts — foto bukti "akun sudah masuk game" di bucket privat join-shots/<order_id>/<waktu>.png. Server only.
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const SHOT_BUCKET = "join-shots";
export const SHOT_MAX_BYTES = 5 * 1024 * 1024;

const safeOrder = (id: string) => (/^OD\d{6,}$/.test(id) ? id : null);

export function sniffImage(b: Uint8Array): "image/png" | "image/jpeg" | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/** Simpan foto baru untuk order ini (foto lama dihapus). Mengembalikan path. */
export async function saveShot(orderId: string, bytes: Uint8Array, mime: "image/png" | "image/jpeg"): Promise<string> {
  const id = safeOrder(orderId);
  if (!id) throw new Error("order_id tidak valid");
  const path = `${id}/${Date.now()}.${mime === "image/png" ? "png" : "jpg"}`;
  const bucket = supabaseAdmin.storage.from(SHOT_BUCKET);
  const { error } = await bucket.upload(path, bytes, { contentType: mime, upsert: false });
  if (error) throw new Error(error.message);
  await removeShots(id, path);
  return path;
}

/** Hapus semua foto order ini (kecuali `keep`). */
export async function removeShots(orderId: string, keep?: string): Promise<void> {
  const id = safeOrder(orderId);
  if (!id) return;
  const bucket = supabaseAdmin.storage.from(SHOT_BUCKET);
  const { data } = await bucket.list(id, { limit: 100 });
  const paths = (data || []).map((f) => `${id}/${f.name}`).filter((p) => p !== keep);
  if (paths.length) await bucket.remove(paths);
}

export async function shotUrl(path: string, seconds = 300): Promise<string | null> {
  const { data } = await supabaseAdmin.storage.from(SHOT_BUCKET).createSignedUrl(path, seconds);
  return data?.signedUrl ?? null;
}
