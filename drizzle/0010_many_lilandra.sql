CREATE ROLE admin_action_executor NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE admin_actions LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT admin_action_executor TO neondb_owner;
--> statement-breakpoint
--> statement-breakpoint
CREATE SCHEMA "admin_actions_api";
--> statement-breakpoint
CREATE TABLE "admin_actions_api"."admin_action_audit" (
	"id" serial PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_subject" text NOT NULL,
	"actor_email" text,
	"actor_role" text NOT NULL,
	"action_type" text NOT NULL,
	"target_type" text NOT NULL,
	"target_reference" text,
	"request_id" text NOT NULL,
	"idempotency_key" text,
	"reason" text,
	"outcome" text NOT NULL,
	"before_state" text,
	"after_state" text,
	"error_category" text
);
--> statement-breakpoint
CREATE TABLE "admin_actions_api"."admin_action_idempotency" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_subject" text NOT NULL,
	"action_type" text NOT NULL,
	"target_type" text NOT NULL,
	"target_reference" text,
	"idempotency_key" text NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"request_id" text NOT NULL,
	"response_code" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER SCHEMA admin_actions_api OWNER TO admin_action_executor;
REVOKE ALL ON SCHEMA admin_actions_api FROM PUBLIC;
REVOKE CREATE ON SCHEMA admin_actions_api FROM PUBLIC;
GRANT USAGE ON SCHEMA admin_actions_api TO admin_actions;
ALTER TABLE admin_actions_api.admin_action_audit OWNER TO admin_action_executor;
ALTER TABLE admin_actions_api.admin_action_idempotency OWNER TO admin_action_executor;
REVOKE ALL ON TABLE admin_actions_api.admin_action_audit, admin_actions_api.admin_action_idempotency FROM PUBLIC, admin_actions;
REVOKE ALL ON SEQUENCE admin_actions_api.admin_action_audit_id_seq, admin_actions_api.admin_action_idempotency_id_seq FROM PUBLIC, admin_actions;
CREATE UNIQUE INDEX admin_action_idempotency_request_unique ON admin_actions_api.admin_action_idempotency (actor_subject, action_type, target_type, coalesce(target_reference, ''), idempotency_key);
