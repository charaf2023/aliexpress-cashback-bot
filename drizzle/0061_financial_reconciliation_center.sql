-- Phase 17: one canonical, metadata-only financial reconciliation queue.
-- Financial source rows are read but are never updated by this migration's functions.

-- Migration 0039 transferred the durable reconciliation tables to this
-- non-login owner. Reacquire its authority only for this transaction.
GRANT order_reconciliation_data_owner TO neondb_owner;

DROP VIEW IF EXISTS order_reconciliation_api.order_financial_reconciliation_audit_safe;
DROP VIEW IF EXISTS order_reconciliation_api.order_financial_reconciliation_reviews_safe;
DROP VIEW IF EXISTS order_reconciliation_api.order_financial_reconciliation_conflicts_safe;

ALTER TABLE order_reconciliation_api.order_financial_reconciliation_conflicts
  RENAME COLUMN conflict_type TO finding_code;
ALTER TABLE order_reconciliation_api.order_financial_reconciliation_conflicts
  RENAME COLUMN review_status TO status;

ALTER TABLE order_reconciliation_api.order_financial_reconciliation_conflicts
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_conflicts_conflict_type_check,
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_conflicts_cashback_state_check,
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_conflicts_review_status_check,
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_con_first_detection_source_check,
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_conf_first_detection_source_check,
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_conf_last_detection_source_check,
  DROP CONSTRAINT IF EXISTS order_financial_conflict_logical_unique;

ALTER TABLE order_reconciliation_api.order_financial_reconciliation_conflicts
  ALTER COLUMN claim_id DROP NOT NULL,
  ALTER COLUMN parent_order_id DROP NOT NULL,
  ALTER COLUMN sub_order_id DROP NOT NULL,
  ALTER COLUMN cashback_item_id DROP NOT NULL,
  ALTER COLUMN customer_id DROP NOT NULL,
  ALTER COLUMN provider_status DROP NOT NULL,
  ALTER COLUMN cashback_state DROP NOT NULL,
  ADD COLUMN category text,
  ADD COLUMN severity text,
  ADD COLUMN entity_type text,
  ADD COLUMN entity_reference text,
  ADD COLUMN fingerprint text,
  ADD COLUMN funding_batch_id integer REFERENCES public.funding_batches(id) ON DELETE RESTRICT,
  ADD COLUMN funding_mapping_id integer REFERENCES public.funding_batch_items(id) ON DELETE RESTRICT,
  ADD COLUMN withdrawal_request_id integer REFERENCES public.withdrawal_requests(id) ON DELETE RESTRICT,
  ADD COLUMN payout_allocation_id integer REFERENCES public.withdrawal_payout_allocations(id) ON DELETE RESTRICT,
  ADD COLUMN resolution_kind text,
  ADD COLUMN resolved_at timestamptz,
  ADD COLUMN expected_amount numeric,
  ADD COLUMN observed_amount numeric,
  ADD COLUMN difference_amount numeric,
  ADD COLUMN currency text,
  ADD COLUMN safe_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN explanation text,
  ADD COLUMN expected_invariant text,
  ADD COLUMN observed_state text,
  ADD COLUMN recommended_action text,
  ADD COLUMN conflict_type text GENERATED ALWAYS AS (finding_code) STORED,
  ADD COLUMN review_status text GENERATED ALWAYS AS (CASE status WHEN 'resolved' THEN 'resolved_external' ELSE status END) STORED;

UPDATE order_reconciliation_api.order_financial_reconciliation_conflicts SET
  category='provider_order', severity='critical', entity_type='cashback_item',
  entity_reference='cashback_item:'||cashback_item_id::text,
  fingerprint='provider:'||cashback_item_id::text||':'||finding_code,
  status=CASE status WHEN 'resolved_external' THEN 'resolved' ELSE status END,
  resolution_kind=CASE WHEN status='resolved_external' THEN 'external_verified' ELSE NULL END,
  resolved_at=resolved_external_at,
  expected_amount=committed_cashback_amount,
  observed_amount=provider_cashback_equivalent,
  difference_amount=CASE WHEN committed_currency IS NOT DISTINCT FROM provider_currency
    THEN provider_cashback_equivalent-committed_cashback_amount ELSE NULL END,
  currency=CASE WHEN committed_currency IS NOT DISTINCT FROM provider_currency THEN committed_currency ELSE NULL END,
  safe_metadata=jsonb_strip_nulls(jsonb_build_object('provider_status',provider_status,'cashback_state',cashback_state)),
  explanation='A current provider observation conflicts with financially committed cashback.',
  expected_invariant='Committed cashback remains immutable after the financial commitment boundary.',
  observed_state='The provider observation differs from the committed snapshot.',
  recommended_action='Review the provider evidence and related order; do not edit financial rows.';

ALTER TABLE order_reconciliation_api.order_financial_reconciliation_conflicts
  ALTER COLUMN category SET NOT NULL,
  ALTER COLUMN severity SET NOT NULL,
  ALTER COLUMN entity_type SET NOT NULL,
  ALTER COLUMN entity_reference SET NOT NULL,
  ALTER COLUMN fingerprint SET NOT NULL,
  ADD CONSTRAINT financial_reconciliation_finding_code_valid CHECK (finding_code ~ '^[a-z][a-z0-9_]{2,79}$'),
  ADD CONSTRAINT financial_reconciliation_category_valid CHECK (category IN ('provider_order','cashback_math','funding','withdrawal','split_payout','terminal_immutability')),
  ADD CONSTRAINT financial_reconciliation_severity_valid CHECK (severity IN ('critical','warning','info')),
  ADD CONSTRAINT financial_reconciliation_status_valid CHECK (status IN ('open','acknowledged','resolved')),
  ADD CONSTRAINT financial_reconciliation_first_source_valid CHECK (first_detection_source IN ('scheduled','manual_future','scheduled_invalid','manual_scan','provider_reconciliation','funding_transition','withdrawal_transition')),
  ADD CONSTRAINT financial_reconciliation_last_source_valid CHECK (last_detection_source IN ('scheduled','manual_future','scheduled_invalid','manual_scan','provider_reconciliation','funding_transition','withdrawal_transition')),
  ADD CONSTRAINT financial_reconciliation_resolution_valid CHECK (
    (status<>'resolved' AND resolution_kind IS NULL AND resolved_at IS NULL)
    OR (status='resolved' AND resolution_kind IN ('system_cleared','external_verified','false_positive') AND resolved_at IS NOT NULL)
  ),
  ADD CONSTRAINT financial_reconciliation_amounts_valid CHECK (
    (expected_amount IS NULL OR (expected_amount<>'NaN'::numeric AND expected_amount<'Infinity'::numeric AND expected_amount>'-Infinity'::numeric))
    AND (observed_amount IS NULL OR (observed_amount<>'NaN'::numeric AND observed_amount<'Infinity'::numeric AND observed_amount>'-Infinity'::numeric))
    AND (difference_amount IS NULL OR (difference_amount<>'NaN'::numeric AND difference_amount<'Infinity'::numeric AND difference_amount>'-Infinity'::numeric))
  ),
  ADD CONSTRAINT financial_reconciliation_metadata_safe CHECK (jsonb_typeof(safe_metadata)='object' AND octet_length(safe_metadata::text)<=4096),
  ADD CONSTRAINT financial_reconciliation_fingerprint_unique UNIQUE(fingerprint);

CREATE INDEX financial_reconciliation_queue_idx
  ON order_reconciliation_api.order_financial_reconciliation_conflicts(status,severity,first_detected_at,id);
CREATE INDEX financial_reconciliation_category_idx
  ON order_reconciliation_api.order_financial_reconciliation_conflicts(category,finding_code,last_observed_at,id);
CREATE INDEX financial_reconciliation_entity_idx
  ON order_reconciliation_api.order_financial_reconciliation_conflicts(entity_type,entity_reference,id);

ALTER TABLE order_reconciliation_api.order_financial_reconciliation_reviews
  RENAME COLUMN conflict_id TO finding_id;
ALTER TABLE order_reconciliation_api.order_financial_reconciliation_reviews
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_reviews_review_action_check,
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_reviews_previous_status_check,
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_reviews_resulting_status_check,
  DROP CONSTRAINT IF EXISTS order_financial_reconciliation_reviews_actor_role_check,
  ALTER COLUMN idempotency_id DROP NOT NULL,
  ADD COLUMN resolution_kind text,
  ADD COLUMN conflict_id bigint GENERATED ALWAYS AS (finding_id) STORED;
