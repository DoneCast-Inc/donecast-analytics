#!/bin/sh

# abort on any non-zero exit code
set -e

# ensure required environment variables are defined
if [ -z "$INSTANCE" ] || [ -z "$CF_ACCOUNT_ID" ] || [ -z "$CF_API_TOKEN" ] || [ -z "$CF_CUSTOM_DOMAIN" ] || [ -z "$CF_BACKEND_DO_NAMESPACE" ] || [ -z "$CF_BACKEND_SQL_DO_NAMESPACE" ] || [ -z "$CF_SCRIPT_NAME" ]; then
  echo "\$INSTANCE, \$CF_ACCOUNT_ID, \$CF_API_TOKEN, \$CF_CUSTOM_DOMAIN, \$CF_BACKEND_DO_NAMESPACE, \$CF_BACKEND_SQL_DO_NAMESPACE, and \$CF_SCRIPT_NAME are required"
  exit 1
fi

# install deno
DENO_VERSION="v1.46.3"
DENOFLARE_VERSION="cebd786cf79a2f1c24736ac706a1b5f54b42949d"
curl -fsSL https://deno.land/x/install/install.sh | DENO_INSTALL=./deno-$DENO_VERSION sh -s $DENO_VERSION

# exit early if already deployed — unless this is a forced (dispatch) deploy,
# whose purpose is to rebind rotated secrets on an unchanged SHA
if [ -n "$DEPLOY_SHA" ] && [ "${FORCE_DEPLOY:-false}" != "true" ]; then
  echo "DEPLOY_SHA: $DEPLOY_SHA"
  DEPLOYED_SHA=$(echo "try { console.log(JSON.parse(await (await fetch('https://$CF_CUSTOM_DOMAIN/info.json')).text()).deploySha) } catch {}" | ./deno-$DENO_VERSION/bin/deno run --allow-net -)
  if [ "$DEPLOY_SHA" = "$DEPLOYED_SHA" ]; then
    echo "already deployed on $CF_CUSTOM_DOMAIN"
    exit 0
  fi
  echo "DEPLOYED_SHA: $DEPLOYED_SHA"
fi

# In prod, refuse to deploy without a real admin token set. An unset ADMIN_TOKENS
# secret falls back to the literal 'optional' (see .github/workflows/deploy-on-push.yml),
# which binds a placeholder admin token — every provisioning POST to
# /api/1/notifications then 403s as "unknown user". Fail loudly here instead of
# shipping a silent outage.
if [ "$INSTANCE" = "prod" ] && { [ -z "$ADMIN_TOKENS" ] || [ "$ADMIN_TOKENS" = "optional" ]; }; then
  echo "ERROR: ADMIN_TOKENS is unset or a placeholder for a prod deploy (value: '${ADMIN_TOKENS:-<empty>}')." >&2
  echo "Refusing to bind a placeholder admin token set. Set the ADMIN_TOKENS GitHub secret, then re-run:" >&2
  echo "  Actions -> 'Deploy on push' -> Run workflow (a manual dispatch force-redeploys and rebinds the rotated secret)." >&2
  exit 1
fi

if [ "$INSTANCE" = "prod" ] && [ -z "$(printf '%s' "$ORIGIN_SHARED_SECRET" | tr -d '[:space:]')" ]; then
  echo "ERROR: ORIGIN_SHARED_SECRET is unset or blank for a prod deploy." >&2
  echo "Refusing to deploy without the origin shared secret binding (card #1316)." >&2
  exit 1
fi

# run unit tests as a sanity check
NO_COLOR=1 DENO_VERSION=$DENO_VERSION DENOFLARE_VERSION=${DENOFLARE_VERSION} ./deno-$DENO_VERSION/bin/deno test --allow-read

# Diagnostic: confirm a rotation actually carried tokens (counts only — never values).
_admin_count=$(printf '%s' "$ADMIN_TOKENS" | tr ',' '\n' | sed '/^[[:space:]]*$/d' | wc -l | tr -d ' ')
_preview_count=$(printf '%s' "$PREVIEW_TOKENS" | tr ',' '\n' | sed '/^[[:space:]]*$/d' | wc -l | tr -d ' ')
echo "binding $_admin_count admin token(s), $_preview_count preview token(s)"

