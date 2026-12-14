CREATE TABLE "allocation_rules" (
	"workspace_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer NOT NULL,
	"rule" jsonb NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "allocation_version" UNIQUE("workspace_id","name","version")
);
--> statement-breakpoint
ALTER TABLE "allocation_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"provider" text NOT NULL,
	"payer" text NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_owner" UNIQUE("workspace_id","id"),
	CONSTRAINT "billing_payer" UNIQUE("workspace_id","provider","payer")
);
--> statement-breakpoint
ALTER TABLE "billing_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_credits" (
	"workspace_id" text NOT NULL,
	"billing_id" text NOT NULL,
	"external_id" text NOT NULL,
	"currency" text NOT NULL,
	"balance" numeric(38, 9),
	"expires" date,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "billing_credits_billing_id_external_id_pk" PRIMARY KEY("billing_id","external_id")
);
--> statement-breakpoint
ALTER TABLE "billing_credits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_daily" (
	"workspace_id" text NOT NULL,
	"billing_id" text NOT NULL,
	"run_id" text NOT NULL,
	"currency" text NOT NULL,
	"billed" numeric(38, 9) NOT NULL,
	"effective" numeric(38, 9),
	"list" numeric(38, 9),
	"day" date NOT NULL,
	"estimated" boolean NOT NULL,
	CONSTRAINT "billing_daily_workspace_id_billing_id_day_pk" PRIMARY KEY("workspace_id","billing_id","day")
);
--> statement-breakpoint
ALTER TABLE "billing_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_invoices" (
	"workspace_id" text NOT NULL,
	"billing_id" text NOT NULL,
	"external_id" text NOT NULL,
	"currency" text NOT NULL,
	"total" numeric(38, 9) NOT NULL,
	"start" date NOT NULL,
	"end" date NOT NULL,
	"finalized" boolean NOT NULL,
	CONSTRAINT "billing_invoices_billing_id_external_id_pk" PRIMARY KEY("billing_id","external_id")
);
--> statement-breakpoint
ALTER TABLE "billing_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_mappings" (
	"workspace_id" text NOT NULL,
	"billing_id" text NOT NULL,
	"account_id" text NOT NULL,
	CONSTRAINT "billing_mappings_workspace_id_account_id_pk" PRIMARY KEY("workspace_id","account_id")
);
--> statement-breakpoint
ALTER TABLE "billing_mappings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_sync_runs" (
	"workspace_id" text NOT NULL,
	"billing_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"start" date NOT NULL,
	"end" date NOT NULL,
	"credential_version" integer NOT NULL,
	"pages" integer DEFAULT 0 NOT NULL,
	"cursor" text,
	"claim" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"heartbeat" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_run_key" UNIQUE("workspace_id","billing_id","id")
);
--> statement-breakpoint
ALTER TABLE "billing_sync_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"currency" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_sources" (
	"workspace_id" text NOT NULL,
	"billing_id" text NOT NULL,
	"refresh_hours" integer NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	"credential_version" integer DEFAULT 1 NOT NULL,
	"secret_ref" text,
	"last_success" timestamp with time zone,
	"coverage_start" date,
	"coverage_end" date,
	"status" text DEFAULT 'queued' NOT NULL,
	CONSTRAINT "billing_sources_workspace_id_billing_id_pk" PRIMARY KEY("workspace_id","billing_id")
);
--> statement-breakpoint
ALTER TABLE "billing_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "budget_alerts" (
	"workspace_id" text NOT NULL,
	"budget_id" text NOT NULL,
	"start" date NOT NULL,
	"end" date NOT NULL,
	"spent" numeric(38, 9),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"threshold" integer NOT NULL,
	"delivery" text DEFAULT 'delivered' NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "budget_once" UNIQUE("workspace_id","budget_id","start","threshold")
);
--> statement-breakpoint
ALTER TABLE "budget_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "budget_evaluations" (
	"workspace_id" text NOT NULL,
	"budget_id" text NOT NULL,
	"start" date NOT NULL,
	"end" date NOT NULL,
	"spent" numeric(38, 9),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"reason" text,
	"estimated" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "budget_evaluations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "budgets" (
	"workspace_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"limit" numeric(38, 9) NOT NULL,
	"scope" text NOT NULL,
	"target" text,
	"target_account" text,
	"start" date,
	"end" date,
	"thresholds" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_owner" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
