import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

type DueReminder = {
  id: string
  user_id: string
  title: string
  body: string
  action_url: string | null
}

type PushSubscription = {
  endpoint: string
  p256dh: string
  auth: string
}

const allowedRoutes = new Set([
  '/dashboard',
  '/planner',
  '/calendar',
  '/academics/assignments',
  '/academics/exams',
  '/habits',
  '/goals',
  '/finance/budgets',
  '/review',
  '/notifications',
])

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function secureEquals(left: string, right: string) {
  const encoder = new TextEncoder()
  const leftBytes = encoder.encode(left)
  const rightBytes = encoder.encode(right)
  if (leftBytes.length !== rightBytes.length) return false

  let difference = 0
  for (let index = 0; index < leftBytes.length; index += 1) {
    difference |= leftBytes[index] ^ rightBytes[index]
  }
  return difference === 0
}

function errorStatus(error: unknown) {
  if (!error || typeof error !== 'object' || !('statusCode' in error)) return null
  return typeof error.statusCode === 'number' ? error.statusCode : null
}

function messageFromError(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message
  }
  return 'Unexpected push delivery error.'
}

function notificationRoute(actionUrl: string | null) {
  return actionUrl && allowedRoutes.has(actionUrl) ? actionUrl : '/notifications'
}

async function releaseClaim(admin: ReturnType<typeof createClient>, reminderId: string) {
  const { error } = await admin.from('notifications').update({ push_claimed_at: null })
    .eq('id', reminderId)
    .is('delivered_at', null)
  if (error) throw new Error(`Could not release reminder claim: ${error.message}`)
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return jsonResponse(405, { error: 'Use POST to send due reminders.' })

  const expectedSecret = Deno.env.get('PUSH_CRON_SECRET')
  const providedSecret = request.headers.get('x-push-cron-secret') ?? ''
  if (!expectedSecret) return jsonResponse(503, { error: 'PUSH_CRON_SECRET is not configured.' })
  if (!secureEquals(providedSecret, expectedSecret)) return jsonResponse(401, { error: 'Unauthorized push request.' })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY')
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY')
  const vapidSubject = Deno.env.get('VAPID_SUBJECT')
  if (!supabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    return jsonResponse(503, { error: 'Push notification server configuration is incomplete.' })
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey)
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: dueReminders, error: claimError } = await admin.rpc('claim_due_push_notifications', { p_limit: 100 })
  if (claimError) return jsonResponse(500, { error: `Could not claim due reminders: ${claimError.message}` })

  let delivered = 0
  let failed = 0
  for (const reminder of (dueReminders ?? []) as DueReminder[]) {
    const { data: subscriptions, error: subscriptionError } = await admin
      .from('push_subscriptions')
      .select('endpoint,p256dh,auth')
      .eq('user_id', reminder.user_id)

    if (subscriptionError) {
      failed += 1
      console.error(`Could not load push subscriptions for reminder ${reminder.id}: ${subscriptionError.message}`)
      await releaseClaim(admin, reminder.id)
      continue
    }

    if (!subscriptions?.length) {
      await releaseClaim(admin, reminder.id)
      continue
    }

    let sent = false
    let transientFailure = false
    for (const subscription of subscriptions as PushSubscription[]) {
      const payload = JSON.stringify({
        title: reminder.title,
        body: reminder.body || 'Your LifeOS reminder is due.',
        tag: `lifeos-${reminder.id}`,
        actionUrl: notificationRoute(reminder.action_url),
      })

      try {
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        }, payload, { TTL: 86400 })
        sent = true
      } catch (error: unknown) {
        const status = errorStatus(error)
        if (status === 404 || status === 410) {
          const { error: deleteError } = await admin.from('push_subscriptions').delete()
            .eq('endpoint', subscription.endpoint)
            .eq('user_id', reminder.user_id)
          if (deleteError) {
            transientFailure = true
            console.error(`Could not remove an expired push subscription: ${deleteError.message}`)
          }
        } else {
          transientFailure = true
          console.error(`Push delivery failed for reminder ${reminder.id}: ${messageFromError(error)}`)
        }
      }
    }

    if (sent) {
      const { error: updateError } = await admin.from('notifications')
        .update({ delivered_at: new Date().toISOString(), push_claimed_at: null })
        .eq('id', reminder.id)
        .is('delivered_at', null)
      if (updateError) {
        failed += 1
        console.error(`Could not mark reminder ${reminder.id} as delivered: ${updateError.message}`)
      } else {
        delivered += 1
      }
    } else {
      await releaseClaim(admin, reminder.id)
      if (transientFailure) failed += 1
    }
  }

  if (failed) return jsonResponse(500, { error: 'Some reminders could not be delivered.', delivered, failed })
  return jsonResponse(200, { claimed: dueReminders?.length ?? 0, delivered })
})
