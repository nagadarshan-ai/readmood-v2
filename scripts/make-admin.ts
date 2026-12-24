/**
 * Gives an account an admin role (Firebase custom claim). Run locally, once, to
 * create the first owner; after that owners add or remove admins from /admin.
 *
 *   npm run make-admin -- you@example.com                 # owner (default)
 *   npm run make-admin -- someone@example.com --role admin
 *   npm run make-admin -- someone@example.com --remove
 *   add --emulator to target the local Auth/Firestore emulators
 *
 * Needs FIREBASE_SERVICE_ACCOUNT (and FIRESTORE_DATABASE_ID) in .env or
 * .env.local. The account must already exist and should have a verified email.
 * The person must sign out and back in (or wait up to an hour) to pick up the role.
 */
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });
dotenv.config();

const args = process.argv.slice(2);
const email = args.find((a) => !a.startsWith('--'));
const roleIdx = args.indexOf('--role');
const role = args.includes('--remove') ? null : roleIdx >= 0 ? args[roleIdx + 1] : 'owner';

if (!email || !email.includes('@') || (role !== null && role !== 'owner' && role !== 'admin')) {
  console.error('Usage: npm run make-admin -- <email> [--role owner|admin] [--remove] [--emulator]');
  process.exit(1);
}

if (args.includes('--emulator')) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9199';
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8181';
  process.env.FIREBASE_PROJECT_ID ||= 'demo-readmood';
  process.env.FIRESTORE_DATABASE_ID ||= '(default)';
}

const { getAdminAuthClient, getAdminFirestore } = await import('../server/firebaseAdmin.ts');
const { setRole } = await import('../server/admin/roles.ts');
const { appendAudit } = await import('../server/admin/audit.ts');

const auth = await getAdminAuthClient();
const db = await getAdminFirestore();
if (!db) {
  console.error('FIREBASE_SERVICE_ACCOUNT is missing or invalid. Put the service-account JSON in .env.local.');
  process.exit(1);
}

let user;
try {
  user = await auth.getUserByEmail(email);
} catch {
  console.error(`No account uses ${email}. Sign up in the app first, verify the email, then run this again.`);
  process.exit(1);
}

await setRole(auth, db, user.uid, role as 'owner' | 'admin' | null, 'scripts/make-admin');
await appendAudit(db, { uid: 'script:make-admin', email: null }, role ? 'role_grant' : 'role_remove', null, role ?? 'removed');

console.log(role ? `✓ ${email} is now ${role}.` : `✓ ${email} no longer has an admin role (sessions revoked).`);
if (!user.emailVerified) console.warn('! This email is not verified yet. The dashboard stays closed until it is.');
console.log('  Sign out and back in, then open /admin.');
process.exit(0);
