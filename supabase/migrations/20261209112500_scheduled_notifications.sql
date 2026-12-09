alter table public.notifications
  add column remind_at timestamptz,
  add column delivered_at timestamptz;

create index notifications_user_reminder_due_idx
  on public.notifications (user_id, remind_at)
  where remind_at is not null and delivered_at is null;
