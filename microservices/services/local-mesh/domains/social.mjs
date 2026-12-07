import crypto from "node:crypto";
import { ensureColumns, getActor, recordOutbox } from "../lib/runtime.mjs";

export const socialService = {
  id: "social-connect-service",
  port: 4012,
  dbFile: "socialConnect.db",
  collection: "NotificationPreferences",
  role: "Social Connect & Notifications (EPIC-13)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        last_message TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS conversation_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_role TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        related_entity_id TEXT,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    ensureColumns(db, "conversations", [["participants", "TEXT DEFAULT '[]'"]]);

    db.exec(`
      INSERT OR IGNORE INTO conversations (id, title, last_message, participants) VALUES
        ('conv_01', 'Sri Lakshmi Kirana & PUDO · Maddipadu', 'Gig AP27Z4821_20261207_0630 arriving at 04:30 PM with Sona Masoori & Toor Dal.', '["usr_8977848501","merch_sri_lakshmi"]'),
        ('conv_02', 'Prakasam Agro Hub · Wholesale Credit Desk', '14-day harvest cycle credit headroom ₹46,600 active.', '["merch_sri_lakshmi","sup_ongole_01"]');

      INSERT OR IGNORE INTO conversation_messages (id, conversation_id, sender_id, sender_role, body) VALUES
        ('msg_01', 'conv_01', 'merch_sri_lakshmi', 'merchant', 'Gig AP27Z4821_20261207_0630 arriving at 04:30 PM. Keep your 6-digit pickup code handy!'),
        ('msg_02', 'conv_02', 'sup_ongole_01', 'supplier', 'Fresh 25 kg Sona Masoori rice bags loaded on afternoon dispatch.');

      INSERT OR IGNORE INTO notifications (id, user_id, category, title, body, related_entity_id, is_read) VALUES
        ('notif_01', 'usr_8977848501', 'gig_arrival', 'Gig AP27Z4821_20261207_0630 departed Ongole Hub', 'ETA Maddipadu PUDO: 04:30 PM IST', 'AP27Z4821_20261207_0630', 0),
        ('notif_02', 'usr_8977848501', 'order_status', 'Order ORD-2026-8841 ready for pickup', 'Show pickup code 482915 at Sri Lakshmi Kirana & PUDO', 'ORD-2026-8841', 0),
        ('notif_03', 'merch_sri_lakshmi', 'cash_custody', 'Cash handover CASH-4091 awaiting 6-digit OTP', 'Amount ₹12,450 · Driver Ramesh Naidu', 'CASH-4091', 0),
        ('notif_04', 'sup_ongole_01', 'credit', 'Credit increase request from Venkateswara Rural Mart', 'Requested ₹90,000 for Rabi harvest stock', 'creq_tangutur_01', 0);
    `);
  },
  handle: async (req, urlPath, body, db, query) => {
    const actor = getActor(req, body);

    if (req.method === "GET" && /\/social\/conversations$/.test(urlPath)) {
      const conversations = db.prepare(`SELECT * FROM conversations ORDER BY updated_at DESC`).all();
      const messages = db.prepare(`SELECT * FROM conversation_messages ORDER BY created_at ASC LIMIT 200`).all();
      return [200, { success: true, conversations, messages }];
    }

    if (req.method === "POST" && /\/social\/conversations\/[^/]+\/messages$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const convId = parts[parts.length - 2];
      const msgId = `msg_${crypto.randomUUID().slice(0, 8)}`;
      const text = String(body.body || body.message || "").trim();
      db.prepare(
        `INSERT INTO conversation_messages (id, conversation_id, sender_id, sender_role, body) VALUES (?, ?, ?, ?, ?)`,
      ).run(msgId, convId, actor.uid, actor.role, text || "Confirmed");
      db.prepare(`UPDATE conversations SET last_message = ?, updated_at = datetime('now') WHERE id = ?`).run(text || "Confirmed", convId);
      const message = db.prepare(`SELECT * FROM conversation_messages WHERE id = ?`).get(msgId);
      recordOutbox(db, "social-connect-service", "Message", msgId, "INSERT", message, "SocialConversations");
      return [201, { success: true, message }];
    }

    if (req.method === "GET" && /\/notifications$/.test(urlPath)) {
      const userId = query.get("userId");
      let items = db.prepare(`SELECT * FROM notifications ORDER BY created_at DESC LIMIT 60`).all();
      if (userId) items = items.filter((n) => n.user_id === userId || n.user_id === "all");
      return [200, { success: true, notifications: items, unreadCount: items.filter((n) => !n.is_read).length }];
    }

    if (req.method === "POST" && /\/notifications$/.test(urlPath)) {
      const id = `notif_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO notifications (id, user_id, category, title, body, related_entity_id, is_read)
         VALUES (?, ?, ?, ?, ?, ?, 0)`,
      ).run(
        id,
        body.userId || "usr_8977848501",
        body.category || "order_status",
        body.title || "Logikchain Update",
        body.body || "",
        body.relatedEntityId || null,
      );
      const notification = db.prepare(`SELECT * FROM notifications WHERE id = ?`).get(id);
      return [201, { success: true, notification }];
    }

    if (req.method === "PATCH" && /\/notifications\/[^/]+\/read$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const id = parts[parts.length - 2];
      db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ?`).run(id);
      return [200, { success: true, id, isRead: true }];
    }

    if (req.method === "POST" && /\/notifications\/read-all$/.test(urlPath)) {
      db.prepare(`UPDATE notifications SET is_read = 1`).run();
      return [200, { success: true }];
    }

    return null;
  },
};
