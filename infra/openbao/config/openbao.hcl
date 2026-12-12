ui = false

storage "raft" {
  path    = "/openbao/file"
  node_id = "cloudpilot-bao-1"
}

listener "tcp" {
  address         = "0.0.0.0:8200"
  tls_cert_file   = "/openbao/certs/server.crt"
  tls_key_file    = "/openbao/certs/server.key"
  tls_min_version = "tls12"
}

api_addr     = "https://127.0.0.1:8200"
cluster_addr = "https://127.0.0.1:8201"
