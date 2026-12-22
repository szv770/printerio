-- Uploads move to the print server's own disk in resumable chunks (owner, 2026-12-17): the default largest file goes from
-- 50 MiB to 100 MiB. Organizations still on the old default move with it; one an admin changed keeps its own value.
-- The limit is now editable in Admin > Settings > Printing (1 to 200 MB; app/admin/settings/actions.ts).
alter table organization_settings alter column max_upload_size_bytes set default 104857600;

update organization_settings set max_upload_size_bytes = 104857600 where max_upload_size_bytes = 52428800;
