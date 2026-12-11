import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import admin from '../microservices/node_modules/firebase-admin/lib/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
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

loadEnvFile(join(root, 'microservices', '.env.development'));

const projectId =
  process.env.FIREBASE_PROJECT_ID ||
  process.env.GCLOUD_PROJECT ||
  process.env.GOOGLE_CLOUD_PROJECT ||
  'logikchain-com';

if (!admin.apps.length) {
  admin.initializeApp({ projectId });
}

const db = admin.firestore();

async function seedFirebase() {
  console.log(`[seed-firebase] Loading seed/Logikchain_Seed_Data.md into Firestore project "${projectId}" (no user accounts)...`);
  const seedText = readFileSync(join(root, 'seed', 'Logikchain_Seed_Data.md'), 'utf8')
    .replace(/^# Content type: JSON\s*/, '');
  const data = JSON.parse(seedText);

  const writes = [];
  const queueSet = (collectionName, docId, payload) => {
    writes.push({ ref: db.collection(collectionName).doc(String(docId)), payload });
  };

  for (const c of data.countries || []) {
    queueSet('Countries', c.id, c);
  }
  for (const s of data.states || []) {
    queueSet('States', s.id, s);
  }
  for (const d of data.districts || []) {
    queueSet('Districts', d.id, d);
  }
  for (const h of data.hubs || []) {
    const { villages, ...hubData } = h;
    queueSet('Hubs', h.id, hubData);
    for (const v of villages || []) {
      queueSet('Villages', v.id, {
        ...v,
        hub_id: v.hubId || h.id,
        district: v.district || 'Prakasam',
        state: v.state || 'Andhra Pradesh',
      });
    }
  }
  for (const r of data.routes || []) {
    queueSet('Routes', r.id, r);
  }
  for (const p of data.subscriptionPlans || []) {
    queueSet('SubscriptionPlans', p.id, p);
  }
  for (const t of data.planTariffs || []) {
    queueSet('PlanTariffs', t.id, t);
  }
  for (const o of data.subscriptionOffers || []) {
    queueSet('SubscriptionOffers', o.id, o);
  }
  for (const c of data.offerDiscountCodes || []) {
    queueSet('OfferDiscountCodes', c.id, c);
  }
  for (const sub of data.platformSubscriptions || []) {
    queueSet('PlatformSubscriptions', sub.id, sub);
  }

  // Commit in batches of 400 (Firestore batch limit is 500)
  let committed = 0;
  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch();
    const chunk = writes.slice(i, i + 400);
    for (const { ref, payload } of chunk) {
      batch.set(ref, payload, { merge: true });
    }
    await batch.commit();
    committed += chunk.length;
  }

  console.log(`[seed-firebase] Committed ${committed} seed documents to Firestore (${projectId}).`);
}

seedFirebase().catch((err) => {
  console.error('[seed-firebase] Seeding failed:', err);
  process.exit(1);
});