UPDATE order_reconciliation_api.order_financial_reconciliation_reviews SET
  review_action=CASE review_action WHEN 'resolve_external' THEN 'external_verified' ELSE review_action END,
  previous_status=CASE previous_status WHEN 'resolved_external' THEN 'resolved' ELSE previous_status END,
  resulting_status=CASE resulting_status WHEN 'resolved_external' THEN 'resolved' ELSE resulting_status END,
  resolution_kind=CASE WHEN review_action='resolve_external' THEN 'external_verified' ELSE NULL END;
ALTER TABLE order_reconciliation_api.order_financial_reconciliation_reviews
  ADD CONSTRAINT financial_reconciliation_review_action_valid CHECK (review_action IN ('acknowledge','external_verified','false_positive','system_cleared','reopened')),
  ADD CONSTRAINT financial_reconciliation_review_previous_valid CHECK (previous_status IN ('open','acknowledged','resolved')),
  ADD CONSTRAINT financial_reconciliation_review_result_valid CHECK (resulting_status IN ('open','acknowledged','resolved')),
  ADD CONSTRAINT financial_reconciliation_review_actor_valid CHECK (actor_role IN ('owner','finance','system')),
  ADD CONSTRAINT financial_reconciliation_review_resolution_valid CHECK (resolution_kind IS NULL OR resolution_kind IN ('system_cleared','external_verified','false_positive'));

