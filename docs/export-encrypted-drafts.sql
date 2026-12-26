-- Run in the Supabase SQL Editor with an authorized operator account.
-- Export the single result cell to a protected file outside the repository.
-- Contains encrypted drafts and metadata. Never paste results into logs or chat.
select jsonb_build_object(
 'drafts',coalesce((select jsonb_agg(to_jsonb(t)) from draft_internal.drafts t),'[]'::jsonb),
 'revisions',coalesce((select jsonb_agg(to_jsonb(t)) from draft_internal.revisions t),'[]'::jsonb),
 'operations',coalesce((select jsonb_agg(to_jsonb(t)) from draft_internal.operations t),'[]'::jsonb),
 'correction_backups',coalesce((select jsonb_agg(to_jsonb(t)) from draft_internal.correction_backups t),'[]'::jsonb),
 'key_checks',coalesce((select jsonb_agg(to_jsonb(t)) from draft_internal.key_checks t),'[]'::jsonb)
) as encrypted_export;
