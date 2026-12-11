#!/usr/bin/env node
import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import admin from "../../node_modules/firebase-admin/lib/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..", "..", "..");

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

function normalizeIndianPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "").slice(-10);
  if (digits.length !== 10) {
    throw new Error(`Invalid 10-digit mobile number: "${raw}"`);
  }
  return {
    digits,
    e164: `+91${digits}`,
    masked: `+91******${digits.slice(-4)}`,
  };
}

function hashPhone(digits) {
  const secret = process.env.PHONE_HASH_SECRET || "logikchain-phone-lookup-v1";
  return crypto.createHmac("sha256", secret).update(digits).digest("hex");
}

function nowIso() {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

async function main() {
  loadEnvFile(join(root, "microservices", ".env.development"));
  const args = parseArgs(process.argv.slice(2));

  if (!args.phone) {
    console.error("Usage: node devops/scripts/ops/create-support-user.mjs --phone <10-digit-or-+91...> [--name \"Support Operator\"] [--project logikchain-com]");
    process.exit(1);
  }

  const { digits, e164, masked } = normalizeIndianPhone(args.phone);
  const displayName = String(args.name || `Support Operator ${digits.slice(-4)}`).trim();
  const projectId =
    String(args.project || "") ||
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GCLOUD_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    "logikchain-com";

  if (!admin.apps.length) {
    admin.initializeApp({ projectId });
  }

  const auth = admin.auth();
  const db = admin.firestore();
  const phoneHash = hashPhone(digits);

  // 1. Resolve or create Firebase Auth user with an opaque random UID
  let authUser;
  let createdAuth = false;
  try {
    authUser = await auth.getUserByPhoneNumber(e164);
  } catch (err) {
    if (err?.code !== "auth/user-not-found") throw err;
    authUser = await auth.createUser({
      phoneNumber: e164,
      displayName,
    });
    createdAuth = true;
  }

  const uid = authUser.uid;

  // 2. Set Firebase Auth Custom Claims for support role
  await auth.setCustomUserClaims(uid, {
    role: "support",
    status: "active",
    isAdmin: true,
  });

  // 3. Remove any stale duplicate UserProfiles docs matching this phone (e.g., legacy IDs)
  const existingProfiles = await db.collection("UserProfiles").get();
  const batch = db.batch();
  for (const doc of existingProfiles.docs) {
    if (doc.id === uid) continue;
    const data = doc.data();
    const docDigits = String(data.phone_number || "").replace(/\D/g, "").slice(-10);
    if (data.phone_hash === phoneHash || (docDigits && docDigits === digits)) {
      batch.delete(doc.ref);
      batch.delete(db.collection("UserPii").doc(doc.id));
    }
  }

  // 4. Write privacy-compliant UserProfiles/{uid} (no raw phone number) & UserPii/{uid}
  const ts = nowIso();
  batch.set(
    db.collection("UserProfiles").doc(uid),
    {
      user_id: uid,
      phone_number: null,
      phone_hash: phoneHash,
      phone_masked: masked,
      display_name: displayName,
      role: "support",
      status: "active",
      official_client: "pwa",
      village_id: "vil_ongole_01",
      locale: "en",
      created_at: ts,
      updated_at: ts,
    },
    { merge: true },
  );

  batch.set(
    db.collection("UserPii").doc(uid),
    {
      user_id: uid,
      phone_number: e164,
      updated_at: ts,
    },
    { merge: true },
  );

  await batch.commit();

  console.log(
    JSON.stringify(
      {
        status: "ok",
        projectId,
        uid,
        createdAuth,
        role: "support",
        phoneMasked: masked,
        collectionsUpdated: ["UserProfiles", "UserPii"],
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error("[create-support-user] Failed:", err?.message || err);
  process.exit(1);
});