-- One row per currently observable finding. This is the sole invariant definition
-- consumed by Treasury, the Admin queue, and the durable scanner.
CREATE VIEW order_reconciliation_api.financial_reconciliation_current_findings AS
WITH
effective_allocations AS (
  SELECT a.* FROM public.withdrawal_payout_allocations a
  WHERE NOT EXISTS (SELECT 1 FROM admin_actions_api.withdrawal_allocation_supersessions s WHERE s.original_allocation_id=a.id)
),
latest_events AS (
  SELECT DISTINCT ON (parent_order_id) parent_order_id,id,source,observed_at,outcome,warnings
  FROM order_reconciliation_api.order_reconciliation_events
  ORDER BY parent_order_id,observed_at DESC,id DESC
),
base AS (
  SELECT c.id claim_id,c.order_id parent_order_id,c.user_id customer_id,ci.id cashback_item_id,
    ci.sub_order_id,ci.state cashback_state,ci.customer_share_bps,ci.source_currency,
    ci.source_commission,ci.cashback_amount,ci.settled_at,ci.funded_at,ci.paid_at,
    ci.cancelled_at,ci.reversed_at,ao.order_id provider_parent_order_id,ao.order_status provider_status,
    ao.estimated_finished_commission provider_commission,ao.settled_currency provider_currency
  FROM public.cashback_claims c
  JOIN public.cashback_items ci ON ci.claim_id=c.id
  JOIN public.affiliate_orders ao ON ao.sub_order_id=ci.sub_order_id
), findings AS (
  SELECT CASE b.cashback_state WHEN 'reserved_for_withdrawal' THEN 'provider_reversal_after_reservation'
      WHEN 'paid' THEN 'provider_reversal_after_payment' ELSE 'provider_invalid_after_funding' END finding_code,
    'provider_order' category,'critical' severity,'cashback_item' entity_type,'cashback_item:'||b.cashback_item_id entity_reference,
    'provider:'||b.cashback_item_id||':'||CASE b.cashback_state WHEN 'reserved_for_withdrawal' THEN 'provider_reversal_after_reservation' WHEN 'paid' THEN 'provider_reversal_after_payment' ELSE 'provider_invalid_after_funding' END fingerprint,
    b.parent_order_id,b.sub_order_id,b.cashback_item_id,NULL::integer funding_batch_id,NULL::integer funding_mapping_id,
    NULL::integer withdrawal_request_id,NULL::integer payout_allocation_id,b.cashback_amount expected_amount,
    CASE WHEN b.provider_commission IS NULL THEN NULL ELSE b.provider_commission*b.customer_share_bps/10000 END observed_amount,
    CASE WHEN b.provider_currency IS NOT DISTINCT FROM b.source_currency AND b.provider_commission IS NOT NULL
      THEN b.provider_commission*b.customer_share_bps/10000-b.cashback_amount ELSE NULL END difference_amount,
    CASE WHEN b.provider_currency IS NOT DISTINCT FROM b.source_currency THEN b.source_currency END currency,
    'provider_reconciliation' detection_source,jsonb_build_object('cashback_state',b.cashback_state,'provider_status',b.provider_status) safe_metadata,
    'Provider invalidated cashback after financial commitment.' explanation,
    'Committed cashback is not rewritten by later provider invalidation.' expected_invariant,
    'The current provider status is Invalid.' observed_state,
    'Review provider evidence and the related order; do not edit committed cashback.' recommended_action
  FROM base b WHERE b.provider_status='Invalid' AND b.cashback_state IN ('available','reserved_for_withdrawal','paid')

  UNION ALL
  SELECT CASE WHEN b.provider_commission<b.source_commission THEN 'commission_reduced_after_funding' ELSE 'settlement_amount_changed_after_funding' END,
    'provider_order','critical','cashback_item','cashback_item:'||b.cashback_item_id,
    'provider:'||b.cashback_item_id||':'||CASE WHEN b.provider_commission<b.source_commission THEN 'commission_reduced_after_funding' ELSE 'settlement_amount_changed_after_funding' END,
    b.parent_order_id,b.sub_order_id,b.cashback_item_id,NULL,NULL,NULL,NULL,b.source_commission,b.provider_commission,
    b.provider_commission-b.source_commission,b.source_currency,'provider_reconciliation',jsonb_build_object('cashback_state',b.cashback_state),
    'Provider commission differs from the committed settlement snapshot.','Committed settlement commission remains immutable.',
    'Current provider commission differs from source_commission.','Review provider evidence and the immutable committed snapshot.'
  FROM base b WHERE b.cashback_state IN ('available','reserved_for_withdrawal','paid')
    AND b.source_commission IS NOT NULL AND b.provider_commission IS NOT NULL AND b.source_commission IS DISTINCT FROM b.provider_commission

  UNION ALL
  SELECT 'settlement_currency_changed_after_funding','provider_order','critical','cashback_item','cashback_item:'||b.cashback_item_id,
    'provider:'||b.cashback_item_id||':settlement_currency_changed_after_funding',b.parent_order_id,b.sub_order_id,b.cashback_item_id,
    NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'provider_reconciliation',jsonb_build_object('cashback_state',b.cashback_state),
    'Provider settlement currency differs from the committed currency.','Committed settlement currency remains immutable.',
    'Current provider currency differs from source_currency.','Review provider evidence; do not convert or rewrite historical amounts.'
  FROM base b WHERE b.cashback_state IN ('available','reserved_for_withdrawal','paid')
    AND b.source_currency IS NOT NULL AND b.provider_currency IS NOT NULL AND b.source_currency IS DISTINCT FROM b.provider_currency

  UNION ALL
  SELECT 'parent_sub_order_identity_mismatch','provider_order',CASE WHEN b.cashback_state IN ('available','reserved_for_withdrawal','paid') THEN 'critical' ELSE 'warning' END,
    'cashback_item','cashback_item:'||b.cashback_item_id,'identity:'||b.cashback_item_id||':parent',b.parent_order_id,b.sub_order_id,b.cashback_item_id,
    NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'canonical_scan',jsonb_build_object('cashback_state',b.cashback_state),
    'The provider sub-order is attached to a different parent order.','Claim and provider parent-order identity agree.',
    'affiliate_orders.order_id differs from cashback_claims.order_id.','Review the order identity; do not merge or transfer entitlement.'
  FROM base b WHERE b.provider_parent_order_id IS DISTINCT FROM b.parent_order_id

  UNION ALL
  SELECT 'tracking_or_country_identity_mismatch','provider_order','warning','parent_order','parent_order:'||e.parent_order_id,
    'event:'||e.parent_order_id||':tracking_country',e.parent_order_id,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,
    e.source,jsonb_build_object('event_outcome',e.outcome),'Latest provider reconciliation reports a tracking or country mismatch.',
    'Provider tracking and country match the expected Cashly context.','The latest reconciliation warning contains tracking_or_country_mismatch.',
    'Review the order identity and provider observation.'
  FROM latest_events e WHERE e.warnings ? 'tracking_or_country_mismatch'

  UNION ALL
  SELECT 'provider_observation_missing','provider_order','warning','claim','claim:'||c.id,'claim:'||c.id||':provider_missing',c.order_id,NULL,NULL,
    NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'canonical_scan',jsonb_build_object('claim_status',c.status),
    'Claim remains without a provider observation beyond its verification window.','A claimed order is observed or expires cleanly.',
    'No affiliate order exists for this claim after verification expiry.','Use the existing single-order recheck or review the claim.'
  FROM public.cashback_claims c WHERE c.status='awaiting_order' AND c.verification_expires_at<clock_timestamp()
    AND NOT EXISTS(SELECT 1 FROM public.affiliate_orders ao WHERE ao.order_id=c.order_id)

  UNION ALL
  SELECT 'missing_committed_snapshot_fields','cashback_math',CASE WHEN b.cashback_state IN ('available','reserved_for_withdrawal','paid') THEN 'critical' ELSE 'warning' END,
    'cashback_item','cashback_item:'||b.cashback_item_id,'cashback:'||b.cashback_item_id||':missing_snapshot',b.parent_order_id,b.sub_order_id,b.cashback_item_id,
    NULL,NULL,NULL,NULL,NULL,NULL,NULL,b.source_currency,'canonical_scan',jsonb_build_object('cashback_state',b.cashback_state),
    'A settled cashback item is missing required snapshot fields.','Settled items have currency, commission, cashback amount, and settled timestamp.',
    'One or more committed snapshot fields are null.','Review the original settlement event and immutable source evidence.'
  FROM base b WHERE b.cashback_state IN ('settled_waiting_withdrawal','available','reserved_for_withdrawal','paid')
    AND (b.source_currency IS NULL OR b.source_commission IS NULL OR b.cashback_amount IS NULL OR b.settled_at IS NULL)

  UNION ALL
  SELECT 'invalid_customer_share_snapshot','cashback_math','critical','cashback_item','cashback_item:'||b.cashback_item_id,
    'cashback:'||b.cashback_item_id||':invalid_share',b.parent_order_id,b.sub_order_id,b.cashback_item_id,NULL,NULL,NULL,NULL,
    NULL,b.customer_share_bps::numeric,NULL,b.source_currency,'canonical_scan',jsonb_build_object('cashback_state',b.cashback_state),
    'The historical customer share snapshot is outside its valid range.','customer_share_bps is between 0 and 10000.',
    'Stored customer_share_bps is invalid.','Escalate for evidence-preserving investigation.'
  FROM base b WHERE b.customer_share_bps<0 OR b.customer_share_bps>10000

  UNION ALL
  SELECT 'committed_cashback_formula_mismatch','cashback_math','critical','cashback_item','cashback_item:'||b.cashback_item_id,
    'cashback:'||b.cashback_item_id||':formula',b.parent_order_id,b.sub_order_id,b.cashback_item_id,NULL,NULL,NULL,NULL,
    b.source_commission*b.customer_share_bps/10000,b.cashback_amount,b.cashback_amount-b.source_commission*b.customer_share_bps/10000,b.source_currency,
    'canonical_scan',jsonb_build_object('cashback_state',b.cashback_state),'Committed cashback does not match its stored commission and share snapshot.',
    'cashback_amount = source_commission × customer_share_bps / 10000.','The exact NUMERIC values differ.',
    'Investigate the settlement history; never recalculate using the current global share.'
  FROM base b WHERE b.cashback_state IN ('settled_waiting_withdrawal','available','reserved_for_withdrawal','paid')
    AND b.source_commission IS NOT NULL AND b.cashback_amount IS NOT NULL AND b.customer_share_bps BETWEEN 0 AND 10000
    AND b.cashback_amount IS DISTINCT FROM b.source_commission*b.customer_share_bps/10000

  UNION ALL
  SELECT 'invalid_committed_financial_value','cashback_math','critical','cashback_item','cashback_item:'||b.cashback_item_id,
    'cashback:'||b.cashback_item_id||':invalid_value',b.parent_order_id,b.sub_order_id,b.cashback_item_id,NULL,NULL,NULL,NULL,
    b.source_commission,b.cashback_amount,NULL,b.source_currency,'canonical_scan',jsonb_build_object('cashback_state',b.cashback_state),
    'A committed financial value or currency is invalid.','Committed values are finite, non-negative NUMERIC values with a normalized currency.',
    'A value is negative/non-finite or currency is malformed.','Escalate for evidence-preserving investigation.'
  FROM base b WHERE b.cashback_state IN ('settled_waiting_withdrawal','available','reserved_for_withdrawal','paid') AND (
    b.source_commission<0 OR b.cashback_amount<0 OR b.source_commission='NaN'::numeric OR b.cashback_amount='NaN'::numeric
    OR b.source_commission>='Infinity'::numeric OR b.cashback_amount>='Infinity'::numeric
    OR b.source_currency !~ '^[A-Z]{3,12}$')

  UNION ALL
  SELECT 'available_without_confirmed_funding','funding','critical','cashback_item','cashback_item:'||b.cashback_item_id,
    'funding:'||b.cashback_item_id||':missing_confirmed',b.parent_order_id,b.sub_order_id,b.cashback_item_id,NULL,NULL,NULL,NULL,
    b.cashback_amount,NULL,NULL,b.source_currency,'canonical_scan',jsonb_build_object('cashback_state',b.cashback_state),
    'Available cashback has no matching confirmed funded mapping.','Every available item has one confirmed funded mapping.',
    'No confirmed funded mapping exists.','Open the related funding history and investigate.'
  FROM base b WHERE b.cashback_state='available' AND NOT EXISTS(
    SELECT 1 FROM public.funding_batch_items fbi JOIN public.funding_batches fb ON fb.id=fbi.funding_batch_id
    WHERE fbi.cashback_item_id=b.cashback_item_id AND fbi.reservation_state='funded' AND fb.status='confirmed')

  UNION ALL
  SELECT 'incompatible_funded_mapping','funding','critical','funding_mapping','funding_mapping:'||fbi.id,
    'funding_mapping:'||fbi.id||':incompatible',c.order_id,ci.sub_order_id,ci.id,fb.id,fbi.id,NULL,NULL,
    fbi.cashback_amount,ci.cashback_amount,ci.cashback_amount-fbi.cashback_amount,fbi.currency,'canonical_scan',jsonb_build_object('item_state',ci.state,'batch_status',fb.status),
    'A funded mapping points to an incompatible cashback lifecycle state.','Funded mappings point only to available, reserved, or paid cashback.',
    'The current cashback state is incompatible with funded history.','Review funding and cashback lifecycle history.'
  FROM public.funding_batch_items fbi JOIN public.funding_batches fb ON fb.id=fbi.funding_batch_id
  JOIN public.cashback_items ci ON ci.id=fbi.cashback_item_id JOIN public.cashback_claims c ON c.id=ci.claim_id
  WHERE fbi.reservation_state='funded' AND (fb.status<>'confirmed' OR ci.state NOT IN ('available','reserved_for_withdrawal','paid'))

  UNION ALL
  SELECT 'funding_batch_total_mismatch','funding','critical','funding_batch','funding_batch:'||fb.id,
    'funding_batch:'||fb.id||':total',NULL,NULL,NULL,fb.id,NULL,NULL,NULL,fb.funded_cashback_total,
    coalesce((SELECT sum(fbi.cashback_amount) FROM public.funding_batch_items fbi WHERE fbi.funding_batch_id=fb.id AND fbi.reservation_state='funded'),0),
    coalesce((SELECT sum(fbi.cashback_amount) FROM public.funding_batch_items fbi WHERE fbi.funding_batch_id=fb.id AND fbi.reservation_state='funded'),0)-fb.funded_cashback_total,
    fb.currency,'canonical_scan',jsonb_build_object('batch_status',fb.status),'Confirmed funding batch totals do not reconcile.',
    'Funded mapping total and net received equal the immutable batch total.','One or both exact totals differ.',
    'Review the funding batch and bank/provider evidence.'
  FROM public.funding_batches fb WHERE fb.status='confirmed' AND (
    coalesce((SELECT sum(fbi.cashback_amount) FROM public.funding_batch_items fbi WHERE fbi.funding_batch_id=fb.id AND fbi.reservation_state='funded'),0) IS DISTINCT FROM fb.funded_cashback_total
    OR fb.net_received_amount IS DISTINCT FROM fb.funded_cashback_total)

  UNION ALL
  SELECT 'duplicate_active_funding_mapping','funding','critical','cashback_item','cashback_item:'||fbi.cashback_item_id,
    'funding:'||fbi.cashback_item_id||':duplicate',NULL,NULL,fbi.cashback_item_id,NULL,NULL,NULL,NULL,NULL,count(*)::numeric,NULL,NULL,
    'canonical_scan','{}'::jsonb,'A cashback item has multiple active or funded mappings.','At most one active/funded mapping exists per cashback item.',
    'Multiple mappings are currently financially effective.','Escalate immediately; do not confirm another batch.'
  FROM public.funding_batch_items fbi WHERE fbi.reservation_state IN ('active','funded') GROUP BY fbi.cashback_item_id HAVING count(*)>1

  UNION ALL
  SELECT 'reserved_without_single_active_withdrawal','withdrawal','critical','cashback_item','cashback_item:'||ci.id,
    'withdrawal_item:'||ci.id||':active_count',c.order_id,ci.sub_order_id,ci.id,NULL,NULL,NULL,NULL,1,
    (SELECT count(*) FROM public.withdrawal_request_items wri JOIN public.withdrawal_requests wr ON wr.id=wri.withdrawal_request_id
      WHERE wri.cashback_item_id=ci.id AND wr.status IN ('requested','processing'))::numeric,NULL,ci.source_currency,'canonical_scan',jsonb_build_object('cashback_state',ci.state),
    'Reserved cashback is not mapped to exactly one active withdrawal.','Each reserved item maps to exactly one requested or processing withdrawal.',
    'The active withdrawal mapping count is not one.','Review the related withdrawal mapping.'
  FROM public.cashback_items ci JOIN public.cashback_claims c ON c.id=ci.claim_id WHERE ci.state='reserved_for_withdrawal' AND
    (SELECT count(*) FROM public.withdrawal_request_items wri JOIN public.withdrawal_requests wr ON wr.id=wri.withdrawal_request_id
      WHERE wri.cashback_item_id=ci.id AND wr.status IN ('requested','processing'))<>1

  UNION ALL
  SELECT 'available_item_mapped_active_withdrawal','withdrawal','critical','cashback_item','cashback_item:'||ci.id,
    'withdrawal_item:'||ci.id||':available_active',c.order_id,ci.sub_order_id,ci.id,NULL,NULL,wr.id,NULL,ci.cashback_amount,wri.cashback_amount_usd,
    wri.cashback_amount_usd-ci.cashback_amount,ci.source_currency,'canonical_scan',jsonb_build_object('withdrawal_status',wr.status),
    'Available cashback is still mapped to an active withdrawal.','Active withdrawal items are reserved, not available.',
    'The mapped cashback item is available.','Review the withdrawal reservation transition.'
  FROM public.withdrawal_request_items wri JOIN public.withdrawal_requests wr ON wr.id=wri.withdrawal_request_id
  JOIN public.cashback_items ci ON ci.id=wri.cashback_item_id JOIN public.cashback_claims c ON c.id=ci.claim_id
  WHERE wr.status IN ('requested','processing') AND ci.state='available'

  UNION ALL
  SELECT 'active_withdrawal_mapped_total_mismatch','withdrawal','critical','withdrawal','withdrawal:'||wr.id,
    'withdrawal:'||wr.id||':mapped_total',NULL,NULL,NULL,NULL,NULL,wr.id,NULL,wr.requested_amount_usd,
    coalesce((SELECT sum(wri.cashback_amount_usd) FROM public.withdrawal_request_items wri WHERE wri.withdrawal_request_id=wr.id),0),
    coalesce((SELECT sum(wri.cashback_amount_usd) FROM public.withdrawal_request_items wri WHERE wri.withdrawal_request_id=wr.id),0)-wr.requested_amount_usd,
    'USD','canonical_scan',jsonb_build_object('withdrawal_status',wr.status),'Withdrawal item mappings do not equal the parent amount.',
    'The exact mapped item sum equals requested_amount_usd.','The exact NUMERIC totals differ.','Review the withdrawal; do not edit mappings directly.'
  FROM public.withdrawal_requests wr WHERE wr.status IN ('requested','processing') AND
    coalesce((SELECT sum(wri.cashback_amount_usd) FROM public.withdrawal_request_items wri WHERE wri.withdrawal_request_id=wr.id),0) IS DISTINCT FROM wr.requested_amount_usd

  UNION ALL
  SELECT 'terminal_withdrawal_cashback_state_mismatch','withdrawal','critical','withdrawal','withdrawal:'||wr.id,
    'withdrawal:'||wr.id||':terminal_items',NULL,NULL,NULL,NULL,NULL,wr.id,NULL,NULL,NULL,NULL,'USD','canonical_scan',jsonb_build_object('withdrawal_status',wr.status),
    'A terminal withdrawal has incompatible cashback item states.','Paid parents contain paid items; released parents contain available items.',
    'At least one mapped cashback item has an incompatible state.','Review the authoritative withdrawal action history.'
  FROM public.withdrawal_requests wr WHERE wr.status IN ('paid','rejected','cancelled','failed') AND EXISTS(
    SELECT 1 FROM public.withdrawal_request_items wri JOIN public.cashback_items ci ON ci.id=wri.cashback_item_id
    WHERE wri.withdrawal_request_id=wr.id AND ((wr.status='paid' AND ci.state<>'paid') OR (wr.status<>'paid' AND ci.state<>'available')))

  UNION ALL
  SELECT 'effective_allocation_total_mismatch','split_payout','critical','withdrawal','withdrawal:'||wr.id,
    'split:'||wr.id||':effective_total',NULL,NULL,NULL,NULL,NULL,wr.id,NULL,wr.requested_amount_usd,
    coalesce((SELECT sum(a.amount_usd) FROM effective_allocations a WHERE a.withdrawal_request_id=wr.id),0),
    coalesce((SELECT sum(a.amount_usd) FROM effective_allocations a WHERE a.withdrawal_request_id=wr.id),0)-wr.requested_amount_usd,
    'USD','canonical_scan',jsonb_build_object('withdrawal_status',wr.status),'Effective split allocations do not equal the parent amount.',
    'Only non-superseded allocations count and their total equals requested_amount_usd.','The exact effective total differs.',
    'Review the allocation and replacement chain.'
  FROM public.withdrawal_requests wr WHERE wr.allocation_model='split' AND wr.status IN ('requested','processing','paid') AND
    coalesce((SELECT sum(a.amount_usd) FROM effective_allocations a WHERE a.withdrawal_request_id=wr.id),0) IS DISTINCT FROM wr.requested_amount_usd

  UNION ALL
  SELECT 'paid_allocation_missing_payout_evidence','split_payout','critical','payout_allocation','payout_allocation:'||a.id,
    'allocation:'||a.id||':paid_without_evidence',NULL,NULL,NULL,NULL,NULL,a.withdrawal_request_id,a.id,a.amount_usd,NULL,NULL,'USD',
    'canonical_scan',jsonb_build_object('allocation_state',a.state),'A paid effective allocation lacks immutable payout evidence.',
    'Every paid allocation has exactly one payout evidence row.','No payout evidence exists.','Review the payout evidence; never mark the parent paid blindly.'
  FROM effective_allocations a WHERE a.state='paid' AND NOT EXISTS(
    SELECT 1 FROM admin_actions_api.withdrawal_allocation_payouts p WHERE p.allocation_id=a.id)

  UNION ALL
  SELECT 'payout_evidence_on_non_paid_allocation','split_payout','critical','payout_allocation','payout_allocation:'||a.id,
    'allocation:'||a.id||':evidence_non_paid',NULL,NULL,NULL,NULL,NULL,a.withdrawal_request_id,a.id,a.amount_usd,p.allocated_usd_snapshot,
    p.allocated_usd_snapshot-a.amount_usd,'USD','canonical_scan',jsonb_build_object('allocation_state',a.state),
    'Payout evidence exists for an allocation not marked paid.','Payout evidence and paid allocation state agree.',
    'Evidence exists while allocation state is not paid.','Escalate and preserve evidence.'
  FROM public.withdrawal_payout_allocations a JOIN admin_actions_api.withdrawal_allocation_payouts p ON p.allocation_id=a.id
  WHERE a.state<>'paid'

  UNION ALL
  SELECT 'all_effective_legs_paid_parent_not_finalized','split_payout','warning','withdrawal','withdrawal:'||wr.id,
    'split:'||wr.id||':ready_finalize',NULL,NULL,NULL,NULL,NULL,wr.id,NULL,wr.requested_amount_usd,
    (SELECT sum(a.amount_usd) FROM effective_allocations a WHERE a.withdrawal_request_id=wr.id),0,'USD','canonical_scan',jsonb_build_object('withdrawal_status',wr.status),
    'All effective payout legs are paid but the parent is not finalized.','Finance finalizes the parent only after all external payouts are evidenced.',
    'All effective allocations are paid while parent remains processing.','Use the existing reviewed withdrawal finalization action.'
  FROM public.withdrawal_requests wr WHERE wr.status='processing' AND wr.allocation_model='split'
    AND EXISTS(SELECT 1 FROM effective_allocations a WHERE a.withdrawal_request_id=wr.id)
    AND NOT EXISTS(SELECT 1 FROM effective_allocations a WHERE a.withdrawal_request_id=wr.id AND a.state<>'paid')

  UNION ALL
  SELECT 'parent_paid_before_all_effective_legs_paid','split_payout','critical','withdrawal','withdrawal:'||wr.id,
    'split:'||wr.id||':parent_early',NULL,NULL,NULL,NULL,NULL,wr.id,NULL,wr.requested_amount_usd,
    coalesce((SELECT sum(a.amount_usd) FROM effective_allocations a WHERE a.withdrawal_request_id=wr.id AND a.state='paid'),0),
    coalesce((SELECT sum(a.amount_usd) FROM effective_allocations a WHERE a.withdrawal_request_id=wr.id AND a.state='paid'),0)-wr.requested_amount_usd,
    'USD','canonical_scan',jsonb_build_object('withdrawal_status',wr.status),'Parent withdrawal is paid before all effective legs are paid.',
    'A paid parent has every effective allocation paid with evidence.','At least one effective allocation is not paid.',
    'Escalate immediately and preserve payout evidence.'
  FROM public.withdrawal_requests wr WHERE wr.status='paid' AND wr.allocation_model='split'
    AND EXISTS(SELECT 1 FROM effective_allocations a WHERE a.withdrawal_request_id=wr.id AND a.state<>'paid')

  UNION ALL
  SELECT 'broken_allocation_replacement_chain','split_payout','warning','payout_allocation','payout_allocation:'||s.original_allocation_id,
    'replacement:'||s.original_allocation_id||':'||s.replacement_allocation_id,NULL,NULL,NULL,NULL,NULL,o.withdrawal_request_id,o.id,o.amount_usd,r.amount_usd,
    r.amount_usd-o.amount_usd,'USD','canonical_scan','{}'::jsonb,'An allocation replacement chain is inconsistent.',
    'Original and replacement belong to one parent and preserve the exact amount.','Parent or exact amount differs.',
    'Review the replacement request and customer confirmation history.'
  FROM admin_actions_api.withdrawal_allocation_supersessions s
  JOIN public.withdrawal_payout_allocations o ON o.id=s.original_allocation_id
  JOIN public.withdrawal_payout_allocations r ON r.id=s.replacement_allocation_id
  WHERE o.withdrawal_request_id IS DISTINCT FROM r.withdrawal_request_id OR o.amount_usd IS DISTINCT FROM r.amount_usd

  UNION ALL
  SELECT 'failed_effective_allocation_awaiting_action','split_payout','warning','payout_allocation','payout_allocation:'||a.id,
    'allocation:'||a.id||':failed_effective',NULL,NULL,NULL,NULL,NULL,a.withdrawal_request_id,a.id,a.amount_usd,NULL,NULL,'USD',
    'canonical_scan',jsonb_build_object('allocation_state',a.state),'An effective payout allocation failed and awaits supported operator action.',
    'Failed legs are retried or replaced through controlled actions.','The effective allocation remains failed.',
    'Use the existing retry or replacement workflow.'
  FROM effective_allocations a JOIN public.withdrawal_requests wr ON wr.id=a.withdrawal_request_id
  WHERE a.state='failed' AND wr.status='processing'

  UNION ALL
  SELECT 'committed_snapshot_changed_after_boundary','terminal_immutability','critical','cashback_item','cashback_item:'||ci.id,
    'immutability:'||ci.id||':funding_snapshot',c.order_id,ci.sub_order_id,ci.id,fb.id,fbi.id,NULL,NULL,fbi.cashback_amount,ci.cashback_amount,
    ci.cashback_amount-fbi.cashback_amount,fbi.currency,'canonical_scan',jsonb_build_object('cashback_state',ci.state),
    'Committed cashback differs from its immutable funding snapshot.','Funding snapshots and committed cashback remain equal after commitment.',
    'Current cashback amount or source snapshot differs from funded history.','Escalate; never overwrite paid or reserved values.'
  FROM public.funding_batch_items fbi JOIN public.funding_batches fb ON fb.id=fbi.funding_batch_id
  JOIN public.cashback_items ci ON ci.id=fbi.cashback_item_id JOIN public.cashback_claims c ON c.id=ci.claim_id
  WHERE fbi.reservation_state='funded' AND ci.state IN ('available','reserved_for_withdrawal','paid') AND
    (ci.cashback_amount IS DISTINCT FROM fbi.cashback_amount OR ci.source_currency IS DISTINCT FROM fbi.currency
      OR ci.source_commission IS DISTINCT FROM fbi.source_commission_snapshot)

  UNION ALL
  SELECT 'cancelled_or_reversed_still_financially_active','terminal_immutability','critical','cashback_item','cashback_item:'||ci.id,
    'terminal:'||ci.id||':active_mapping',c.order_id,ci.sub_order_id,ci.id,NULL,NULL,NULL,NULL,ci.cashback_amount,NULL,NULL,ci.source_currency,
    'canonical_scan',jsonb_build_object('cashback_state',ci.state),'Cancelled or reversed cashback remains in an active financial mapping.',
    'Cancelled/reversed items have no active funding or withdrawal mapping.','An active mapping still exists.',
    'Escalate and preserve the lifecycle history.'
  FROM public.cashback_items ci JOIN public.cashback_claims c ON c.id=ci.claim_id WHERE ci.state IN ('cancelled','reversed') AND (
    EXISTS(SELECT 1 FROM public.funding_batch_items fbi WHERE fbi.cashback_item_id=ci.id AND fbi.reservation_state IN ('active','funded')) OR
    EXISTS(SELECT 1 FROM public.withdrawal_request_items wri JOIN public.withdrawal_requests wr ON wr.id=wri.withdrawal_request_id
      WHERE wri.cashback_item_id=ci.id AND wr.status IN ('requested','processing')))

  UNION ALL
  SELECT 'impossible_terminal_lifecycle_fields','terminal_immutability','critical','cashback_item','cashback_item:'||ci.id,
    'terminal:'||ci.id||':fields',c.order_id,ci.sub_order_id,ci.id,NULL,NULL,NULL,NULL,NULL,NULL,NULL,ci.source_currency,
    'canonical_scan',jsonb_build_object('cashback_state',ci.state),'Cashback lifecycle state and timestamps contradict each other.',
    'Each lifecycle state has its required timestamp and no impossible pending commitment fields.',
    'Required timestamp is absent or pending state has committed fields.','Review immutable lifecycle and audit history.'
  FROM public.cashback_items ci JOIN public.cashback_claims c ON c.id=ci.claim_id WHERE
    (ci.state='pending' AND (ci.cashback_amount IS NOT NULL OR ci.settled_at IS NOT NULL))
    OR (ci.state='available' AND ci.funded_at IS NULL) OR (ci.state='paid' AND ci.paid_at IS NULL)
    OR (ci.state='cancelled' AND ci.cancelled_at IS NULL) OR (ci.state='reversed' AND ci.reversed_at IS NULL)

  UNION ALL
  SELECT 'settled_waiting_funding_stale','funding','warning','cashback_item','cashback_item:'||ci.id,
    'funding:'||ci.id||':stale_wait',c.order_id,ci.sub_order_id,ci.id,NULL,NULL,NULL,NULL,ci.cashback_amount,NULL,NULL,ci.source_currency,
    'canonical_scan',jsonb_build_object('cashback_state',ci.state),'Settled cashback has waited more than seven days for funding.',
    'Settled cashback is funded or deliberately reviewed within the operational window.','The item remains settled_waiting_withdrawal beyond seven days.',
    'Review provider receipt and create a funding batch when evidence exists.'
  FROM public.cashback_items ci JOIN public.cashback_claims c ON c.id=ci.claim_id
  WHERE ci.state='settled_waiting_withdrawal' AND ci.settled_at<clock_timestamp()-interval '7 days'
)
SELECT finding_code,category,severity,entity_type,entity_reference,fingerprint,parent_order_id,sub_order_id,cashback_item_id,
  funding_batch_id,funding_mapping_id,withdrawal_request_id,payout_allocation_id,expected_amount,observed_amount,difference_amount,
  currency,detection_source,safe_metadata,explanation,expected_invariant,observed_state,recommended_action
