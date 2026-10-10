-- Unified support inbox over the existing canonical support tables.
GRANT SELECT ON public.support_tickets,public.support_ticket_messages TO admin_action_executor;
GRANT SELECT(id,telegram_user_id) ON public.users TO admin_action_executor;
GRANT INSERT ON public.support_ticket_messages,public.support_delivery_outbox TO admin_action_executor;
GRANT SELECT(dedupe_key) ON public.support_delivery_outbox TO admin_action_executor;
GRANT UPDATE(status,updated_at,closed_at) ON public.support_tickets TO admin_action_executor;
GRANT USAGE,SELECT ON SEQUENCE public.support_ticket_messages_id_seq,public.support_delivery_outbox_id_seq TO admin_action_executor;

CREATE FUNCTION admin_actions_api.list_support_tickets(p_status text DEFAULT 'active',p_search text DEFAULT NULL,p_page integer DEFAULT 1,p_limit integer DEFAULT 25)
RETURNS TABLE(reference uuid,customer_reference text,category text,status text,latest_message_preview text,latest_message_direction text,created_at timestamptz,last_activity_at timestamptz,needs_attention boolean,total_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
WITH f AS MATERIALIZED (
 SELECT t.* FROM public.support_tickets t WHERE
 CASE p_status WHEN 'active' THEN t.status<>'closed' WHEN 'waiting_staff' THEN t.status='waiting_staff' WHEN 'waiting_customer' THEN t.status='waiting_customer' WHEN 'closed' THEN t.status='closed' WHEN 'all' THEN true ELSE false END
 AND (p_search IS NULL OR btrim(p_search)='' OR t.web_reference::text LIKE lower(btrim(p_search))||'%' OR 'C-'||lpad(t.user_id::text,8,'0')=upper(btrim(p_search)))
) SELECT f.web_reference,'C-'||lpad(f.user_id::text,8,'0'),f.category,f.status,
 left(regexp_replace(coalesce(m.body,''),'[[:space:]]+',' ','g'),160),m.direction,f.created_at,f.updated_at,f.status='waiting_staff',count(*) OVER()
 FROM f LEFT JOIN LATERAL(SELECT body,direction FROM public.support_ticket_messages WHERE ticket_id=f.id ORDER BY id DESC LIMIT 1)m ON true
 ORDER BY f.updated_at DESC,f.id DESC LIMIT least(greatest(coalesce(p_limit,25),1),50)
 OFFSET (greatest(coalesce(p_page,1),1)-1)*least(greatest(coalesce(p_limit,25),1),50);
$$;
CREATE FUNCTION admin_actions_api.read_support_ticket(p_reference uuid)
RETURNS TABLE(reference uuid,customer_reference text,category text,status text,created_at timestamptz,updated_at timestamptz,closed_at timestamptz,needs_attention boolean)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
 SELECT t.web_reference,'C-'||lpad(t.user_id::text,8,'0'),t.category,t.status,t.created_at,t.updated_at,t.closed_at,t.status='waiting_staff'
 FROM public.support_tickets t WHERE t.web_reference=p_reference LIMIT 1;
$$;
CREATE FUNCTION admin_actions_api.list_support_ticket_messages(p_reference uuid,p_after_sequence bigint DEFAULT 0,p_limit integer DEFAULT 200)
RETURNS TABLE(sequence bigint,direction text,source_surface text,body text,created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
 SELECT m.id::bigint,m.direction,CASE
  WHEN m.direction='customer_to_staff' AND m.source_reference IS NOT NULL THEN 'customer_web'
  WHEN m.direction='customer_to_staff' THEN 'customer_telegram'
  WHEN m.direction='staff_to_customer' AND m.source_reference IS NOT NULL THEN 'admin_web'
  ELSE 'admin_telegram' END,m.body,m.created_at
 FROM public.support_ticket_messages m JOIN public.support_tickets t ON t.id=m.ticket_id
 WHERE t.web_reference=p_reference AND m.id>greatest(coalesce(p_after_sequence,0),0)
 ORDER BY m.id LIMIT least(greatest(coalesce(p_limit,200),1),200);
$$;
ALTER FUNCTION admin_actions_api.list_support_tickets(text,text,integer,integer) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.read_support_ticket(uuid) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.list_support_ticket_messages(uuid,bigint,integer) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.list_support_tickets(text,text,integer,integer),admin_actions_api.read_support_ticket(uuid),admin_actions_api.list_support_ticket_messages(uuid,bigint,integer) FROM PUBLIC,admin_actions,cashly_runtime;
GRANT EXECUTE ON FUNCTION admin_actions_api.list_support_tickets(text,text,integer,integer),admin_actions_api.read_support_ticket(uuid),admin_actions_api.list_support_ticket_messages(uuid,bigint,integer) TO admin_readonly;

CREATE FUNCTION admin_actions_api.reply_support_ticket(p_reference uuid,p_body text,p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,p_idempotency_key text)
RETURNS TABLE(result_code text,resulting_status text,message_sequence bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE tid integer; old_status text; mid integer; idem integer;
BEGIN
 IF p_reference IS NULL OR length(btrim(coalesce(p_body,''))) NOT BETWEEN 1 AND 3000 OR p_actor_role NOT IN('support','operations') OR coalesce(length(p_actor_subject),0)<1 OR coalesce(length(p_request_id),0)<1 OR p_idempotency_key!~'^[A-Za-z0-9._:-]{16,128}$' THEN RAISE EXCEPTION 'invalid support reply' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('support-ticket:'||p_reference::text,0));
 SELECT id INTO idem FROM admin_actions_api.admin_action_idempotency WHERE actor_subject=p_actor_subject AND action_type='support_admin_reply' AND target_type='support_ticket' AND target_reference=p_reference::text AND idempotency_key=p_idempotency_key FOR UPDATE;
 IF idem IS NOT NULL THEN SELECT m.id,t.status INTO mid,old_status FROM public.support_tickets t LEFT JOIN public.support_ticket_messages m ON m.ticket_id=t.id AND m.direction='staff_to_customer' AND m.source_reference='web:'||p_idempotency_key WHERE t.web_reference=p_reference; RETURN QUERY SELECT 'duplicate',old_status,mid::bigint; RETURN; END IF;
 INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)VALUES(p_actor_subject,'support_admin_reply','support_ticket',p_reference::text,p_idempotency_key,'in_progress',p_request_id)RETURNING id INTO idem;
 SELECT id,status INTO tid,old_status FROM public.support_tickets WHERE web_reference=p_reference FOR UPDATE;
 IF tid IS NULL OR old_status='closed' THEN UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=CASE WHEN tid IS NULL THEN 404 ELSE 409 END,completed_at=clock_timestamp() WHERE id=idem; INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,outcome,before_state,error_category)VALUES(p_actor_subject,p_actor_email,p_actor_role,'support_admin_reply','support_ticket',p_reference::text,p_request_id,p_idempotency_key,'rejected',old_status,CASE WHEN tid IS NULL THEN 'not_found' ELSE 'closed' END); RETURN QUERY SELECT CASE WHEN tid IS NULL THEN 'not_found' ELSE 'closed' END,old_status,NULL::bigint; RETURN; END IF;
 INSERT INTO public.support_ticket_messages(ticket_id,direction,source_reference,body)VALUES(tid,'staff_to_customer','web:'||p_idempotency_key,btrim(p_body))RETURNING id INTO mid;
 UPDATE public.support_tickets SET status='waiting_customer',updated_at=clock_timestamp() WHERE id=tid;
 INSERT INTO public.support_delivery_outbox(ticket_id,message_id,delivery_type,dedupe_key)SELECT tid,mid,'staff_to_customer','support_message:staff:'||mid::text WHERE EXISTS(SELECT 1 FROM public.support_tickets t JOIN public.users u ON u.id=t.user_id WHERE t.id=tid AND u.telegram_user_id IS NOT NULL)ON CONFLICT(dedupe_key)DO NOTHING;
 INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,outcome,before_state,after_state)VALUES(p_actor_subject,p_actor_email,p_actor_role,'support_admin_reply','support_ticket',p_reference::text,p_request_id,p_idempotency_key,'completed',old_status,'waiting_customer');
 UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=clock_timestamp() WHERE id=idem;
 RETURN QUERY SELECT 'replied','waiting_customer',mid::bigint;
