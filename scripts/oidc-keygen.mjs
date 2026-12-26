// Generates the ES256 key pair Maint uses to authenticate to auth.ruck.io (private_key_jwt).
//
//   node scripts/oidc-keygen.mjs > oidc-private.jwk      # public JWK is printed to stderr
//   npx wrangler secret put OIDC_PRIVATE_KEY --name maint < oidc-private.jwk
//   rm oidc-private.jwk
//
// Register the PUBLIC JWK with auth.ruck.io for the client external/maint. The private key must
// only ever exist as the Worker secret: never commit it or paste it into a chat.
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
console.error('Public JWK (safe to share; register it with auth.ruck.io):');
console.error(JSON.stringify({ ...pub, kid, alg: 'ES256', use: 'sig' }));