FROM findings;
ALTER VIEW order_reconciliation_api.financial_reconciliation_current_findings OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.financial_reconciliation_current_findings FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions,cashly_runtime;
GRANT SELECT ON order_reconciliation_api.financial_reconciliation_current_findings TO admin_readonly;

CREATE VIEW order_reconciliation_api.financial_reconciliation_findings_safe AS
SELECT f.id,f.finding_code,f.category,f.severity,f.entity_type,
  CASE WHEN f.parent_order_id IS NOT NULL THEN 'Order …'||right(f.parent_order_id,4)
    WHEN f.sub_order_id IS NOT NULL THEN 'Sub-order …'||right(f.sub_order_id,4)
    ELSE initcap(replace(f.entity_type,'_',' '))||' #'||regexp_replace(f.entity_reference,'^.*:','') END masked_reference,
  f.parent_order_id,f.sub_order_id,f.cashback_item_id,f.funding_batch_id,f.funding_mapping_id,
  f.withdrawal_request_id,f.payout_allocation_id,f.status,f.resolution_kind,
  f.first_detected_at,f.last_observed_at,f.resolved_at,f.expected_amount,f.observed_amount,
  f.difference_amount,f.currency,f.last_detection_source AS detection_source,f.safe_metadata,
  f.explanation,f.expected_invariant,f.observed_state,f.recommended_action,f.updated_at
