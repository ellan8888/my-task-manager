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

/** Teks yang menyertai foto bukti di chat pembeli. */
export function shotChatText(username: string, game: string | null) {
  return `Halo kak, akun ${username} sudah masuk ke game${game ? ` ${game}` : ""} dan jokinya sedang berjalan ya. Ini foto buktinya.`;
}

/**
 * Kirim foto bukti masuk game ke chat Itemku pembeli (sekali per card): disalin ke bucket chat-media, lalu masuk
 * antrean chat_outbox (foto dulu, lalu teks) yang dikirim bot seperti balasan biasa dari My Task.
 */
export async function sendShotToChat(orderId: string): Promise<{ ok: boolean; message: string }> {
  const { CHAT_BUCKET, outName, validConv } = await import("@/lib/chatMedia");
  const { gameFromProduct } = await import("@/lib/ramJoinShared");
  const fail = async (message: string) => {
    await supabaseAdmin.from("joki_orders").update({ ram_shot_chat_error: message }).eq("order_id", orderId);
    return { ok: false, message };
  };

  const { data: o } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, roblox_username, product, ram_shot_path, ram_shot_sent_at")
    .eq("order_id", orderId)
    .maybeSingle();
  if (!o?.ram_shot_path) return { ok: false, message: "Belum ada foto" };
  if (o.ram_shot_sent_at) return { ok: true, message: "Sudah dikirim" };

  let conv: string | null = null;
  const { data: c } = await supabaseAdmin.from("chat_conversations").select("conversation_id").eq("order_id", orderId).limit(1).maybeSingle();
  conv = c?.conversation_id ?? null;
  if (!conv) {
    const { data: m } = await supabaseAdmin.from("chat_messages").select("conversation_id").eq("order_id", orderId).limit(1).maybeSingle();
    conv = m?.conversation_id ?? null;
  }
  if (!conv || !validConv(conv)) return fail("percakapan pembeli belum ada");

  const { data: blob, error: dlErr } = await supabaseAdmin.storage.from(SHOT_BUCKET).download(o.ram_shot_path);
  if (dlErr || !blob) return fail("foto tidak bisa dibaca");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mime = sniffImage(bytes) ?? "image/png";
  const name = outName(mime === "image/png" ? "png" : "jpg");
  const path = `out/${conv}/${name}`;
  const { error: upErr } = await supabaseAdmin.storage.from(CHAT_BUCKET).upload(path, bytes, { contentType: mime });
  if (upErr) return fail(`unggah gagal: ${upErr.message}`);

  const rows = [
    { conversation_id: conv, text: "", files: [{ path, name, mime, size: bytes.length }], created_by: "bot" },
    { conversation_id: conv, text: shotChatText(o.roblox_username || "kamu", gameFromProduct(o.product)), files: [], created_by: "bot" },
  ];
  for (const row of rows) {
    const { error } = await supabaseAdmin.from("chat_outbox").insert(row);
    if (error) return fail(`antrean chat gagal: ${error.message}`);
  }
  await supabaseAdmin
    .from("joki_orders")
    .update({ ram_shot_sent_at: new Date().toISOString(), ram_shot_chat_error: null })
    .eq("order_id", orderId);
  return { ok: true, message: "Masuk antrean chat" };
}
