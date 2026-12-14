CREATE TABLE "monitoring_alert_instances" (
	"workspace_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"state" text NOT NULL,
	"breaches" integer NOT NULL,
	"last_event" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"episode" integer NOT NULL,
	CONSTRAINT "monitoring_alert_instances_workspace_id_rule_id_pk" PRIMARY KEY("workspace_id","rule_id")
);
--> statement-breakpoint
ALTER TABLE "monitoring_alert_instances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "monitoring_alert_rules" (
	"workspace_id" text NOT NULL,
	"target_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"threshold" integer NOT NULL,
	"consecutive" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monitor_rule_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "monitor_target_rule" UNIQUE("target_id","kind")
);
--> statement-breakpoint
ALTER TABLE "monitoring_alert_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maintenance_windows" (
	"workspace_id" text NOT NULL,
	"target_id" text NOT NULL,
	"start" timestamp with time zone NOT NULL,
	"end" timestamp with time zone NOT NULL,
	CONSTRAINT "maintenance_windows_workspace_id_target_id_pk" PRIMARY KEY("workspace_id","target_id")
);
--> statement-breakpoint
ALTER TABLE "maintenance_windows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "monitoring_notifications" (
	"workspace_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"episode" integer NOT NULL,
	"event" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivery" text DEFAULT 'delivered' NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "monitor_event_once" UNIQUE("rule_id","episode","event")
);
--> statement-breakpoint
ALTER TABLE "monitoring_notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "monitoring_runs" (
	"workspace_id" text NOT NULL,
	"target_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"claim" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"heartbeat" timestamp with time zone DEFAULT now() NOT NULL,
	"observed_at" timestamp with time zone,
	"sample" jsonb,
	"duration_ms" integer,
	CONSTRAINT "monitor_run_key" UNIQUE("workspace_id","target_id","id"),
	CONSTRAINT "monitor_sample_time" UNIQUE("workspace_id","target_id","observed_at")
);
--> statement-breakpoint
ALTER TABLE "monitoring_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "monitoring_sources" (
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"definitions" jsonb NOT NULL,
	CONSTRAINT "monitoring_sources_workspace_id_kind_pk" PRIMARY KEY("workspace_id","kind")
);
--> statement-breakpoint
ALTER TABLE "monitoring_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "monitoring_targets" (
	"workspace_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"account_id" text,
	"resource_id" text,
	"external_resource" text,
	"external_account" text,
	"label" text NOT NULL,
	"interval_seconds" integer NOT NULL,
	"scenario" text DEFAULT 'normal' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_request" timestamp with time zone,
	"last_sample" timestamp with time zone,
	"status" text DEFAULT 'missing' NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "monitor_target_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "monitor_one_resource" UNIQUE("workspace_id","resource_id")
);
--> statement-breakpoint
ALTER TABLE "monitoring_targets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "uptime_monitors" (
	"workspace_id" text NOT NULL,
	"target_id" text NOT NULL,
	"origin" text NOT NULL,
	"timeout_ms" integer NOT NULL,
	"expected" integer NOT NULL,
	CONSTRAINT "uptime_monitors_workspace_id_target_id_pk" PRIMARY KEY("workspace_id","target_id"),
	CONSTRAINT "monitor_origin" UNIQUE("workspace_id","origin")
);
--> statement-breakpoint
ALTER TABLE "uptime_monitors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "uptime_check_results" (
	"workspace_id" text NOT NULL,
	"target_id" text NOT NULL,
	"run_id" text PRIMARY KEY NOT NULL,
	"code" integer,
	"latency_ms" integer,
	"available" boolean NOT NULL,
	"recovered" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "uptime_check_results" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "monitoring_alert_instances" ADD CONSTRAINT "monitoring_alert_instances_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_alert_instances" ADD CONSTRAINT "monitoring_alert_instances_workspace_id_rule_id_monitoring_alert_rules_workspace_id_id_fk" FOREIGN KEY ("workspace_id","rule_id") REFERENCES "public"."monitoring_alert_rules"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_alert_rules" ADD CONSTRAINT "monitoring_alert_rules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_alert_rules" ADD CONSTRAINT "monitoring_alert_rules_workspace_id_target_id_monitoring_targets_workspace_id_id_fk" FOREIGN KEY ("workspace_id","target_id") REFERENCES "public"."monitoring_targets"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_windows" ADD CONSTRAINT "maintenance_windows_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_windows" ADD CONSTRAINT "maintenance_windows_workspace_id_target_id_monitoring_targets_workspace_id_id_fk" FOREIGN KEY ("workspace_id","target_id") REFERENCES "public"."monitoring_targets"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_notifications" ADD CONSTRAINT "monitoring_notifications_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_notifications" ADD CONSTRAINT "monitoring_notifications_workspace_id_rule_id_monitoring_alert_rules_workspace_id_id_fk" FOREIGN KEY ("workspace_id","rule_id") REFERENCES "public"."monitoring_alert_rules"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_runs" ADD CONSTRAINT "monitoring_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_runs" ADD CONSTRAINT "monitoring_runs_workspace_id_target_id_monitoring_targets_workspace_id_id_fk" FOREIGN KEY ("workspace_id","target_id") REFERENCES "public"."monitoring_targets"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_sources" ADD CONSTRAINT "monitoring_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_targets" ADD CONSTRAINT "monitoring_targets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_targets" ADD CONSTRAINT "monitoring_targets_workspace_id_account_id_resource_id_cloud_resources_workspace_id_cloud_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","resource_id") REFERENCES "public"."cloud_resources"("workspace_id","cloud_account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitoring_targets" ADD CONSTRAINT "monitoring_targets_workspace_id_kind_monitoring_sources_workspace_id_kind_fk" FOREIGN KEY ("workspace_id","kind") REFERENCES "public"."monitoring_sources"("workspace_id","kind") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uptime_monitors" ADD CONSTRAINT "uptime_monitors_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uptime_monitors" ADD CONSTRAINT "uptime_monitors_workspace_id_target_id_monitoring_targets_workspace_id_id_fk" FOREIGN KEY ("workspace_id","target_id") REFERENCES "public"."monitoring_targets"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uptime_check_results" ADD CONSTRAINT "uptime_check_results_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uptime_check_results" ADD CONSTRAINT "uptime_check_results_workspace_id_target_id_run_id_monitoring_runs_workspace_id_target_id_id_fk" FOREIGN KEY ("workspace_id","target_id","run_id") REFERENCES "public"."monitoring_runs"("workspace_id","target_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "monitor_feed" ON "monitoring_notifications" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "monitor_active" ON "monitoring_runs" USING btree ("target_id") WHERE state in ('queued','running');--> statement-breakpoint
CREATE INDEX "monitor_history" ON "monitoring_runs" USING btree ("workspace_id","target_id","created_at");--> statement-breakpoint
CREATE INDEX "monitor_work" ON "monitoring_runs" USING btree ("state","heartbeat");--> statement-breakpoint
CREATE INDEX "monitor_due" ON "monitoring_targets" USING btree ("enabled","next_at");