FROM order_reconciliation_api.order_financial_reconciliation_conflicts f;
ALTER VIEW order_reconciliation_api.financial_reconciliation_findings_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.financial_reconciliation_findings_safe FROM PUBLIC,admin_actions,bot_replacement_actions;
GRANT SELECT ON order_reconciliation_api.financial_reconciliation_findings_safe TO admin_readonly;

CREATE VIEW order_reconciliation_api.financial_reconciliation_reviews_safe AS
SELECT finding_id,review_action,previous_status,resulting_status,resolution_kind,
  actor_email,actor_role,request_id,reason,reviewed_at
FROM order_reconciliation_api.order_financial_reconciliation_reviews;
ALTER VIEW order_reconciliation_api.financial_reconciliation_reviews_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.financial_reconciliation_reviews_safe FROM PUBLIC,admin_actions,bot_replacement_actions;
GRANT SELECT ON order_reconciliation_api.financial_reconciliation_reviews_safe TO admin_readonly;

CREATE VIEW order_reconciliation_api.financial_reconciliation_audit_safe AS
SELECT a.target_reference finding_reference,a.actor_email,a.actor_role,a.action_type,a.request_id,
  a.reason,a.outcome,a.before_state,a.after_state,a.error_category,a.occurred_at
FROM admin_actions_api.admin_action_audit a WHERE a.action_type LIKE 'financial_reconciliation.%';
ALTER VIEW order_reconciliation_api.financial_reconciliation_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.financial_reconciliation_audit_safe FROM PUBLIC,admin_actions,bot_replacement_actions;
GRANT SELECT ON order_reconciliation_api.financial_reconciliation_audit_safe TO admin_readonly;

