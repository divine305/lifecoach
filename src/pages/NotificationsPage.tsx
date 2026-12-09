import { useCallback, useEffect, useState } from 'react'
import { RecordWorkspace } from '../components/RecordWorkspace'
import { useOwnedRows } from '../lib/ownedRows'
import { supabase } from '../lib/supabase'

const webPushPublicKey = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY?.trim() ?? ''

function notificationRoute(actionUrl: string | null) {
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
  ])
  return actionUrl && allowedRoutes.has(actionUrl) ? actionUrl : undefined
}

function toDateTimeLocal(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

function pushIsSupported() {
  return typeof Notification !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
}

function decodeBase64Url(value: string) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
  const bytes = new Uint8Array(decoded.length)
  for (let index = 0; index < decoded.length; index += 1) bytes[index] = decoded.charCodeAt(index)
  return bytes
}

function encodeBase64Url(value: ArrayBuffer) {
  const bytes = new Uint8Array(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function messageFromError(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message
  }
  return 'Push notifications could not be configured.'
}

export function NotificationsPage() {
  const [notificationPermission, setNotificationPermission] = useState(
    pushIsSupported() ? Notification.permission : 'unsupported',
  )
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushChecking, setPushChecking] = useState(pushIsSupported())
  const [pushBusy, setPushBusy] = useState(false)
  const [pushError, setPushError] = useState<string | null>(null)

  const loadNotifications = useCallback(async (userId: string) => {
    if (!supabase) throw new Error('Supabase is not configured.')
    const { data, error } = await supabase.from('notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false })
    if (error) throw error
    return data ?? []
  }, [])
  const { rows, userId, loading, error, updateRows, retry } = useOwnedRows(loadNotifications)

  useEffect(() => {
    if (!pushIsSupported()) return
    let active = true
    void navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        if (!active) return
        setPushEnabled(Boolean(subscription))
        setNotificationPermission(Notification.permission)
        setPushChecking(false)
      })
      .catch((error: unknown) => {
        if (!active) return
        setPushError(messageFromError(error))
        setPushChecking(false)
      })
    return () => { active = false }
  }, [])

  const enablePushNotifications = async () => {
    setPushBusy(true)
    setPushError(null)
    try {
      if (!userId || !supabase) throw new Error('Sign in to enable push notifications.')
      if (!pushIsSupported()) throw new Error('This browser does not support web push notifications.')
      if (!webPushPublicKey) throw new Error('Push notifications are not configured for this site yet.')

      const permission = await Notification.requestPermission()
      setNotificationPermission(permission)
      if (permission !== 'granted') throw new Error('Allow notifications in your browser settings to receive reminders.')

      const registration = await navigator.serviceWorker.ready
      let subscription = await registration.pushManager.getSubscription()
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeBase64Url(webPushPublicKey),
        })
      }

      const p256dh = subscription.getKey('p256dh')
      const auth = subscription.getKey('auth')
      if (!p256dh || !auth) throw new Error('The browser did not provide the required push encryption keys.')
      const { error } = await supabase.functions.invoke('manage-push-subscription', {
        body: {
          action: 'subscribe',
          endpoint: subscription.endpoint,
          keys: { p256dh: encodeBase64Url(p256dh), auth: encodeBase64Url(auth) },
        },
      })
      if (error) throw error
      setPushEnabled(true)
    } catch (error: unknown) {
      setPushError(messageFromError(error))
    } finally {
      setPushBusy(false)
    }
  }

  const disablePushNotifications = async () => {
    setPushBusy(true)
    setPushError(null)
    try {
      if (!userId || !supabase) throw new Error('Sign in to manage push notifications.')
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      if (subscription) {
        const { error } = await supabase.functions.invoke('manage-push-subscription', {
          body: { action: 'unsubscribe', endpoint: subscription.endpoint },
        })
        if (error) throw error
        await subscription.unsubscribe()
      }
      setPushEnabled(false)
    } catch (error: unknown) {
      setPushError(messageFromError(error))
    } finally {
      setPushBusy(false)
    }
  }

  const saveReminder = async (id: string | null, values: Record<string, string>) => {
    if (!supabase || !userId) throw new Error('Sign in to save reminders.')
    const reminder = {
      title: values.title.trim(),
      body: values.body.trim(),
      notification_type: values.notification_type.trim() || 'general',
      action_url: null,
      read_at: null,
      remind_at: values.remind_at ? new Date(values.remind_at).toISOString() : null,
      delivered_at: null,
      push_claimed_at: null,
    }
    if (id) {
      const current = rows.find((row) => row.id === id)
      const { data, error } = await supabase.from('notifications').update({
        ...reminder,
        read_at: current?.read_at ?? null,
      }).eq('id', id).eq('user_id', userId).select('*').single()
      if (error) throw error
      updateRows((currentRows) => currentRows.map((row) => row.id === id ? data : row))
    } else {
      const { data, error } = await supabase.from('notifications').insert({ ...reminder, user_id: userId }).select('*').single()
      if (error) throw error
      updateRows((currentRows) => [data, ...currentRows])
    }
  }

  const setRead = async (id: string, isRead: boolean) => {
    if (!supabase || !userId) throw new Error('Sign in to update reminders.')
    const { data, error } = await supabase.from('notifications').update({ read_at: isRead ? new Date().toISOString() : null })
      .eq('id', id).eq('user_id', userId).select('*').single()
    if (error) throw error
    updateRows((currentRows) => currentRows.map((row) => row.id === id ? data : row))
  }

  const deleteReminder = async (id: string) => {
    if (!supabase || !userId) throw new Error('Sign in to delete reminders.')
    const { error } = await supabase.from('notifications').delete().eq('id', id).eq('user_id', userId)
    if (error) throw error
    updateRows((currentRows) => currentRows.filter((row) => row.id !== id))
  }

  return (
    <RecordWorkspace
      title="Reminders"
      description="Create private reminders with an optional time and get push notifications, even when LifeOS is closed."
      fields={[
        { name: 'title', label: 'Reminder', type: 'text', required: true },
        { name: 'notification_type', label: 'Category', type: 'text', placeholder: 'General, study, finance…' },
        { name: 'body', label: 'Details', type: 'textarea' },
        { name: 'remind_at', label: 'Remind me at', type: 'datetime-local' },
      ]}
      records={rows.map((reminder) => ({
        id: reminder.id,
        title: reminder.title,
        fields: {
          title: reminder.title,
          notification_type: reminder.notification_type,
          body: reminder.body,
          remind_at: toDateTimeLocal(reminder.remind_at),
        },
        subtitle: reminder.remind_at
          ? `${reminder.notification_type} · Due ${new Date(reminder.remind_at).toLocaleString()}${reminder.delivered_at ? ' · Delivered' : ''}`
          : `${reminder.notification_type} · ${new Date(reminder.created_at).toLocaleString()}`,
        detail: reminder.body || undefined,
        status: reminder.read_at ? 'Read' : 'Unread',
        href: notificationRoute(reminder.action_url),
        checked: Boolean(reminder.read_at),
        toggleLabel: { completed: 'Mark unread', incomplete: 'Mark read' },
      }))}
      loading={loading}
      error={error}
      emptyMessage="No reminders yet. Add one to keep a note in your inbox."
      submitLabel="Add reminder"
      onCreate={(values) => saveReminder(null, values)}
      onUpdate={(id, values) => saveReminder(id, values)}
      onDelete={deleteReminder}
      onToggle={(id, read) => setRead(id, read)}
      onRetry={retry}
    >
      <section className="panel settings-panel">
        <div className="panel-heading"><div><h2>Push notifications</h2><p>Enable this device to receive scheduled reminders, including when LifeOS is closed.</p></div></div>
        {pushChecking && <p className="workspace-state" role="status">Checking this device…</p>}
        {!pushChecking && notificationPermission === 'unsupported' && <p className="workspace-state">This browser does not support push notifications. On iPhone or iPad, add LifeOS to your Home Screen and open the installed app to enable push.</p>}
        {!webPushPublicKey && <p className="workspace-error" role="alert">Push notifications are not configured for this site yet.</p>}
        {notificationPermission === 'denied' && <p className="workspace-error" role="alert">Notifications are blocked by your browser. Change this site’s notification permission in browser settings.</p>}
        {pushEnabled && <p className="workspace-success" role="status">This device is subscribed to LifeOS push reminders.</p>}
        {pushError && <p className="workspace-error" role="alert">{pushError}</p>}
        <div className="settings-actions">
          {pushEnabled
            ? <button type="button" className="button button-primary" onClick={() => void disablePushNotifications()} disabled={pushBusy || pushChecking}>{pushBusy ? 'Updating…' : 'Disable on this device'}</button>
            : <button type="button" className="button button-primary" onClick={() => void enablePushNotifications()} disabled={pushBusy || pushChecking || !webPushPublicKey || notificationPermission === 'unsupported' || notificationPermission === 'denied'}>{pushBusy ? 'Enabling…' : 'Enable on this device'}</button>}
        </div>
      </section>
    </RecordWorkspace>
  )
}
