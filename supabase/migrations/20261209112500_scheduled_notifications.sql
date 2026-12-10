alter table public.notifications
  add column if not exists remind_at timestamptz,
  add column if not exists delivered_at timestamptz;

create index if not exists notifications_user_reminder_due_idx
  on public.notifications (user_id, remind_at)
  where remind_at is not null and delivered_at is null;
