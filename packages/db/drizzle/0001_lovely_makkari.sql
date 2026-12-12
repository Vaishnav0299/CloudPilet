ALTER TABLE "cloud_accounts" ADD COLUMN "credential_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "cloud_accounts" ADD COLUMN "scope_statuses" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cloud_resources" ADD COLUMN "provider_resource_type" text;--> statement-breakpoint
ALTER TABLE "cloud_resources" ADD COLUMN "parent_external_id" text;--> statement-breakpoint
ALTER TABLE "cloud_resources" ADD COLUMN "scope_key" text;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN "credential_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN "service_results" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "cloud_resources_account_scope_idx" ON "cloud_resources" USING btree ("cloud_account_id","scope_key");--> statement-breakpoint
CREATE INDEX "cloud_resources_workspace_provider_type_idx" ON "cloud_resources" USING btree ("workspace_id","provider_id","provider_resource_type");