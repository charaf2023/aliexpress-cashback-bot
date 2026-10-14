-- Phase 23: aggregate-only acquisition and lifecycle funnel analytics.
-- This migration adds no event ledger and never mutates customer or financial history.

CREATE INDEX users_created_at_id_idx ON public.users(created_at,id);
CREATE INDEX cashback_claims_claimed_user_id_idx ON public.cashback_claims(claimed_at,user_id,id);
CREATE INDEX cashback_claims_verified_user_id_idx ON public.cashback_claims(verified_at,user_id,id) WHERE verified_at IS NOT NULL;
CREATE INDEX affiliate_orders_first_seen_order_idx ON public.affiliate_orders(first_seen_at,order_id,sub_order_id);
CREATE INDEX cashback_items_created_claim_id_idx ON public.cashback_items(created_at,claim_id,id);
CREATE INDEX cashback_items_settled_claim_id_idx ON public.cashback_items(settled_at,claim_id,id) WHERE settled_at IS NOT NULL;
CREATE INDEX cashback_items_funded_claim_id_idx ON public.cashback_items(funded_at,claim_id,id) WHERE funded_at IS NOT NULL;
CREATE INDEX withdrawal_requests_user_requested_id_idx ON public.withdrawal_requests(user_id,requested_at,id);
CREATE INDEX withdrawal_requests_paid_user_id_idx ON public.withdrawal_requests(paid_at,user_id,id) WHERE status='paid' AND paid_at IS NOT NULL;

CREATE VIEW admin_actions_api.customer_funnel_milestones_internal AS
SELECT u.id AS user_id,u.created_at AS signup_at,
  (SELECT min(a.occurred_at) FROM public.customer_shopping_activity a
    WHERE a.user_id=u.id AND a.event_type='shopping_offer_generated') AS shopping_at,
  (SELECT min(c.claimed_at) FROM public.cashback_claims c WHERE c.user_id=u.id) AS order_added_at,
  (SELECT min(c.verified_at) FROM public.cashback_claims c WHERE c.user_id=u.id AND c.verified_at IS NOT NULL) AS verified_at,
  (SELECT min(i.created_at) FROM public.cashback_claims c JOIN public.cashback_items i ON i.claim_id=c.id WHERE c.user_id=u.id) AS tracked_at,
  (SELECT min(i.settled_at) FROM public.cashback_claims c JOIN public.cashback_items i ON i.claim_id=c.id WHERE c.user_id=u.id AND i.settled_at IS NOT NULL) AS confirmed_at,
  (SELECT min(i.funded_at) FROM public.cashback_claims c JOIN public.cashback_items i ON i.claim_id=c.id WHERE c.user_id=u.id AND i.funded_at IS NOT NULL) AS available_at,
  (SELECT min(w.requested_at) FROM public.withdrawal_requests w WHERE w.user_id=u.id) AS withdrawal_requested_at,
  (SELECT min(w.paid_at) FROM public.withdrawal_requests w WHERE w.user_id=u.id AND w.status='paid' AND w.paid_at IS NOT NULL) AS withdrawal_paid_at
FROM public.users u;

ALTER VIEW admin_actions_api.customer_funnel_milestones_internal OWNER TO admin_action_executor;

REVOKE ALL ON admin_actions_api.customer_funnel_milestones_internal FROM PUBLIC,cashly_runtime,admin_actions,admin_readonly;

CREATE FUNCTION admin_actions_api.assert_channel_funnel_range(p_start timestamptz,p_end timestamptz)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_start>=p_end OR p_start<'1970-01-01'::timestamptz
    OR p_end-p_start>interval '36600 days' THEN
    RAISE EXCEPTION 'invalid analytics range' USING ERRCODE='22023';
  END IF;
  RETURN true;
END $$;

