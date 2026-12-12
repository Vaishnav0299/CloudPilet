# Least-privilege runtime policy for CloudPilot API server.
# API may create, read, update, and delete workspace cloud credentials under KV v2.

path "secret/data/workspaces/*" {
  capabilities = ["create", "read", "update", "delete"]
}

path "secret/metadata/workspaces/*" {
  capabilities = ["read", "delete", "list"]
}

path "auth/token/lookup-self" {
  capabilities = ["read"]
}

path "auth/token/renew-self" {
  capabilities = ["update"]
}
