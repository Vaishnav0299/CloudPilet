# Least-privilege runtime policy for CloudPilot Worker.
# Workers may only read credentials needed for scheduled or manual resource sync.

path "secret/data/workspaces/*" {
  capabilities = ["read"]
}

path "auth/token/lookup-self" {
  capabilities = ["read"]
}

path "auth/token/renew-self" {
  capabilities = ["update"]
}
