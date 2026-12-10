import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsMethods = 'POST, OPTIONS'
const corsHeaders = 'authorization, apikey, content-type, x-client-info'
const allowedPushHosts = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
])

function allowedOrigins() {
  return (Deno.env.get('LIFEOS_ALLOWED_ORIGINS') ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
}

function responseHeaders(origin: string) {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' })
  if (allowedOrigins().includes(origin)) {
    headers.set('access-control-allow-origin', origin)
    headers.set('access-control-allow-headers', corsHeaders)
    headers.set('access-control-allow-methods', corsMethods)
    headers.set('vary', 'Origin')
  }
  return headers
}

function jsonResponse(status: number, body: Record<string, unknown>, origin: string) {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders(origin) })
}

function validEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false
  try {
    const endpoint = new URL(value)
    return endpoint.protocol === 'https:'
      && !endpoint.username
      && !endpoint.password
      && (allowedPushHosts.has(endpoint.hostname) || endpoint.hostname.endsWith('.notify.windows.com'))
  } catch (error) {
    if (error instanceof TypeError) return false
    throw error
  }
}

function validKey(value: unknown, minimum: number, maximum: number): value is string {
  return typeof value === 'string'
    && value.length >= minimum
    && value.length <= maximum
    && /^[A-Za-z0-9_-]+$/.test(value)
}

Deno.serve(async (request) => {
  const origin = request.headers.get('origin') ?? ''
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: responseHeaders(origin) })
  if (request.method !== 'POST') return jsonResponse(405, { error: 'Use POST to manage push notifications.' }, origin)

  const authorization = request.headers.get('authorization') ?? ''
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1]
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!accessToken || !supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse(401, { error: 'Sign in to manage push notifications.' }, origin)
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: authData, error: authError } = await userClient.auth.getUser(accessToken)
  if (authError || !authData.user) {
    return jsonResponse(401, { error: 'Your session is invalid. Sign in again.' }, origin)
  }

  let payload: Record<string, unknown>
  try {
    const value: unknown = await request.json()
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return jsonResponse(400, { error: 'Request body must be an object.' }, origin)
    }
    payload = value as Record<string, unknown>
  } catch (error) {
    if (error instanceof SyntaxError) {
      return jsonResponse(400, { error: 'Request body must be valid JSON.' }, origin)
    }
    throw error
  }

  if (!validEndpoint(payload.endpoint)) {
    return jsonResponse(400, { error: 'The browser supplied an unsupported push endpoint.' }, origin)
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  if (payload.action === 'unsubscribe') {
    const { error } = await admin.from('push_subscriptions').delete()
      .eq('endpoint', payload.endpoint)
      .eq('user_id', authData.user.id)
    if (error) return jsonResponse(500, { error: 'Could not remove this device subscription.' }, origin)
    return jsonResponse(200, { ok: true }, origin)
  }

  if (payload.action !== 'subscribe' || !payload.keys || typeof payload.keys !== 'object') {
    return jsonResponse(400, { error: 'A valid subscribe or unsubscribe action is required.' }, origin)
  }

  const keys = payload.keys as Record<string, unknown>
  if (!validKey(keys.p256dh, 40, 200) || !validKey(keys.auth, 16, 100)) {
    return jsonResponse(400, { error: 'The browser supplied invalid push encryption keys.' }, origin)
  }

  const { error } = await admin.from('push_subscriptions').upsert({
    user_id: authData.user.id,
    endpoint: payload.endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
  }, { onConflict: 'endpoint' })
  if (error) return jsonResponse(500, { error: 'Could not save this device subscription.' }, origin)
  return jsonResponse(200, { ok: true }, origin)
})
