-- Complete foreign-key index coverage for high-value relational integrity paths.
-- Audit of 107 foreign keys found 15 FK columns without any supporting index
-- whose leading column matches the constraint. These indexes accelerate JOINs,
-- cascading deletes, and SET NULL referential checks as support/referral data grows.
-- CONCURRENTLY avoids write blocking. Each statement is executed individually by
-- the migration runner when CONCURRENTLY is present.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_role_permissions_permission
  ON app.role_permissions(permission);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_payments_proof_file
  ON app.support_payments(proof_file_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_preview_assets_source_file
  ON app.support_preview_assets(source_file_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_referral_reward_events_referral
  ON app.support_referral_reward_events(referral_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_referral_reward_events_request
  ON app.support_referral_reward_events(request_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_referrals_last_payment
  ON app.support_referrals(last_payment_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_referrals_referred_client
  ON app.support_referrals(referred_client_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_requests_discount_code
  ON app.support_requests(discount_code_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_requests_payment_proof_file
  ON app.support_requests(payment_proof_file_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_wallet_transactions_payment
  ON app.support_wallet_transactions(payment_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_wallet_transactions_referral
  ON app.support_wallet_transactions(referral_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_wallet_transactions_reward_event
  ON app.support_wallet_transactions(reward_event_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_document
  ON app.tasks(document_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_users_referred_by_user
  ON auth.users(referred_by_user_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_workspace_subscriptions_plan
  ON app.workspace_subscriptions(plan_id);