ALTER TABLE "budgets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cost_anomalies" (
	"workspace_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text NOT NULL,
	"delta" numeric(38, 9) NOT NULL,
	"status" text NOT NULL,
	"day" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cost_anomalies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cost_forecasts" (
	"workspace_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text NOT NULL,
	"amount" numeric(38, 9) NOT NULL,
	"method" text NOT NULL,
	"start" date NOT NULL,
	"end" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cost_forecasts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cost_records" (
	"workspace_id" text NOT NULL,
	"billing_id" text NOT NULL,
	"run_id" text NOT NULL,
	"currency" text NOT NULL,
	"billed" numeric(38, 9) NOT NULL,
	"effective" numeric(38, 9),
	"list" numeric(38, 9),
	"source_id" text NOT NULL,
	"charge_start" date NOT NULL,
	"charge_end" date NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"category" text NOT NULL,
	"estimated" boolean NOT NULL,
	"service" text NOT NULL,
	"project" text,
	"region" text,
	"resource" text,
	"environment" text,
	"tags" jsonb NOT NULL,
	"quantity" numeric(38, 9),
	"unit" text,
	"invoice_id" text,
	"commitment_id" text,
	CONSTRAINT "cost_records_run_id_source_id_pk" PRIMARY KEY("run_id","source_id")
);
--> statement-breakpoint
ALTER TABLE "cost_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "exchange_rates" (
	"workspace_id" text NOT NULL,
	"date" date NOT NULL,
	"source" text NOT NULL,
	"target" text NOT NULL,
	"rate" numeric(38, 9) NOT NULL,
	"provenance" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchange_rates_workspace_id_date_source_target_pk" PRIMARY KEY("workspace_id","date","source","target")
);
--> statement-breakpoint
ALTER TABLE "exchange_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "notification_channels" (
	"workspace_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"secret_ref" text,
	"enabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notification_channels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cost_recommendations" (
	"workspace_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resource" text NOT NULL,
	"currency" text NOT NULL,
	"savings" numeric(38, 9),
	"evidence" jsonb NOT NULL,
	"status" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cost_recommendations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "allocation_rules" ADD CONSTRAINT "allocation_rules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_credits" ADD CONSTRAINT "billing_credits_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_credits" ADD CONSTRAINT "billing_credits_workspace_id_billing_id_billing_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","billing_id") REFERENCES "public"."billing_accounts"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_daily" ADD CONSTRAINT "billing_daily_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_daily" ADD CONSTRAINT "billing_daily_workspace_id_billing_id_run_id_billing_sync_runs_workspace_id_billing_id_id_fk" FOREIGN KEY ("workspace_id","billing_id","run_id") REFERENCES "public"."billing_sync_runs"("workspace_id","billing_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_workspace_id_billing_id_billing_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","billing_id") REFERENCES "public"."billing_accounts"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_mappings" ADD CONSTRAINT "billing_mappings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_mappings" ADD CONSTRAINT "billing_mappings_workspace_id_billing_id_billing_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","billing_id") REFERENCES "public"."billing_accounts"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_mappings" ADD CONSTRAINT "billing_mappings_workspace_id_account_id_cloud_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."cloud_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_sync_runs" ADD CONSTRAINT "billing_sync_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_sync_runs" ADD CONSTRAINT "billing_sync_runs_workspace_id_billing_id_billing_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","billing_id") REFERENCES "public"."billing_accounts"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_sources" ADD CONSTRAINT "billing_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_sources" ADD CONSTRAINT "billing_sources_workspace_id_billing_id_billing_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","billing_id") REFERENCES "public"."billing_accounts"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_alerts" ADD CONSTRAINT "budget_alerts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_alerts" ADD CONSTRAINT "budget_alerts_workspace_id_budget_id_budgets_workspace_id_id_fk" FOREIGN KEY ("workspace_id","budget_id") REFERENCES "public"."budgets"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_evaluations" ADD CONSTRAINT "budget_evaluations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_evaluations" ADD CONSTRAINT "budget_evaluations_workspace_id_budget_id_budgets_workspace_id_id_fk" FOREIGN KEY ("workspace_id","budget_id") REFERENCES "public"."budgets"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_workspace_id_target_account_billing_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","target_account") REFERENCES "public"."billing_accounts"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_anomalies" ADD CONSTRAINT "cost_anomalies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_forecasts" ADD CONSTRAINT "cost_forecasts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_records" ADD CONSTRAINT "cost_records_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_records" ADD CONSTRAINT "cost_records_workspace_id_billing_id_run_id_billing_sync_runs_workspace_id_billing_id_id_fk" FOREIGN KEY ("workspace_id","billing_id","run_id") REFERENCES "public"."billing_sync_runs"("workspace_id","billing_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_recommendations" ADD CONSTRAINT "cost_recommendations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_queue" ON "billing_sync_runs" USING btree ("status","heartbeat");--> statement-breakpoint
CREATE INDEX "billing_history" ON "billing_sync_runs" USING btree ("workspace_id","billing_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_active" ON "billing_sync_runs" USING btree ("billing_id") WHERE status in ('queued','running');--> statement-breakpoint
CREATE INDEX "billing_due" ON "billing_sources" USING btree ("next_at");--> statement-breakpoint
CREATE INDEX "budget_history" ON "budget_evaluations" USING btree ("workspace_id","budget_id","id");--> statement-breakpoint
CREATE INDEX "billing_cost_dates" ON "cost_records" USING btree ("workspace_id","charge_start","billing_id","run_id");--> statement-breakpoint
CREATE INDEX "billing_services" ON "cost_records" USING btree ("workspace_id","service","charge_start");