-- Compatibility views retain the old column shape while application readers migrate.
CREATE VIEW order_reconciliation_api.order_financial_reconciliation_conflicts_safe AS
SELECT id,claim_id,parent_order_id,sub_order_id,cashback_item_id,customer_id,finding_code conflict_type,
  provider_status,cashback_state,committed_cashback_amount,committed_currency,committed_source_commission,
  provider_source_commission,provider_cashback_equivalent,provider_currency,difference_amount cashback_difference,
  (difference_amount IS NOT NULL) amounts_comparable,first_detection_source,last_detection_source,
  CASE status WHEN 'resolved' THEN 'resolved_external' ELSE status END review_status,
  first_detected_at,last_observed_at,acknowledged_at,acknowledged_by_email,acknowledgement_note,
  resolved_at resolved_external_at,resolved_external_by_email,resolution_note,created_at,updated_at
FROM order_reconciliation_api.order_financial_reconciliation_conflicts WHERE category='provider_order' AND claim_id IS NOT NULL;
ALTER VIEW order_reconciliation_api.order_financial_reconciliation_conflicts_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.order_financial_reconciliation_conflicts_safe FROM PUBLIC,admin_actions,bot_replacement_actions;
GRANT SELECT ON order_reconciliation_api.order_financial_reconciliation_conflicts_safe TO admin_readonly;

CREATE VIEW order_reconciliation_api.order_financial_reconciliation_reviews_safe AS
SELECT finding_id conflict_id,CASE review_action WHEN 'external_verified' THEN 'resolve_external' ELSE review_action END review_action,
  CASE previous_status WHEN 'resolved' THEN 'resolved_external' ELSE previous_status END previous_status,
  CASE resulting_status WHEN 'resolved' THEN 'resolved_external' ELSE resulting_status END resulting_status,
  actor_email,actor_role,request_id,reason,reviewed_at
FROM order_reconciliation_api.order_financial_reconciliation_reviews;
ALTER VIEW order_reconciliation_api.order_financial_reconciliation_reviews_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.order_financial_reconciliation_reviews_safe FROM PUBLIC,admin_actions,bot_replacement_actions;
GRANT SELECT ON order_reconciliation_api.order_financial_reconciliation_reviews_safe TO admin_readonly;

CREATE VIEW order_reconciliation_api.order_financial_reconciliation_audit_safe AS
SELECT finding_reference conflict_reference,actor_email,actor_role,action_type,request_id,reason,outcome,before_state,after_state,error_category,occurred_at
FROM order_reconciliation_api.financial_reconciliation_audit_safe;
ALTER VIEW order_reconciliation_api.order_financial_reconciliation_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.order_financial_reconciliation_audit_safe FROM PUBLIC,admin_actions,bot_replacement_actions;
GRANT SELECT ON order_reconciliation_api.order_financial_reconciliation_audit_safe TO admin_readonly;

