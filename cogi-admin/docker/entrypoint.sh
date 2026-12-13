#!/bin/sh
set -eu

file_env() {
  var_name="$1"
  file_name="${var_name}_FILE"
  default_value="${2-}"

  current_value="$(printenv "$var_name" || true)"
  file_value_path="$(printenv "$file_name" || true)"

  if [ -n "$current_value" ] && [ -n "$file_value_path" ]; then
    echo "ERROR: both $var_name and $file_name are set" >&2
    exit 1
  fi

  if [ -n "$file_value_path" ]; then
    if [ ! -r "$file_value_path" ]; then
      echo "ERROR: cannot read file from $file_name=$file_value_path" >&2
      exit 1
    fi
    current_value="$(cat "$file_value_path")"
  fi

  if [ -z "$current_value" ] && [ -n "$default_value" ]; then
    current_value="$default_value"
  fi

  export "$var_name=$current_value"
  unset "$file_name"
}

require_env() {
  required_name="$1"
  required_value="$(printenv "$required_name" || true)"
  if [ -z "$required_value" ]; then
    echo "ERROR: required env $required_name is not set" >&2
    exit 1
  fi
}

file_env DATABASE_PASSWORD
file_env APP_KEYS
file_env API_TOKEN_SALT
file_env ADMIN_JWT_SECRET
file_env TRANSFER_TOKEN_SALT
file_env JWT_SECRET
file_env ENCRYPTION_KEY

require_env DATABASE_CLIENT
require_env DATABASE_HOST
require_env DATABASE_PORT
require_env DATABASE_NAME
require_env DATABASE_USERNAME
require_env DATABASE_PASSWORD
require_env APP_KEYS
require_env API_TOKEN_SALT
require_env ADMIN_JWT_SECRET
require_env TRANSFER_TOKEN_SALT
require_env JWT_SECRET
require_env ENCRYPTION_KEY

exec "$@"
