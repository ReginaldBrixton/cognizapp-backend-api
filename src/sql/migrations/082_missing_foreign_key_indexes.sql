-- Add missing indexes on foreign-key columns used in hot lookup paths.
-- Verified against src/sql/migrations 001-081: these FK columns have no index
-- whose first column is the FK, no UNIQUE constraint, and no PK coverage.
--
-- Each index is created inside its own exception-handling block: in the Vercel
-- serverless fallback path only a subset of migrations run inline, so a table
-- may not exist yet on a fresh database. Skipping a missing table keeps the
-- remaining indexes (and cold start) intact; the index is created on a later
-- boot once the table exists.

DO $$
DECLARE
  stmts text[] := ARRAY[
    -- Support desk: lookups of orders/quotes/deliveries/previews by request
    'CREATE INDEX IF NOT EXISTS idx_support_orders_request ON app.support_orders(request_id)',
    'CREATE INDEX IF NOT EXISTS idx_support_orders_quote ON app.support_orders(quote_id)',
    'CREATE INDEX IF NOT EXISTS idx_support_quotes_request ON app.support_quotes(request_id)',
    'CREATE INDEX IF NOT EXISTS idx_support_requests_client ON app.support_requests(client_id)',
    'CREATE INDEX IF NOT EXISTS idx_support_wallet_transactions_request ON app.support_wallet_transactions(request_id)',
    'CREATE INDEX IF NOT EXISTS idx_support_deliveries_file ON app.support_deliveries(file_id)',
    'CREATE INDEX IF NOT EXISTS idx_support_preview_assets_file ON app.support_preview_assets(file_id)',
    'CREATE INDEX IF NOT EXISTS idx_support_preview_pages_file ON app.support_preview_pages(file_id)',
    'CREATE INDEX IF NOT EXISTS idx_milestone_file_events_file ON app.milestone_file_events(file_id)',
    -- Referrals: payout and commission lookups by user/request
    'CREATE INDEX IF NOT EXISTS idx_referral_payouts_user ON app.referral_payouts(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_referral_payouts_profile ON app.referral_payouts(payout_profile_id)',
    'CREATE INDEX IF NOT EXISTS idx_referral_commissions_referred_user ON app.referral_commissions(referred_user_id)',
    'CREATE INDEX IF NOT EXISTS idx_referral_commissions_relationship ON app.referral_commissions(relationship_id)',
    'CREATE INDEX IF NOT EXISTS idx_referral_commissions_request ON app.referral_commissions(request_id)',
    -- Project entities: lookups of tasks by linked document/note/slide
    'CREATE INDEX IF NOT EXISTS idx_pt_document ON app.project_tasks(document_id) WHERE deleted_at IS NULL',
    'CREATE INDEX IF NOT EXISTS idx_pt_note ON app.project_tasks(note_id) WHERE deleted_at IS NULL',
    'CREATE INDEX IF NOT EXISTS idx_pt_slide ON app.project_tasks(slide_id) WHERE deleted_at IS NULL',
    -- Document tree traversal
    'CREATE INDEX IF NOT EXISTS idx_documents_parent ON app.documents(parent_id)',
    'CREATE INDEX IF NOT EXISTS idx_pd_parent ON app.project_documents(parent_id) WHERE deleted_at IS NULL',
    -- Billing reconciliation
    'CREATE INDEX IF NOT EXISTS idx_paystack_transactions_support_payment ON app.paystack_transactions(support_payment_id)',
    'CREATE INDEX IF NOT EXISTS idx_paystack_transactions_plan ON app.paystack_transactions(plan_id)',
    -- Notifications by actor (admin/system fan-in queries)
    'CREATE INDEX IF NOT EXISTS idx_notifications_actor ON auth.notifications(actor_id)'
  ];
  stmt text;
BEGIN
  FOREACH stmt IN ARRAY stmts LOOP
    BEGIN
      EXECUTE stmt;
    EXCEPTION WHEN undefined_table OR undefined_column THEN
      RAISE NOTICE 'skipping index for missing table/column: %', stmt;
    END;
  END LOOP;
END $$;
