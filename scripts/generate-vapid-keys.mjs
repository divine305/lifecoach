import { generateKeyPairSync, randomBytes } from 'node:crypto'

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const publicJwk = publicKey.export({ format: 'jwk' })
const privateJwk = privateKey.export({ format: 'jwk' })
const base64Url = (value) => Buffer.from(value, 'base64url').toString('base64url')
const publicKeyBytes = Buffer.concat([
  Buffer.from([4]),
  Buffer.from(base64Url(publicJwk.x), 'base64url'),
  Buffer.from(base64Url(publicJwk.y), 'base64url'),
])

console.log(`VITE_WEB_PUSH_PUBLIC_KEY=${publicKeyBytes.toString('base64url')}`)
console.log(`VAPID_PUBLIC_KEY=${publicKeyBytes.toString('base64url')}`)
console.log(`VAPID_PRIVATE_KEY=${privateJwk.d}`)
console.log(`PUSH_CRON_SECRET=${randomBytes(32).toString('base64url')}`)
console.log('Set VAPID_SUBJECT to mailto:<your-email> or https://<your-site-origin>.')