-- Keep synchronous provider detection on the existing trigger path, but write
-- the generalized record shape and preserve the legacy provider snapshots.
CREATE OR REPLACE FUNCTION order_reconciliation_api.record_financial_reconciliation_conflict(
  p_event_id bigint,p_claim_id integer,p_parent_order_id text,p_sub_order_id text,
  p_cashback_item_id integer,p_customer_id integer,p_conflict_type text,p_provider_status text,
  p_cashback_state text,p_committed_cashback_amount numeric,p_committed_currency text,
  p_committed_source_commission numeric,p_provider_source_commission numeric,
  p_provider_cashback_equivalent numeric,p_provider_currency text,p_detection_source text,p_observed_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,order_reconciliation_api AS $$
DECLARE v_fingerprint text; v_before text; v_id bigint;
BEGIN
  IF p_event_id<1 OR p_claim_id<1 OR p_cashback_item_id<1 OR p_customer_id<1
    OR p_conflict_type NOT IN ('provider_invalid_after_funding','provider_reversal_after_reservation','provider_reversal_after_payment',
      'commission_reduced_after_funding','settlement_amount_changed_after_funding','settlement_currency_changed_after_funding')
    OR p_cashback_state NOT IN ('available','reserved_for_withdrawal','paid')
    OR p_detection_source NOT IN ('scheduled','manual_future') OR p_observed_at IS NULL THEN
    RAISE EXCEPTION 'invalid financial reconciliation conflict' USING ERRCODE='22023'; END IF;
  v_fingerprint:='provider:'||p_cashback_item_id::text||':'||p_conflict_type;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('financial-reconciliation:'||v_fingerprint,0));
  SELECT status,id INTO v_before,v_id FROM order_reconciliation_api.order_financial_reconciliation_conflicts
    WHERE fingerprint=v_fingerprint FOR UPDATE;
  INSERT INTO order_reconciliation_api.order_financial_reconciliation_conflicts(
    claim_id,parent_order_id,sub_order_id,cashback_item_id,customer_id,finding_code,category,severity,entity_type,
    entity_reference,fingerprint,provider_status,cashback_state,committed_cashback_amount,committed_currency,
    committed_source_commission,provider_source_commission,provider_cashback_equivalent,provider_currency,
    first_detection_source,last_detection_source,status,first_detected_at,last_observed_at,expected_amount,observed_amount,
    difference_amount,currency,safe_metadata,explanation,expected_invariant,observed_state,recommended_action)
  VALUES(p_claim_id,btrim(p_parent_order_id),p_sub_order_id,p_cashback_item_id,p_customer_id,p_conflict_type,
    'provider_order','critical','cashback_item','cashback_item:'||p_cashback_item_id::text,v_fingerprint,p_provider_status,
    p_cashback_state,p_committed_cashback_amount,p_committed_currency,p_committed_source_commission,
    p_provider_source_commission,p_provider_cashback_equivalent,p_provider_currency,p_detection_source,p_detection_source,
    'open',p_observed_at,p_observed_at,p_committed_cashback_amount,p_provider_cashback_equivalent,
    CASE WHEN p_committed_currency IS NOT DISTINCT FROM p_provider_currency THEN p_provider_cashback_equivalent-p_committed_cashback_amount END,
    CASE WHEN p_committed_currency IS NOT DISTINCT FROM p_provider_currency THEN p_committed_currency END,
    jsonb_build_object('provider_status',p_provider_status,'cashback_state',p_cashback_state),
    'A current provider observation conflicts with financially committed cashback.',
    'Committed cashback remains immutable after the financial commitment boundary.',
    'The provider observation differs from the committed snapshot.',
    'Review provider evidence and the related order; do not edit financial rows.')
  ON CONFLICT(fingerprint) DO UPDATE SET provider_status=excluded.provider_status,cashback_state=excluded.cashback_state,
    committed_cashback_amount=excluded.committed_cashback_amount,committed_currency=excluded.committed_currency,
    committed_source_commission=excluded.committed_source_commission,provider_source_commission=excluded.provider_source_commission,
    provider_cashback_equivalent=excluded.provider_cashback_equivalent,provider_currency=excluded.provider_currency,
    last_detection_source=excluded.last_detection_source,last_observed_at=excluded.last_observed_at,
    expected_amount=excluded.expected_amount,observed_amount=excluded.observed_amount,difference_amount=excluded.difference_amount,
    currency=excluded.currency,safe_metadata=excluded.safe_metadata,
    status=CASE WHEN order_reconciliation_api.order_financial_reconciliation_conflicts.status='resolved' THEN 'open'
      ELSE order_reconciliation_api.order_financial_reconciliation_conflicts.status END,
    resolution_kind=CASE WHEN order_reconciliation_api.order_financial_reconciliation_conflicts.status='resolved' THEN NULL
      ELSE order_reconciliation_api.order_financial_reconciliation_conflicts.resolution_kind END,
    resolved_at=CASE WHEN order_reconciliation_api.order_financial_reconciliation_conflicts.status='resolved' THEN NULL
      ELSE order_reconciliation_api.order_financial_reconciliation_conflicts.resolved_at END,updated_at=clock_timestamp()
  RETURNING id INTO v_id;
  IF v_before='resolved' THEN
    INSERT INTO order_reconciliation_api.order_financial_reconciliation_reviews(finding_id,review_action,previous_status,resulting_status,
      actor_subject,actor_role,request_id,reason,reviewed_at)
    VALUES(v_id,'reopened','resolved','open','system:order-reconciliation','system','provider-reopen:'||p_event_id::text,
      'Canonical provider finding detected again',p_observed_at);
  END IF;
  IF v_before IS NULL OR v_before='resolved' THEN
    INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
      request_id,idempotency_key,reason,outcome,before_state,after_state,error_category)
    VALUES('system:order-reconciliation',NULL,p_detection_source,'financial_reconciliation.detected','financial_reconciliation_finding',
      v_id::text,'reconciliation:'||p_event_id::text||':'||v_id::text,NULL,
      'Provider observation conflicts with committed cashback','completed',coalesce(v_before,'none'),'open',p_conflict_type);
  END IF;
END; $$;
ALTER FUNCTION order_reconciliation_api.record_financial_reconciliation_conflict(
  bigint,integer,text,text,integer,integer,text,text,text,numeric,text,numeric,numeric,numeric,text,text,timestamptz
) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION order_reconciliation_api.record_financial_reconciliation_conflict(
  bigint,integer,text,text,integer,integer,text,text,text,numeric,text,numeric,numeric,numeric,text,text,timestamptz
) FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions,cashly_runtime;

