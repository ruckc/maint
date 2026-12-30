// Generates an ES256 (P-256) key pair as JWKs: the private key on stdout, the public key on stderr.
// Maint uses one for signing in to auth.ruck.io (OIDC_PRIVATE_KEY) and one for push notifications
// (VAPID_PRIVATE_KEY). The deploy workflow runs this when the Worker secret is missing:
//
//   node scripts/keygen.mjs | npx wrangler secret put OIDC_PRIVATE_KEY --name maint
//
// A private key must only ever exist as the Worker secret: never commit it or paste it into a chat.
import { createHash, generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pub = publicKey.export({ format: 'jwk' });
// RFC 7638 thumbprint as the key id, so a rotated key gets a new id by construction.
const kid = createHash('sha256')
	.update(JSON.stringify({ crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y }))
	.digest('base64url');

process.stdout.write(
	JSON.stringify({ ...privateKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' }) + '\n'
);
console.error('Public JWK (safe to share):');
console.error(JSON.stringify({ ...pub, kid, alg: 'ES256', use: 'sig' }));
