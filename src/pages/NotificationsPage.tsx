import { useCallback, useEffect, useState } from 'react'
import { RecordWorkspace } from '../components/RecordWorkspace'
import { useOwnedRows } from '../lib/ownedRows'
import { supabase } from '../lib/supabase'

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

export function NotificationsPage() {
  const [notificationPermission, setNotificationPermission] = useState(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  )

  const loadNotifications = useCallback(async (userId: string) => {
    if (!supabase) throw new Error('Supabase is not configured.')
    const { data, error } = await supabase.from('notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false })
    if (error) throw error
    return data ?? []
  }, [])
  const { rows, userId, loading, error, updateRows, retry } = useOwnedRows(loadNotifications)

  useEffect(() => {
    if (!rows.length || typeof Notification === 'undefined' || Notification.permission !== 'granted') return

    const deliverDueReminders = async () => {
      const now = Date.now()
      const due = rows.filter((reminder) =>
        reminder.remind_at
        && !reminder.delivered_at
        && !reminder.read_at
        && new Date(reminder.remind_at).getTime() <= now,
      )

      for (const reminder of due) {
        const notification = new Notification(reminder.title, {
          body: reminder.body || 'Your LifeOS reminder is due.',
          tag: `lifeos-${reminder.id}`,
          data: { actionUrl: notificationRoute(reminder.action_url) ?? '/notifications' },
        })
        notification.onclick = () => {
          window.focus()
          const actionUrl = notificationRoute(reminder.action_url) ?? '/notifications'
          window.location.assign(actionUrl)
        }

        if (!supabase || !userId) continue
        const { data, error: updateError } = await supabase
          .from('notifications')
          .update({ delivered_at: new Date().toISOString() })
          .eq('id', reminder.id)
          .eq('user_id', userId)
          .select('*')
          .single()
        if (!updateError && data) {
          updateRows((currentRows) => currentRows.map((row) => row.id === reminder.id ? data : row))
        }
      }
    }

    void deliverDueReminders()
    const interval = window.setInterval(() => void deliverDueReminders(), 30_000)
    return () => window.clearInterval(interval)
  }, [rows, updateRows, userId])

  const enableBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') {
      setNotificationPermission('unsupported')
      return
    }
    const permission = await Notification.requestPermission()
    setNotificationPermission(permission)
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
    description="Create private reminders with an optional time. Browser notifications are delivered while LifeOS is open."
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
      {typeof Notification !== 'undefined' && notificationPermission !== 'granted' && (
        <section className="panel settings-panel">
          <div className="panel-heading"><div><h2>Browser notifications</h2><p>Allow this browser to show reminders at their scheduled time.</p></div></div>
          <div className="settings-actions">
            <button type="button" className="button button-primary" onClick={() => void enableBrowserNotifications()} disabled={notificationPermission === 'denied'}>
              {notificationPermission === 'denied' ? 'Notifications blocked in browser' : 'Enable browser notifications'}
            </button>
          </div>
        </section>
      )}
      {notificationPermission === 'unsupported' && (
        <section className="panel settings-panel">
          <p className="workspace-state">This browser does not support desktop notifications. Reminders will remain available in your inbox.</p>
        </section>
      )}
    </RecordWorkspace>
  )
}