# denoflare push the worker script to cloudflare
NO_COLOR=1 DENO_VERSION=$DENO_VERSION DENOFLARE_VERSION=${DENOFLARE_VERSION} ./deno-$DENO_VERSION/bin/deno run --allow-all https://raw.denoflare.dev/skymethod/denoflare/$DENOFLARE_VERSION/cli/cli.ts \
push ./worker/worker.ts --account-id $CF_ACCOUNT_ID --api-token $CF_API_TOKEN --custom-domain $CF_CUSTOM_DOMAIN --name $CF_SCRIPT_NAME \
--compatibility-date 2022-11-30 \
--compatibility-flag cache_option_enabled \
--text-binding instance:$INSTANCE \
--text-binding deployTime:$(date -u +"%Y-%m-%dT%H:%M:%SZ") \
--text-binding deployRepositoryUrl:$DEPLOY_REPOSITORY_URL \
--text-binding deploySha:$DEPLOY_SHA \
--text-binding deployFrom:$DEPLOY_FROM \
--text-binding origin:https://$CF_CUSTOM_DOMAIN \
--do-namespace-binding backendNamespace:$CF_BACKEND_DO_NAMESPACE:BackendDO:backend=sql \
--do-namespace-binding backendSqlNamespace:$CF_BACKEND_SQL_DO_NAMESPACE:BackendSqlDO:backend=sql \
--secret-binding adminTokens:$ADMIN_TOKENS \
--secret-binding previewTokens:$PREVIEW_TOKENS \
${REDIRECT_LOG_NOTIFICATION_DELAY_SECONDS:+--text-binding redirectLogNotificationDelaySeconds:$REDIRECT_LOG_NOTIFICATION_DELAY_SECONDS} \
${CF_AE_DATASET:+--ae-dataset-binding dataset1:$CF_AE_DATASET} \
${PRODUCTION_DOMAIN:+--text-binding productionDomain:$PRODUCTION_DOMAIN} \
${CF_ANALYTICS_TOKEN:+--text-binding cfAnalyticsToken:$CF_ANALYTICS_TOKEN} \
${TURNSTILE_SITEKEY:+--text-binding turnstileSitekey:$TURNSTILE_SITEKEY} \
${TURNSTILE_SECRET_KEY:+--secret-binding turnstileSecretKey:$TURNSTILE_SECRET_KEY} \
${PODCAST_INDEX_CREDENTIALS:+--secret-binding podcastIndexCredentials:$PODCAST_INDEX_CREDENTIALS} \
${BLOBS_BUCKET:+--r2-bucket-binding blobsBucket:$BLOBS_BUCKET} \
${RO_BLOBS_BUCKET:+--r2-bucket-binding roBlobsBucket:$RO_BLOBS_BUCKET} \
${RO_RPC_CLIENT_PARAMS:+--text-binding roRpcClientParams:$RO_RPC_CLIENT_PARAMS} \
${KV_NAMESPACE:+--kv-namespace-binding kvNamespace:$KV_NAMESPACE} \
${QUEUE1_NAME:+--queue-binding queue1:$QUEUE1_NAME} \
${QUEUE1_NAME:+--text-binding queue1Name:$QUEUE1_NAME} \
${QUEUE2_NAME:+--queue-binding queue2:$QUEUE2_NAME} \
${QUEUE2_NAME:+--text-binding queue2Name:$QUEUE2_NAME} \
${DEBUG_WEBHOOK_URL:+--secret-binding debugWebhookUrl:$DEBUG_WEBHOOK_URL} \
${BASELIME_EVENTS_URL:+--text-binding baselimeEventsUrl:$BASELIME_EVENTS_URL} \
${BASELIME_API_KEY:+--secret-binding baselimeApiKey:$BASELIME_API_KEY} \
${LIMITER_1:+--ratelimit-binding limiter1:$LIMITER_1} \
${XFETCHER:+--secret-binding xfetcher:$XFETCHER} \
${ORIGIN_SHARED_SECRET:+--secret-binding} ${ORIGIN_SHARED_SECRET:+"originSharedSecret:$ORIGIN_SHARED_SECRET"}