CREATE OR REPLACE FUNCTION order_reconciliation_api.scan_financial_reconciliation_findings(p_source text)
RETURNS TABLE(detected_count integer,reopened_count integer,system_cleared_count integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,order_reconciliation_api AS $$
DECLARE v_now timestamptz:=clock_timestamp(); v_detected integer:=0; v_reopened integer:=0; v_cleared integer:=0;
BEGIN
  IF p_source NOT IN ('scheduled_invalid','manual_scan','provider_reconciliation','funding_transition','withdrawal_transition') THEN
    RAISE EXCEPTION 'invalid reconciliation scan source' USING ERRCODE='22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('financial-reconciliation-scan',0));

  WITH reopened AS (
    UPDATE order_reconciliation_api.order_financial_reconciliation_conflicts f SET status='open',resolution_kind=NULL,resolved_at=NULL,
      last_observed_at=v_now,last_detection_source=p_source,updated_at=v_now
    FROM order_reconciliation_api.financial_reconciliation_current_findings c
    WHERE f.fingerprint=c.fingerprint AND f.status='resolved'
    RETURNING f.id
  ), history AS (
    INSERT INTO order_reconciliation_api.order_financial_reconciliation_reviews(
      finding_id,idempotency_id,review_action,previous_status,resulting_status,actor_subject,actor_email,actor_role,request_id,reason,reviewed_at)
    SELECT id,NULL,'reopened','resolved','open','system:financial-reconciliation',NULL,'system',
      'reopen:'||id::text||':'||extract(epoch from v_now)::bigint::text,'Canonical finding detected again',v_now FROM reopened
    RETURNING 1
  ) SELECT count(*)::integer INTO v_reopened FROM history;

  INSERT INTO order_reconciliation_api.order_financial_reconciliation_conflicts(
    finding_code,category,severity,entity_type,entity_reference,fingerprint,parent_order_id,sub_order_id,cashback_item_id,
    funding_batch_id,funding_mapping_id,withdrawal_request_id,payout_allocation_id,status,first_detection_source,last_detection_source,
    first_detected_at,last_observed_at,expected_amount,observed_amount,difference_amount,currency,safe_metadata,explanation,
    expected_invariant,observed_state,recommended_action)
  SELECT c.finding_code,c.category,c.severity,c.entity_type,c.entity_reference,c.fingerprint,c.parent_order_id,c.sub_order_id,c.cashback_item_id,
    c.funding_batch_id,c.funding_mapping_id,c.withdrawal_request_id,c.payout_allocation_id,'open',p_source,p_source,v_now,v_now,
    c.expected_amount,c.observed_amount,c.difference_amount,c.currency,c.safe_metadata,c.explanation,c.expected_invariant,c.observed_state,c.recommended_action
  FROM order_reconciliation_api.financial_reconciliation_current_findings c
  ON CONFLICT(fingerprint) DO UPDATE SET
    finding_code=excluded.finding_code,category=excluded.category,severity=excluded.severity,entity_type=excluded.entity_type,
    entity_reference=excluded.entity_reference,parent_order_id=excluded.parent_order_id,sub_order_id=excluded.sub_order_id,
    cashback_item_id=excluded.cashback_item_id,funding_batch_id=excluded.funding_batch_id,funding_mapping_id=excluded.funding_mapping_id,
    withdrawal_request_id=excluded.withdrawal_request_id,payout_allocation_id=excluded.payout_allocation_id,
    last_detection_source=excluded.last_detection_source,last_observed_at=v_now,expected_amount=excluded.expected_amount,
    observed_amount=excluded.observed_amount,difference_amount=excluded.difference_amount,currency=excluded.currency,
    safe_metadata=excluded.safe_metadata,explanation=excluded.explanation,expected_invariant=excluded.expected_invariant,
    observed_state=excluded.observed_state,recommended_action=excluded.recommended_action,updated_at=v_now;
  GET DIAGNOSTICS v_detected=ROW_COUNT;

  WITH cleared AS (
    UPDATE order_reconciliation_api.order_financial_reconciliation_conflicts f SET status='resolved',resolution_kind='system_cleared',resolved_at=v_now,updated_at=v_now
    WHERE f.status IN ('open','acknowledged') AND NOT EXISTS(
      SELECT 1 FROM order_reconciliation_api.financial_reconciliation_current_findings c WHERE c.fingerprint=f.fingerprint)
    RETURNING f.id,f.status
  ), history AS (
    INSERT INTO order_reconciliation_api.order_financial_reconciliation_reviews(
      finding_id,idempotency_id,review_action,previous_status,resulting_status,resolution_kind,actor_subject,actor_email,actor_role,request_id,reason,reviewed_at)
    SELECT id,NULL,'system_cleared',status,'resolved','system_cleared','system:financial-reconciliation',NULL,'system',
      'clear:'||id::text||':'||extract(epoch from v_now)::bigint::text,'Canonical invariant is healthy',v_now FROM cleared RETURNING 1
  ) SELECT count(*)::integer INTO v_cleared FROM history;
  RETURN QUERY SELECT v_detected,v_reopened,v_cleared;
END; $$;
ALTER FUNCTION order_reconciliation_api.scan_financial_reconciliation_findings(text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION order_reconciliation_api.scan_financial_reconciliation_findings(text) FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions;
GRANT EXECUTE ON FUNCTION order_reconciliation_api.scan_financial_reconciliation_findings(text) TO cashly_runtime;

CREATE OR REPLACE FUNCTION admin_actions_api.review_financial_reconciliation_finding(
  p_finding_id bigint,p_review_action text,p_actor_subject text,p_actor_email text,p_actor_role text,
  p_request_id text,p_idempotency_key text,p_reason text)
RETURNS TABLE(result_code text,resulting_status text,resolution_kind text,reviewed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE v_now timestamptz:=clock_timestamp(); v_finding order_reconciliation_api.order_financial_reconciliation_conflicts%ROWTYPE;
  v_idempotency admin_actions_api.admin_action_idempotency%ROWTYPE; v_status text; v_resolution text; v_action_type text;
BEGIN
  IF p_finding_id<1 OR p_review_action NOT IN ('acknowledge','external_verified','false_positive')
    OR p_actor_role NOT IN ('owner','finance') OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid financial reconciliation review' USING ERRCODE='22023'; END IF;
  v_action_type:='financial_reconciliation.'||p_review_action;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('financial-reconciliation-review:'||p_finding_id::text,0));
  SELECT * INTO v_idempotency FROM admin_actions_api.admin_action_idempotency WHERE actor_subject=p_actor_subject
    AND action_type=v_action_type AND target_type='financial_reconciliation_finding' AND target_reference=p_finding_id::text
    AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    SELECT r.resulting_status,r.resolution_kind,r.reviewed_at INTO v_status,v_resolution,reviewed_at
    FROM order_reconciliation_api.order_financial_reconciliation_reviews r WHERE r.idempotency_id=v_idempotency.id;
    RETURN QUERY SELECT 'duplicate'::text,v_status,v_resolution,reviewed_at; RETURN; END IF;
  SELECT * INTO v_finding FROM order_reconciliation_api.order_financial_reconciliation_conflicts WHERE id=p_finding_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::text,NULL::text,NULL::timestamptz; RETURN; END IF;
  IF p_review_action='acknowledge' AND v_finding.status<>'open' THEN
    RETURN QUERY SELECT 'conflict'::text,v_finding.status,v_finding.resolution_kind,NULL::timestamptz; RETURN; END IF;
  IF p_review_action<>'acknowledge' AND v_finding.status='resolved' THEN
    RETURN QUERY SELECT 'conflict'::text,v_finding.status,v_finding.resolution_kind,NULL::timestamptz; RETURN; END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,v_action_type,'financial_reconciliation_finding',p_finding_id::text,p_idempotency_key,'in_progress',p_request_id)
    RETURNING * INTO v_idempotency;
  v_status:=CASE WHEN p_review_action='acknowledge' THEN 'acknowledged' ELSE 'resolved' END;
  v_resolution:=CASE WHEN p_review_action='acknowledge' THEN NULL ELSE p_review_action END;
  UPDATE order_reconciliation_api.order_financial_reconciliation_conflicts SET status=v_status,resolution_kind=v_resolution,
    resolved_at=CASE WHEN v_status='resolved' THEN v_now ELSE NULL END,updated_at=v_now,
    acknowledged_at=CASE WHEN p_review_action='acknowledge' THEN v_now ELSE acknowledged_at END,
    acknowledged_by_subject=CASE WHEN p_review_action='acknowledge' THEN p_actor_subject ELSE acknowledged_by_subject END,
    acknowledged_by_email=CASE WHEN p_review_action='acknowledge' THEN nullif(btrim(p_actor_email),'') ELSE acknowledged_by_email END,
    acknowledgement_note=CASE WHEN p_review_action='acknowledge' THEN btrim(p_reason) ELSE acknowledgement_note END,
    resolved_external_at=CASE WHEN v_status='resolved' THEN v_now ELSE resolved_external_at END,
    resolved_external_by_subject=CASE WHEN v_status='resolved' THEN p_actor_subject ELSE resolved_external_by_subject END,
    resolved_external_by_email=CASE WHEN v_status='resolved' THEN nullif(btrim(p_actor_email),'') ELSE resolved_external_by_email END,
    resolution_note=CASE WHEN v_status='resolved' THEN btrim(p_reason) ELSE resolution_note END WHERE id=p_finding_id;
  INSERT INTO order_reconciliation_api.order_financial_reconciliation_reviews(finding_id,idempotency_id,review_action,previous_status,
    resulting_status,resolution_kind,actor_subject,actor_email,actor_role,request_id,reason,reviewed_at)
    VALUES(p_finding_id,v_idempotency.id,p_review_action,v_finding.status,v_status,v_resolution,p_actor_subject,
      nullif(btrim(p_actor_email),''),p_actor_role,p_request_id,btrim(p_reason),v_now);
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
    request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,nullif(btrim(p_actor_email),''),p_actor_role,v_action_type,'financial_reconciliation_finding',p_finding_id::text,
      p_request_id,p_idempotency_key,btrim(p_reason),'completed',v_finding.status,v_status||coalesce(':'||v_resolution,''));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=v_now WHERE id=v_idempotency.id;
  RETURN QUERY SELECT p_review_action::text,v_status,v_resolution,v_now;
END; $$;
ALTER FUNCTION admin_actions_api.review_financial_reconciliation_finding(bigint,text,text,text,text,text,text,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.review_financial_reconciliation_finding(bigint,text,text,text,text,text,text,text) FROM PUBLIC,admin_readonly,bot_replacement_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.review_financial_reconciliation_finding(bigint,text,text,text,text,text,text,text) TO admin_actions;

-- Preserve the former provider-review function as a compatibility wrapper.
CREATE OR REPLACE FUNCTION admin_actions_api.review_order_financial_reconciliation_conflict(
  p_conflict_id bigint,p_review_action text,p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text)
RETURNS TABLE(result_code text,resulting_status text,reviewed_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
  SELECT CASE r.result_code WHEN 'acknowledge' THEN 'acknowledged' WHEN 'external_verified' THEN 'resolved_external' ELSE r.result_code END,
    CASE r.resulting_status WHEN 'resolved' THEN 'resolved_external' ELSE r.resulting_status END,r.reviewed_at
  FROM admin_actions_api.review_financial_reconciliation_finding(p_conflict_id,
    CASE p_review_action WHEN 'resolve_external' THEN 'external_verified' ELSE p_review_action END,
    p_actor_subject,p_actor_email,CASE WHEN p_actor_role='owner' THEN 'owner' ELSE 'finance' END,p_request_id,p_idempotency_key,p_reason) r;
$$;
ALTER FUNCTION admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text) FROM PUBLIC,admin_readonly,bot_replacement_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.review_order_financial_reconciliation_conflict(bigint,text,text,text,text,text,text,text) TO admin_actions;

REVOKE ALL ON order_reconciliation_api.order_financial_reconciliation_conflicts,order_reconciliation_api.order_financial_reconciliation_reviews
  FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions,cashly_runtime;
GRANT SELECT,INSERT,UPDATE ON order_reconciliation_api.order_financial_reconciliation_conflicts TO admin_action_executor;
GRANT SELECT,INSERT ON order_reconciliation_api.order_financial_reconciliation_reviews TO admin_action_executor;

REVOKE order_reconciliation_data_owner FROM neondb_owner;
