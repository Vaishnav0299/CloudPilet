CREATE TABLE "security_control_results" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"run_id" text NOT NULL,
	"resource_id" text,
	"kind" text NOT NULL,
	"fingerprint" text NOT NULL,
	"rule_id" text NOT NULL,
	"rule_version" integer NOT NULL,
	"result" jsonb NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "security_control_results_run_id_fingerprint_pk" PRIMARY KEY("run_id","fingerprint")
);
--> statement-breakpoint
ALTER TABLE "security_control_results" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_finding_events" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finding_id" text,
	"run_id" text,
	"event" text NOT NULL,
	"reason" text,
	"actor" text,
	"notify" boolean DEFAULT false NOT NULL,
	"dedup" text NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "security_event_dedup" UNIQUE("workspace_id","dedup")
);
--> statement-breakpoint
ALTER TABLE "security_finding_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_exceptions" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finding_id" text NOT NULL,
	"episode" integer NOT NULL,
	"reason" text NOT NULL,
	"requester" text NOT NULL,
	"approver" text,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "security_exceptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_findings" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"run_id" text NOT NULL,
	"resource_id" text,
	"kind" text NOT NULL,
	"fingerprint" text NOT NULL,
	"rule_id" text NOT NULL,
	"rule_version" integer NOT NULL,
	"result" jsonb NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"severity" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_detected" timestamp with time zone NOT NULL,
	"episode" integer DEFAULT 1 NOT NULL,
	"operation_id" text,
	CONSTRAINT "security_finding_scope" UNIQUE("workspace_id","account_id","id"),
	CONSTRAINT "security_finding_hash" UNIQUE("workspace_id","fingerprint")
);
--> statement-breakpoint
ALTER TABLE "security_findings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_policies" (
	"workspace_id" text NOT NULL,
	"version" integer NOT NULL,
	"policy" jsonb NOT NULL,
	"actor" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_policies_workspace_id_version_pk" PRIMARY KEY("workspace_id","version")
);
--> statement-breakpoint
ALTER TABLE "security_policies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_rules" (
	"id" text NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"control" text NOT NULL,
	CONSTRAINT "security_rules_id_version_pk" PRIMARY KEY("id","version")
);
--> statement-breakpoint
ALTER TABLE "security_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_runs" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"trigger" text NOT NULL,
	"scenario" text NOT NULL,
	"revision" integer NOT NULL,
	"policy_version" integer NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"claim" text,
	"heartbeat" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"finished_at" timestamp with time zone,
	"reason" text,
	"identities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "security_run_scope" UNIQUE("workspace_id","account_id","id")
);
--> statement-breakpoint
ALTER TABLE "security_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_sources" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"hours" integer DEFAULT 0 NOT NULL,
	"scenario" text DEFAULT 'mixed' NOT NULL,
	"next_at" timestamp with time zone,
	"last_request" timestamp with time zone,
	CONSTRAINT "security_sources_workspace_id_account_id_pk" PRIMARY KEY("workspace_id","account_id")
);
--> statement-breakpoint
ALTER TABLE "security_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "security_control_results" ADD CONSTRAINT "security_control_results_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_control_results" ADD CONSTRAINT "security_control_results_workspace_id_account_id_run_id_security_runs_workspace_id_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","run_id") REFERENCES "public"."security_runs"("workspace_id","account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_control_results" ADD CONSTRAINT "security_control_results_rule_id_rule_version_security_rules_id_version_fk" FOREIGN KEY ("rule_id","rule_version") REFERENCES "public"."security_rules"("id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_control_results" ADD CONSTRAINT "security_control_results_workspace_id_account_id_resource_id_cloud_resources_workspace_id_cloud_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","resource_id") REFERENCES "public"."cloud_resources"("workspace_id","cloud_account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_finding_events" ADD CONSTRAINT "security_finding_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_finding_events" ADD CONSTRAINT "security_finding_events_workspace_id_account_id_cloud_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."cloud_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_finding_events" ADD CONSTRAINT "security_finding_events_workspace_id_account_id_finding_id_security_findings_workspace_id_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","finding_id") REFERENCES "public"."security_findings"("workspace_id","account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_finding_events" ADD CONSTRAINT "security_finding_events_workspace_id_account_id_run_id_security_runs_workspace_id_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","run_id") REFERENCES "public"."security_runs"("workspace_id","account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_exceptions" ADD CONSTRAINT "security_exceptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_exceptions" ADD CONSTRAINT "security_exceptions_workspace_id_account_id_finding_id_security_findings_workspace_id_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","finding_id") REFERENCES "public"."security_findings"("workspace_id","account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_findings" ADD CONSTRAINT "security_findings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_findings" ADD CONSTRAINT "security_findings_workspace_id_account_id_run_id_security_runs_workspace_id_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","run_id") REFERENCES "public"."security_runs"("workspace_id","account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_findings" ADD CONSTRAINT "security_findings_rule_id_rule_version_security_rules_id_version_fk" FOREIGN KEY ("rule_id","rule_version") REFERENCES "public"."security_rules"("id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_findings" ADD CONSTRAINT "security_findings_workspace_id_account_id_resource_id_cloud_resources_workspace_id_cloud_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","resource_id") REFERENCES "public"."cloud_resources"("workspace_id","cloud_account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_findings" ADD CONSTRAINT "security_findings_workspace_id_operation_id_resource_operations_workspace_id_id_fk" FOREIGN KEY ("workspace_id","operation_id") REFERENCES "public"."resource_operations"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_policies" ADD CONSTRAINT "security_policies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_runs" ADD CONSTRAINT "security_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_runs" ADD CONSTRAINT "security_runs_workspace_id_account_id_security_sources_workspace_id_account_id_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."security_sources"("workspace_id","account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_runs" ADD CONSTRAINT "security_runs_workspace_id_policy_version_security_policies_workspace_id_version_fk" FOREIGN KEY ("workspace_id","policy_version") REFERENCES "public"."security_policies"("workspace_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_sources" ADD CONSTRAINT "security_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_sources" ADD CONSTRAINT "security_sources_workspace_id_account_id_cloud_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."cloud_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "security_result_scope" ON "security_control_results" USING btree ("workspace_id","account_id","run_id");--> statement-breakpoint
CREATE INDEX "security_notice_feed" ON "security_finding_events" USING btree ("workspace_id","notify","created_at");--> statement-breakpoint
CREATE INDEX "security_expiration" ON "security_exceptions" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "security_open_exception" ON "security_exceptions" USING btree ("workspace_id","finding_id") WHERE status in ('pending','approved');--> statement-breakpoint
CREATE INDEX "security_finding_filter" ON "security_findings" USING btree ("workspace_id","status","severity","last_detected");--> statement-breakpoint
CREATE UNIQUE INDEX "security_active_account" ON "security_runs" USING btree ("workspace_id","account_id") WHERE state in ('queued','running');--> statement-breakpoint
CREATE UNIQUE INDEX "security_workspace_claim" ON "security_runs" USING btree ("workspace_id") WHERE state='running';--> statement-breakpoint
CREATE INDEX "security_runs_ready" ON "security_runs" USING btree ("state","heartbeat");--> statement-breakpoint
CREATE INDEX "security_runs_history" ON "security_runs" USING btree ("workspace_id","account_id","created_at");--> statement-breakpoint
CREATE INDEX "security_due" ON "security_sources" USING btree ("next_at");