CREATE TABLE "account_credential_refs" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"secret_ref" text,
	"version" integer NOT NULL,
	"inventory_version" integer NOT NULL,
	"enabled" boolean NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "account_credential_refs_workspace_id_account_id_pk" PRIMARY KEY("workspace_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "operation_approvals" (
	"workspace_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"actor" text NOT NULL,
	"fingerprint" text NOT NULL,
	"decision" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operation_approvals_operation_id_pk" PRIMARY KEY("operation_id")
);
--> statement-breakpoint
CREATE TABLE "operation_attempts" (
	"workspace_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"phase" text NOT NULL,
	"result" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operation_events" (
	"workspace_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"actor" text,
	"code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operation_outbox" (
	"workspace_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"dead" boolean DEFAULT false NOT NULL,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operation_outbox_operation_id_pk" PRIMARY KEY("operation_id")
);
--> statement-breakpoint
CREATE TABLE "operation_policies" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"policy" jsonb NOT NULL,
	"revision" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "resource_dependencies" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"dependency_id" text NOT NULL,
	CONSTRAINT "resource_dependencies_workspace_id_resource_id_dependency_id_pk" PRIMARY KEY("workspace_id","resource_id","dependency_id")
);
--> statement-breakpoint
CREATE TABLE "resource_locks" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_locks_workspace_id_resource_id_pk" PRIMARY KEY("workspace_id","resource_id")
);
--> statement-breakpoint
CREATE TABLE "resource_operations" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"provider" text NOT NULL,
	"resource_name" text NOT NULL,
	"requested_by" text NOT NULL,
	"action" text NOT NULL,
	"params" jsonb NOT NULL,
	"preview" jsonb NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"request_hash" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"cost_confirmed" boolean NOT NULL,
	"credential_version" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "resource_protections" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"protection" jsonb NOT NULL,
	"revision" text NOT NULL,
	CONSTRAINT "resource_protections_workspace_id_resource_id_pk" PRIMARY KEY("workspace_id","resource_id")
);
--> statement-breakpoint
CREATE TABLE "resource_snapshots" (
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"configuration" jsonb NOT NULL,
	CONSTRAINT "resource_snapshots_operation_id_pk" PRIMARY KEY("operation_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "op_account_limit" ON "resource_locks" USING btree ("workspace_id","account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "op_lock_owner" ON "resource_locks" USING btree ("operation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "op_workspace_id" ON "resource_operations" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "op_request_key" ON "resource_operations" USING btree ("workspace_id","requested_by","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "account_workspace_id" ON "cloud_accounts" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "resource_workspace_account_id" ON "cloud_resources" USING btree ("workspace_id","cloud_account_id","id");--> statement-breakpoint
ALTER TABLE "account_credential_refs" ADD CONSTRAINT "account_credential_refs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_credential_refs" ADD CONSTRAINT "account_credential_refs_workspace_id_account_id_cloud_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."cloud_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_approvals" ADD CONSTRAINT "operation_approvals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_approvals" ADD CONSTRAINT "operation_approvals_actor_user_id_fk" FOREIGN KEY ("actor") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_approvals" ADD CONSTRAINT "operation_approvals_workspace_id_operation_id_resource_operations_workspace_id_id_fk" FOREIGN KEY ("workspace_id","operation_id") REFERENCES "public"."resource_operations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_attempts" ADD CONSTRAINT "operation_attempts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_attempts" ADD CONSTRAINT "operation_attempts_workspace_id_operation_id_resource_operations_workspace_id_id_fk" FOREIGN KEY ("workspace_id","operation_id") REFERENCES "public"."resource_operations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_events" ADD CONSTRAINT "operation_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_events" ADD CONSTRAINT "operation_events_workspace_id_operation_id_resource_operations_workspace_id_id_fk" FOREIGN KEY ("workspace_id","operation_id") REFERENCES "public"."resource_operations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_outbox" ADD CONSTRAINT "operation_outbox_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_outbox" ADD CONSTRAINT "operation_outbox_workspace_id_operation_id_resource_operations_workspace_id_id_fk" FOREIGN KEY ("workspace_id","operation_id") REFERENCES "public"."resource_operations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation_policies" ADD CONSTRAINT "operation_policies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_dependencies" ADD CONSTRAINT "resource_dependencies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_dependencies" ADD CONSTRAINT "resource_dependencies_workspace_id_account_id_resource_id_cloud_resources_workspace_id_cloud_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","resource_id") REFERENCES "public"."cloud_resources"("workspace_id","cloud_account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_dependencies" ADD CONSTRAINT "resource_dependencies_workspace_id_account_id_dependency_id_cloud_resources_workspace_id_cloud_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","dependency_id") REFERENCES "public"."cloud_resources"("workspace_id","cloud_account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_locks" ADD CONSTRAINT "resource_locks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_locks" ADD CONSTRAINT "resource_locks_workspace_id_account_id_resource_id_cloud_resources_workspace_id_cloud_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","resource_id") REFERENCES "public"."cloud_resources"("workspace_id","cloud_account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_locks" ADD CONSTRAINT "resource_locks_workspace_id_operation_id_resource_operations_workspace_id_id_fk" FOREIGN KEY ("workspace_id","operation_id") REFERENCES "public"."resource_operations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_operations" ADD CONSTRAINT "resource_operations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_operations" ADD CONSTRAINT "resource_operations_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_operations" ADD CONSTRAINT "resource_operations_workspace_id_account_id_cloud_accounts_workspace_id_id_fk" FOREIGN KEY ("workspace_id","account_id") REFERENCES "public"."cloud_accounts"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_operations" ADD CONSTRAINT "resource_operations_workspace_id_account_id_resource_id_cloud_resources_workspace_id_cloud_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","resource_id") REFERENCES "public"."cloud_resources"("workspace_id","cloud_account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_protections" ADD CONSTRAINT "resource_protections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_protections" ADD CONSTRAINT "resource_protections_workspace_id_account_id_resource_id_cloud_resources_workspace_id_cloud_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","resource_id") REFERENCES "public"."cloud_resources"("workspace_id","cloud_account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_snapshots" ADD CONSTRAINT "resource_snapshots_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_snapshots" ADD CONSTRAINT "resource_snapshots_workspace_id_account_id_resource_id_cloud_resources_workspace_id_cloud_account_id_id_fk" FOREIGN KEY ("workspace_id","account_id","resource_id") REFERENCES "public"."cloud_resources"("workspace_id","cloud_account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_snapshots" ADD CONSTRAINT "resource_snapshots_workspace_id_operation_id_resource_operations_workspace_id_id_fk" FOREIGN KEY ("workspace_id","operation_id") REFERENCES "public"."resource_operations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operation_attempts_order" ON "operation_attempts" USING btree ("operation_id","id");--> statement-breakpoint
CREATE INDEX "operation_events_order" ON "operation_events" USING btree ("operation_id","id");--> statement-breakpoint
CREATE INDEX "op_delivery_due" ON "operation_outbox" USING btree ("dead","next_at");--> statement-breakpoint
CREATE INDEX "op_workspace_history" ON "resource_operations" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "op_resource_history" ON "resource_operations" USING btree ("resource_id","created_at");--> statement-breakpoint
CREATE INDEX "op_status_age" ON "resource_operations" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "op_snapshot_resource" ON "resource_snapshots" USING btree ("resource_id","created_at");