END $$;

CREATE FUNCTION admin_actions_api.close_support_ticket(p_reference uuid,p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text,p_confirmed boolean)
RETURNS TABLE(result_code text,resulting_status text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE tid integer; old_status text; idem integer;
BEGIN
 IF p_reference IS NULL OR p_actor_role NOT IN('support','operations') OR p_confirmed IS DISTINCT FROM true OR coalesce(length(p_actor_subject),0)<1 OR coalesce(length(p_request_id),0)<1 OR p_idempotency_key!~'^[A-Za-z0-9._:-]{16,128}$' OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'invalid support close' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('support-ticket:'||p_reference::text,0));
 SELECT id INTO idem FROM admin_actions_api.admin_action_idempotency WHERE actor_subject=p_actor_subject AND action_type='support_ticket_closed' AND target_type='support_ticket' AND target_reference=p_reference::text AND idempotency_key=p_idempotency_key FOR UPDATE;
 IF idem IS NOT NULL THEN SELECT status INTO old_status FROM public.support_tickets WHERE web_reference=p_reference; RETURN QUERY SELECT 'duplicate',old_status; RETURN; END IF;
 INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)VALUES(p_actor_subject,'support_ticket_closed','support_ticket',p_reference::text,p_idempotency_key,'in_progress',p_request_id)RETURNING id INTO idem;
 SELECT id,status INTO tid,old_status FROM public.support_tickets WHERE web_reference=p_reference FOR UPDATE;
 IF tid IS NULL OR old_status='closed' THEN UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=CASE WHEN tid IS NULL THEN 404 ELSE 409 END,completed_at=clock_timestamp() WHERE id=idem; INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,error_category)VALUES(p_actor_subject,p_actor_email,p_actor_role,'support_ticket_closed','support_ticket',p_reference::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'rejected',old_status,CASE WHEN tid IS NULL THEN 'not_found' ELSE 'already_closed' END); RETURN QUERY SELECT CASE WHEN tid IS NULL THEN 'not_found' ELSE 'already_closed' END,old_status; RETURN; END IF;
 UPDATE public.support_tickets SET status='closed',closed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=tid;
 INSERT INTO public.support_delivery_outbox(ticket_id,delivery_type,dedupe_key)SELECT tid,'closed_to_customer','support_closed:admin:'||p_idempotency_key WHERE EXISTS(SELECT 1 FROM public.support_tickets t JOIN public.users u ON u.id=t.user_id WHERE t.id=tid AND u.telegram_user_id IS NOT NULL)ON CONFLICT(dedupe_key)DO NOTHING;
 INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)VALUES(p_actor_subject,p_actor_email,p_actor_role,'support_ticket_closed','support_ticket',p_reference::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed',old_status,'closed'); UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=clock_timestamp()WHERE id=idem; RETURN QUERY SELECT 'closed','closed';
END $$;

CREATE FUNCTION admin_actions_api.reopen_support_ticket(p_reference uuid,p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text,p_confirmed boolean)
RETURNS TABLE(result_code text,resulting_status text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE tid integer; uid integer; old_status text; next_status text; idem integer; failure text;
BEGIN
 IF p_reference IS NULL OR p_actor_role NOT IN('support','operations') OR p_confirmed IS DISTINCT FROM true OR coalesce(length(p_actor_subject),0)<1 OR coalesce(length(p_request_id),0)<1 OR p_idempotency_key!~'^[A-Za-z0-9._:-]{16,128}$' OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'invalid support reopen' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('support-ticket:'||p_reference::text,0)); SELECT id INTO idem FROM admin_actions_api.admin_action_idempotency WHERE actor_subject=p_actor_subject AND action_type='support_ticket_reopened' AND target_type='support_ticket' AND target_reference=p_reference::text AND idempotency_key=p_idempotency_key FOR UPDATE;
 IF idem IS NOT NULL THEN SELECT status INTO old_status FROM public.support_tickets WHERE web_reference=p_reference; RETURN QUERY SELECT 'duplicate',old_status; RETURN; END IF;
 INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)VALUES(p_actor_subject,'support_ticket_reopened','support_ticket',p_reference::text,p_idempotency_key,'in_progress',p_request_id)RETURNING id INTO idem;
 SELECT id,user_id,status INTO tid,uid,old_status FROM public.support_tickets WHERE web_reference=p_reference FOR UPDATE; failure:=CASE WHEN tid IS NULL THEN 'not_found' WHEN old_status<>'closed' THEN 'not_closed' WHEN EXISTS(SELECT 1 FROM public.support_tickets WHERE user_id=uid AND status<>'closed' AND id<>tid)THEN 'another_active_ticket' END;
 IF failure IS NOT NULL THEN UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=CASE WHEN failure='not_found' THEN 404 ELSE 409 END,completed_at=clock_timestamp()WHERE id=idem; INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,error_category)VALUES(p_actor_subject,p_actor_email,p_actor_role,'support_ticket_reopened','support_ticket',p_reference::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'rejected',old_status,failure); RETURN QUERY SELECT failure,old_status; RETURN; END IF;
 SELECT CASE WHEN direction='staff_to_customer' THEN 'waiting_customer' ELSE 'waiting_staff' END INTO next_status FROM public.support_ticket_messages WHERE ticket_id=tid ORDER BY id DESC LIMIT 1; next_status:=coalesce(next_status,'waiting_staff'); UPDATE public.support_tickets SET status=next_status,closed_at=NULL,updated_at=clock_timestamp()WHERE id=tid;
 INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)VALUES(p_actor_subject,p_actor_email,p_actor_role,'support_ticket_reopened','support_ticket',p_reference::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed','closed',next_status); UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=clock_timestamp()WHERE id=idem; RETURN QUERY SELECT 'reopened',next_status;
END $$;

ALTER FUNCTION admin_actions_api.reply_support_ticket(uuid,text,text,text,text,text,text) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.close_support_ticket(uuid,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.reopen_support_ticket(uuid,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.reply_support_ticket(uuid,text,text,text,text,text,text),admin_actions_api.close_support_ticket(uuid,text,text,text,text,text,text,boolean),admin_actions_api.reopen_support_ticket(uuid,text,text,text,text,text,text,boolean) FROM PUBLIC,admin_readonly,cashly_runtime;
GRANT EXECUTE ON FUNCTION admin_actions_api.reply_support_ticket(uuid,text,text,text,text,text,text),admin_actions_api.close_support_ticket(uuid,text,text,text,text,text,text,boolean),admin_actions_api.reopen_support_ticket(uuid,text,text,text,text,text,text,boolean) TO admin_actions;

CREATE FUNCTION cashly_runtime_api.reply_support_ticket_from_telegram(p_topic_thread_id integer,p_source_message_id integer,p_body text,p_operator_reference text)
RETURNS TABLE(result_code text,ticket_reference uuid,message_sequence bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
DECLARE tid integer; ref uuid; old_status text; mid integer;
BEGIN
 IF p_topic_thread_id IS NULL OR p_topic_thread_id<1 OR p_source_message_id IS NULL OR p_source_message_id<1 OR length(btrim(coalesce(p_body,''))) NOT BETWEEN 1 AND 3000 OR p_operator_reference!~'^telegram:[1-9][0-9]{4,19}$' THEN RAISE EXCEPTION 'invalid telegram support reply' USING ERRCODE='22023'; END IF;
 SELECT id,web_reference,status INTO tid,ref,old_status FROM public.support_tickets WHERE topic_thread_id=p_topic_thread_id AND topic_state='ready' FOR UPDATE;
 IF tid IS NULL OR old_status='closed' THEN RETURN; END IF;
 SELECT id INTO mid FROM public.support_ticket_messages WHERE ticket_id=tid AND direction='staff_to_customer' AND source_message_id=p_source_message_id;
 IF mid IS NOT NULL THEN RETURN QUERY SELECT 'duplicate',ref,mid::bigint; RETURN; END IF;
 INSERT INTO public.support_ticket_messages(ticket_id,direction,source_message_id,body)VALUES(tid,'staff_to_customer',p_source_message_id,btrim(p_body))RETURNING id INTO mid;
 UPDATE public.support_tickets SET status='waiting_customer',updated_at=clock_timestamp()WHERE id=tid;
 INSERT INTO public.support_delivery_outbox(ticket_id,message_id,delivery_type,dedupe_key)SELECT tid,mid,'staff_to_customer','support_message:staff:'||mid::text WHERE EXISTS(SELECT 1 FROM public.support_tickets t JOIN public.users u ON u.id=t.user_id WHERE t.id=tid AND u.telegram_user_id IS NOT NULL)ON CONFLICT(dedupe_key)DO NOTHING;
 INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,outcome,before_state,after_state)VALUES(p_operator_reference,'telegram_support','support_admin_reply','support_ticket',ref::text,'telegram-message:'||p_source_message_id::text,'telegram:'||p_source_message_id::text,'completed',old_status,'waiting_customer');
 RETURN QUERY SELECT 'replied',ref,mid::bigint;
END $$;

CREATE FUNCTION cashly_runtime_api.close_support_ticket_from_telegram(p_topic_thread_id integer,p_source_message_id integer,p_operator_reference text)
RETURNS TABLE(result_code text,ticket_reference uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
DECLARE tid integer; ref uuid; old_status text;
BEGIN
 IF p_topic_thread_id IS NULL OR p_topic_thread_id<1 OR p_source_message_id IS NULL OR p_source_message_id<1 OR p_operator_reference!~'^telegram:[1-9][0-9]{4,19}$' THEN RAISE EXCEPTION 'invalid telegram support close' USING ERRCODE='22023'; END IF;
 SELECT id,web_reference,status INTO tid,ref,old_status FROM public.support_tickets WHERE topic_thread_id=p_topic_thread_id AND topic_state='ready' FOR UPDATE;
 IF tid IS NULL THEN RETURN; END IF; IF old_status='closed' THEN RETURN QUERY SELECT 'duplicate',ref; RETURN; END IF;
 UPDATE public.support_tickets SET status='closed',closed_at=clock_timestamp(),updated_at=clock_timestamp()WHERE id=tid;
 INSERT INTO public.support_delivery_outbox(ticket_id,delivery_type,dedupe_key)SELECT tid,'closed_to_customer','support_closed:telegram:'||p_source_message_id::text WHERE EXISTS(SELECT 1 FROM public.support_tickets t JOIN public.users u ON u.id=t.user_id WHERE t.id=tid AND u.telegram_user_id IS NOT NULL)ON CONFLICT(dedupe_key)DO NOTHING;
 INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,outcome,before_state,after_state)VALUES(p_operator_reference,'telegram_support','support_ticket_closed','support_ticket',ref::text,'telegram-message:'||p_source_message_id::text,'telegram:'||p_source_message_id::text,'completed',old_status,'closed');
 RETURN QUERY SELECT 'closed',ref;
END $$;
ALTER FUNCTION cashly_runtime_api.reply_support_ticket_from_telegram(integer,integer,text,text) OWNER TO admin_action_executor;
ALTER FUNCTION cashly_runtime_api.close_support_ticket_from_telegram(integer,integer,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION cashly_runtime_api.reply_support_ticket_from_telegram(integer,integer,text,text),cashly_runtime_api.close_support_ticket_from_telegram(integer,integer,text) FROM PUBLIC,admin_actions,admin_readonly;
GRANT EXECUTE ON FUNCTION cashly_runtime_api.reply_support_ticket_from_telegram(integer,integer,text,text),cashly_runtime_api.close_support_ticket_from_telegram(integer,integer,text) TO cashly_runtime;
