export type Task = {
  id: number;
  title: string;
  deadline: string;
  reminder: string | null;
  reminder_sent: boolean;
  reminder_last_sent: string | null;
  priority: "Low" | "Medium" | "High";
  category: string;
  completed: boolean;
  notes: string | null;
  username: string | null;
};

export type JokiOrder = {
  id: number;
  order_id: string;
  roblox_username: string | null;
  /** true = diganti manual di My Task; bot tidak menimpanya lagi */
  roblox_username_manual?: boolean;
  /** username asli dari pesanan Itemku */
  roblox_username_itemku?: string | null;
  product: string | null;
  joki_name: string | null;
  schedule_date: string | null;
  schedule_time: string | null;
  note: string | null;
  reminder_sent: boolean;
  completed: boolean;
  completed_by_bot: boolean;
  completed_at: string | null;
  created_at: string;
  estimated_end_at: string | null;
  queue_status: string | null;
  buyer_confirmed: boolean;
  confirm_token: string | null;
  order_type: string | null;
  progress_keyword: string | null;
  progress_count: number | null;
  target_count: number | null;
  target_unit?: string | null;
  bot_process_failed: boolean | null;
  bot_failed_reason: string | null;
  bot_failed_at: string | null;
  /** Staff menekan "Selesaikan manual" — bot sedang/akan memproses (tetap true sampai bot selesai / gagal) */
  manual_complete_triggered?: boolean | null;
  manual_complete_at?: string | null;
  // Detail pesanan Itemku (bisa kosong untuk order lama)
  buyer_name?: string | null;
  quantity?: string | null;
  total_income?: number | null;
  detail_url?: string | null;
  response_deadline?: string | null;
  // Ambil ulang data dari Itemku (diproses bot)
  bot_refetch_requested?: boolean | null;
  bot_refetch_at?: string | null;
  bot_refetch_error?: string | null;
  // Catatan pribadi penjoki di card (bukan dari Itemku)
  my_note?: string | null;
  /** Nomor HP Redfinger yang dipakai order ini */
  rf_slot?: number | null;
  /** Join game lewat RAM: queued | launching | joined | failed | unmapped */
  ram_join_status?: string | null;
  ram_join_error?: string | null;
  ram_join_at?: string | null;
  ram_autojoin_at?: string | null;
  /** Foto bukti masuk game (diambil bot 20 dtk setelah join) */
  ram_shot_path?: string | null;
  ram_shot_at?: string | null;
  ram_shot_error?: string | null;
  ram_shot_requested_at?: string | null;
  /** Terakhir terputus / crash / dibuka di tempat lain, mis. "21.40 · terputus (Error 277) — join ulang" */
  ram_drop_note?: string | null;
  ram_drop_at?: string | null;
  ram_shot_sent_at?: string | null;
  ram_shot_chat_error?: string | null;
  /** Akun terputus sejak (belum masuk lagi) & total waktu yang sudah diganti (detik) */
  ram_down_since?: string | null;
  ram_downtime_sec?: number | null;
};

/** Data RAM untuk card: akun yang ada di RAM + pemetaan game → Place ID */
export type RamInfo = {
  fresh: boolean;
  usernames: Set<string>;
  games: import("@/lib/ramJoinShared").RobloxGame[];
};

export type CurrentUser = {
  username: string;
  display_name: string;
  role: string;
};

export type RamAccount = {
  Username: string;
  UserID: number;
  Alias: string;
  Group: string;
};