CREATE FUNCTION admin_actions_api.channel_funnel_cohort(
  p_start timestamptz,p_end timestamptz,p_shopping_available boolean
) RETURNS TABLE(stage_key text,stage_ordinal integer,customer_count bigint,availability text,overall_rate text,step_rate text,sample_size bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
  WITH guard AS MATERIALIZED (SELECT admin_actions_api.assert_channel_funnel_range(p_start,p_end)),cohort AS (
    SELECT * FROM admin_actions_api.customer_funnel_milestones_internal
    CROSS JOIN guard WHERE signup_at>=p_start AND signup_at<p_end
  ), counts AS (
    SELECT count(*)::bigint signup,
      count(shopping_at)::bigint shopper,count(order_added_at)::bigint order_added,
      count(verified_at)::bigint verified,count(tracked_at)::bigint tracked,
      count(confirmed_at)::bigint confirmed,count(available_at)::bigint available,
      count(withdrawal_requested_at)::bigint withdrawal_requested,
      count(withdrawal_paid_at)::bigint withdrawal_paid FROM cohort
  ), stages AS (
    SELECT * FROM counts CROSS JOIN LATERAL (VALUES
      ('signup',1,signup,true,NULL::bigint),
      ('shopper',2,shopper,p_shopping_available,signup),
      ('order_added',3,order_added,true,CASE WHEN p_shopping_available THEN shopper END),
      ('verified',4,verified,true,order_added),
      ('tracked',5,tracked,true,verified),
      ('confirmed',6,confirmed,true,tracked),
      ('available',7,available,true,confirmed),
      ('withdrawal_requested',8,withdrawal_requested,true,available),
      ('withdrawal_paid',9,withdrawal_paid,true,withdrawal_requested)
    ) s(key,ordinal,value,is_available,previous_value)
  )
  SELECT key,ordinal,CASE WHEN is_available THEN value END,
    CASE WHEN is_available THEN 'available' ELSE 'unavailable' END,
    CASE WHEN is_available AND signup>0 THEN round(value::numeric/signup*100,2)::text END,
    CASE WHEN is_available AND previous_value>0 THEN round(value::numeric/previous_value*100,2)::text END,
    signup FROM stages ORDER BY ordinal
$$;

CREATE FUNCTION admin_actions_api.channel_funnel_events(
  p_start timestamptz,p_end timestamptz,p_shopping_available boolean
) RETURNS TABLE(stage_key text,stage_ordinal integer,customer_count bigint,event_count bigint,availability text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
  WITH guard AS MATERIALIZED (SELECT admin_actions_api.assert_channel_funnel_range(p_start,p_end)) SELECT v.* FROM (VALUES
    ('signup',1,(SELECT count(DISTINCT id) FROM public.users WHERE created_at>=p_start AND created_at<p_end),(SELECT count(*) FROM public.users WHERE created_at>=p_start AND created_at<p_end),'available'),
    ('shopper',2,CASE WHEN p_shopping_available THEN (SELECT count(DISTINCT user_id) FROM public.customer_shopping_activity WHERE occurred_at>=p_start AND occurred_at<p_end AND event_type='shopping_offer_generated') END,CASE WHEN p_shopping_available THEN (SELECT count(*) FROM public.customer_shopping_activity WHERE occurred_at>=p_start AND occurred_at<p_end AND event_type='shopping_offer_generated') END,CASE WHEN p_shopping_available THEN 'available' ELSE 'unavailable' END),
    ('order_added',3,(SELECT count(DISTINCT user_id) FROM public.cashback_claims WHERE claimed_at>=p_start AND claimed_at<p_end),(SELECT count(*) FROM public.cashback_claims WHERE claimed_at>=p_start AND claimed_at<p_end),'available'),
    ('verified',4,(SELECT count(DISTINCT user_id) FROM public.cashback_claims WHERE verified_at>=p_start AND verified_at<p_end),(SELECT count(*) FROM public.cashback_claims WHERE verified_at>=p_start AND verified_at<p_end),'available'),
    ('tracked',5,(SELECT count(DISTINCT c.user_id) FROM public.cashback_items i JOIN public.cashback_claims c ON c.id=i.claim_id WHERE i.created_at>=p_start AND i.created_at<p_end),(SELECT count(*) FROM public.cashback_items WHERE created_at>=p_start AND created_at<p_end),'available'),
    ('confirmed',6,(SELECT count(DISTINCT c.user_id) FROM public.cashback_items i JOIN public.cashback_claims c ON c.id=i.claim_id WHERE i.settled_at>=p_start AND i.settled_at<p_end),(SELECT count(*) FROM public.cashback_items WHERE settled_at>=p_start AND settled_at<p_end),'available'),
    ('available',7,(SELECT count(DISTINCT c.user_id) FROM public.cashback_items i JOIN public.cashback_claims c ON c.id=i.claim_id WHERE i.funded_at>=p_start AND i.funded_at<p_end),(SELECT count(*) FROM public.cashback_items WHERE funded_at>=p_start AND funded_at<p_end),'available'),
    ('withdrawal_requested',8,(SELECT count(DISTINCT user_id) FROM public.withdrawal_requests WHERE requested_at>=p_start AND requested_at<p_end),(SELECT count(*) FROM public.withdrawal_requests WHERE requested_at>=p_start AND requested_at<p_end),'available'),
    ('withdrawal_paid',9,(SELECT count(DISTINCT user_id) FROM public.withdrawal_requests WHERE status='paid' AND paid_at>=p_start AND paid_at<p_end),(SELECT count(*) FROM public.withdrawal_requests WHERE status='paid' AND paid_at>=p_start AND paid_at<p_end),'available')
  ) v(stage_key,stage_ordinal,customer_count,event_count,availability) CROSS JOIN guard ORDER BY stage_ordinal
$$;

CREATE FUNCTION admin_actions_api.channel_funnel_durations(
  p_start timestamptz,p_end timestamptz,p_shopping_available boolean
) RETURNS TABLE(metric_key text,metric_ordinal integer,sample_count bigint,median_seconds text,p75_seconds text,p90_seconds text,data_quality_negative_duration_count bigint,availability text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
  WITH guard AS MATERIALIZED (SELECT admin_actions_api.assert_channel_funnel_range(p_start,p_end)),cohort AS (SELECT id,created_at FROM public.users CROSS JOIN guard WHERE created_at>=p_start AND created_at<p_end), pairs AS (
    SELECT 'signup_to_shopping' key,1 ord,extract(epoch FROM (min(a.occurred_at)-u.created_at)) seconds,p_shopping_available ok FROM cohort u JOIN public.customer_shopping_activity a ON a.user_id=u.id AND a.event_type='shopping_offer_generated' GROUP BY u.id,u.created_at
    UNION ALL SELECT 'signup_to_order_added',2,extract(epoch FROM (min(c.claimed_at)-u.created_at)),true FROM cohort u JOIN public.cashback_claims c ON c.user_id=u.id GROUP BY u.id,u.created_at
    UNION ALL SELECT 'claim_added_to_verified',3,extract(epoch FROM (c.verified_at-c.claimed_at)),true FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id WHERE c.verified_at IS NOT NULL
    UNION ALL SELECT 'cashback_created_to_settled',4,extract(epoch FROM (i.settled_at-i.created_at)),true FROM public.cashback_items i JOIN public.cashback_claims c ON c.id=i.claim_id JOIN cohort u ON u.id=c.user_id WHERE i.settled_at IS NOT NULL
    UNION ALL SELECT 'cashback_settled_to_funded',5,extract(epoch FROM (i.funded_at-i.settled_at)),true FROM public.cashback_items i JOIN public.cashback_claims c ON c.id=i.claim_id JOIN cohort u ON u.id=c.user_id WHERE i.funded_at IS NOT NULL AND i.settled_at IS NOT NULL
    UNION ALL SELECT 'available_to_withdrawal_requested',6,extract(epoch FROM (w.requested_at-a.available_at)),true FROM (SELECT c.user_id,min(i.funded_at) available_at FROM public.cashback_items i JOIN public.cashback_claims c ON c.id=i.claim_id JOIN cohort u ON u.id=c.user_id WHERE i.funded_at IS NOT NULL GROUP BY c.user_id) a JOIN LATERAL (SELECT min(requested_at) requested_at FROM public.withdrawal_requests WHERE user_id=a.user_id AND requested_at>=a.available_at) w ON w.requested_at IS NOT NULL
    UNION ALL SELECT 'withdrawal_requested_to_paid',7,extract(epoch FROM (w.paid_at-w.requested_at)),true FROM public.withdrawal_requests w JOIN cohort u ON u.id=w.user_id WHERE w.status='paid' AND w.paid_at IS NOT NULL
    UNION ALL SELECT 'signup_to_withdrawal_paid',8,extract(epoch FROM (min(w.paid_at)-u.created_at)),true FROM cohort u JOIN public.withdrawal_requests w ON w.user_id=u.id AND w.status='paid' AND w.paid_at IS NOT NULL GROUP BY u.id,u.created_at
  ), keys AS (SELECT * FROM (VALUES ('signup_to_shopping',1,p_shopping_available),('signup_to_order_added',2,true),('claim_added_to_verified',3,true),('cashback_created_to_settled',4,true),('cashback_settled_to_funded',5,true),('available_to_withdrawal_requested',6,true),('withdrawal_requested_to_paid',7,true),('signup_to_withdrawal_paid',8,true)) v(key,ord,ok))
  SELECT k.key,k.ord,count(p.seconds) FILTER(WHERE p.seconds>=0),
    percentile_cont(.5) WITHIN GROUP(ORDER BY p.seconds) FILTER(WHERE p.seconds>=0)::numeric(20,2)::text,
    percentile_cont(.75) WITHIN GROUP(ORDER BY p.seconds) FILTER(WHERE p.seconds>=0)::numeric(20,2)::text,
    percentile_cont(.9) WITHIN GROUP(ORDER BY p.seconds) FILTER(WHERE p.seconds>=0)::numeric(20,2)::text,
    count(p.seconds) FILTER(WHERE p.seconds<0),CASE WHEN k.ok THEN 'available' ELSE 'unavailable' END
  FROM keys k LEFT JOIN pairs p ON p.key=k.key AND p.ok GROUP BY k.key,k.ord,k.ok ORDER BY k.ord
$$;

CREATE FUNCTION admin_actions_api.channel_funnel_diagnostics(p_start timestamptz,p_end timestamptz)
RETURNS TABLE(finding_code text,finding_ordinal integer,customer_count bigint,record_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
  WITH guard AS MATERIALIZED (SELECT admin_actions_api.assert_channel_funnel_range(p_start,p_end)),cohort AS (SELECT id FROM public.users CROSS JOIN guard WHERE created_at>=p_start AND created_at<p_end), findings AS (
    SELECT 'awaiting_observation_overdue' code,1 ord,c.user_id,c.id::text record FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id WHERE c.status='awaiting_order' AND c.verification_expires_at<clock_timestamp()
    UNION ALL SELECT 'expired_unverified',2,c.user_id,c.id::text FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id WHERE c.status='expired_unverified'
    UNION ALL SELECT 'cancelled_claim',3,c.user_id,c.id::text FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id WHERE c.status='cancelled'
    UNION ALL SELECT 'missing_provider_observation',4,c.user_id,c.id::text FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id WHERE NOT EXISTS(SELECT 1 FROM public.affiliate_orders a WHERE a.order_id=c.order_id)
    UNION ALL SELECT 'provider_currently_invalid',5,c.user_id,a.sub_order_id FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id JOIN public.affiliate_orders a ON a.order_id=c.order_id WHERE a.order_status='Invalid'
    UNION ALL SELECT 'verified_later_invalid',6,c.user_id,a.sub_order_id FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id JOIN public.affiliate_orders a ON a.order_id=c.order_id WHERE c.verified_at IS NOT NULL AND a.order_status='Invalid'
    UNION ALL SELECT 'cashback_cancelled_before_settlement',7,c.user_id,i.id::text FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id JOIN public.cashback_items i ON i.claim_id=c.id WHERE i.state='cancelled' AND i.settled_at IS NULL
    UNION ALL SELECT 'settled_unfunded_reversed',8,c.user_id,i.id::text FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id JOIN public.cashback_items i ON i.claim_id=c.id WHERE i.state='reversed' AND i.settled_at IS NOT NULL AND i.funded_at IS NULL
    UNION ALL SELECT 'lost_claim_to_verification',9,c.user_id,c.id::text FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id WHERE c.verified_at IS NULL
    UNION ALL SELECT 'lost_verification_to_tracked',10,c.user_id,c.id::text FROM public.cashback_claims c JOIN cohort u ON u.id=c.user_id WHERE c.verified_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cashback_items i WHERE i.claim_id=c.id)
  ) SELECT code,ord,count(DISTINCT user_id),count(DISTINCT record) FROM findings GROUP BY code,ord ORDER BY ord
$$;

CREATE FUNCTION admin_actions_api.channel_funnel_channels(
  p_start timestamptz,p_end timestamptz,p_attribution text,p_entry_channel text,p_source text,p_medium text,p_campaign text,
  p_advanced_dimension text,p_page integer,p_limit integer,p_shopping_available boolean
) RETURNS TABLE(entry_channel text,source text,medium text,campaign text,advanced_value text,signup_customers bigint,shopper_customers bigint,order_customers bigint,paid_customers bigint,signup_to_paid_rate text,total_groups bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
BEGIN
  PERFORM admin_actions_api.assert_channel_funnel_range(p_start,p_end);
  IF p_attribution NOT IN ('first','latest_meaningful') OR p_page<1 OR p_limit NOT BETWEEN 1 AND 50
    OR (p_entry_channel IS NOT NULL AND p_entry_channel NOT IN ('web','telegram'))
    OR (p_source IS NOT NULL AND p_source NOT IN ('google','tiktok','facebook','instagram','telegram','direct','other'))
    OR (p_medium IS NOT NULL AND p_medium NOT IN ('organic','social','paid_social','cpc','telegram','referral','direct','other'))
    OR (p_advanced_dimension IS NOT NULL AND p_advanced_dimension NOT IN ('content','term','landing_path','referrer_hostname')) THEN
    RAISE EXCEPTION 'invalid analytics filter' USING ERRCODE='22023';
  END IF;
  RETURN QUERY WITH cohort AS (
    SELECT m.* FROM admin_actions_api.customer_funnel_milestones_internal m WHERE m.signup_at>=p_start AND m.signup_at<p_end
  ), conversions AS (
    SELECT user_id,'signup' stage,signup_at conversion_at FROM cohort
    UNION ALL SELECT user_id,'shopper',shopping_at FROM cohort WHERE p_shopping_available AND shopping_at IS NOT NULL
    UNION ALL SELECT user_id,'order',order_added_at FROM cohort WHERE order_added_at IS NOT NULL
    UNION ALL SELECT user_id,'paid',withdrawal_paid_at FROM cohort WHERE withdrawal_paid_at IS NOT NULL
  ), attributed AS (
    SELECT c.user_id,c.stage,t.entry_channel,t.source,t.medium,t.campaign,
      CASE p_advanced_dimension WHEN 'content' THEN t.content WHEN 'term' THEN t.term WHEN 'landing_path' THEN t.landing_path WHEN 'referrer_hostname' THEN t.referrer_hostname END advanced_value
    FROM conversions c CROSS JOIN LATERAL public.customer_acquisition_attribution_at(c.user_id,c.conversion_at) a
    LEFT JOIN public.customer_acquisition_touches t ON t.id=CASE WHEN p_attribution='first' THEN a.first_touch_id ELSE coalesce(a.latest_meaningful_touch_id,a.first_touch_id) END
  ), filtered AS (
    SELECT * FROM attributed a WHERE (p_entry_channel IS NULL OR a.entry_channel=p_entry_channel) AND (p_source IS NULL OR a.source=p_source)
      AND (p_medium IS NULL OR a.medium=p_medium) AND (p_campaign IS NULL OR a.campaign=p_campaign)
  ), raw AS (
    SELECT coalesce(a.entry_channel,'unknown') ec,coalesce(a.source,'unknown') src,coalesce(a.medium,'unknown') med,coalesce(a.campaign,'unattributed') camp,coalesce(a.advanced_value,'') adv,
      count(DISTINCT a.user_id) FILTER(WHERE a.stage='signup') signups,count(DISTINCT a.user_id) FILTER(WHERE a.stage='shopper') shoppers,
      count(DISTINCT a.user_id) FILTER(WHERE a.stage='order') orders,count(DISTINCT a.user_id) FILTER(WHERE a.stage='paid') paid
    FROM filtered a GROUP BY 1,2,3,4,5
  ), privacy AS (
    SELECT CASE WHEN greatest(signups,shoppers,orders,paid)<5 THEN 'other' ELSE ec END ec,
      CASE WHEN greatest(signups,shoppers,orders,paid)<5 THEN 'other' ELSE src END src,
      CASE WHEN greatest(signups,shoppers,orders,paid)<5 THEN 'other' ELSE med END med,
      CASE WHEN greatest(signups,shoppers,orders,paid)<5 THEN 'other' ELSE camp END camp,
      CASE WHEN greatest(signups,shoppers,orders,paid)<5 THEN '' ELSE adv END adv,signups,shoppers,orders,paid FROM raw
  ), rolled AS (
    SELECT ec,src,med,camp,adv,sum(signups)::bigint signups,sum(shoppers)::bigint shoppers,sum(orders)::bigint orders,sum(paid)::bigint paid FROM privacy GROUP BY 1,2,3,4,5
  ) SELECT r.ec,r.src,r.med,r.camp,nullif(r.adv,''),r.signups,r.shoppers,r.orders,r.paid,
    CASE WHEN r.signups=0 THEN NULL ELSE round(r.paid::numeric/r.signups*100,2)::text END,count(*) OVER()
  FROM rolled r ORDER BY r.paid DESC,r.signups DESC,r.ec,r.src,r.med,r.camp,r.adv LIMIT p_limit OFFSET (p_page-1)*p_limit;
END $$;

ALTER FUNCTION admin_actions_api.assert_channel_funnel_range(timestamptz,timestamptz) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.channel_funnel_cohort(timestamptz,timestamptz,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.channel_funnel_events(timestamptz,timestamptz,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.channel_funnel_durations(timestamptz,timestamptz,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.channel_funnel_diagnostics(timestamptz,timestamptz) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.channel_funnel_channels(timestamptz,timestamptz,text,text,text,text,text,text,integer,integer,boolean) OWNER TO admin_action_executor;

REVOKE ALL ON FUNCTION admin_actions_api.assert_channel_funnel_range(timestamptz,timestamptz),admin_actions_api.channel_funnel_cohort(timestamptz,timestamptz,boolean),admin_actions_api.channel_funnel_events(timestamptz,timestamptz,boolean),admin_actions_api.channel_funnel_durations(timestamptz,timestamptz,boolean),admin_actions_api.channel_funnel_diagnostics(timestamptz,timestamptz),admin_actions_api.channel_funnel_channels(timestamptz,timestamptz,text,text,text,text,text,text,integer,integer,boolean) FROM PUBLIC,cashly_runtime,admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.channel_funnel_cohort(timestamptz,timestamptz,boolean),admin_actions_api.channel_funnel_events(timestamptz,timestamptz,boolean),admin_actions_api.channel_funnel_durations(timestamptz,timestamptz,boolean),admin_actions_api.channel_funnel_diagnostics(timestamptz,timestamptz),admin_actions_api.channel_funnel_channels(timestamptz,timestamptz,text,text,text,text,text,text,integer,integer,boolean) TO admin_readonly;
