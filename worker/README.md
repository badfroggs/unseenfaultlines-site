# Unseen Faultlines agent Worker

Serves generated Markdown pages and a keyword search of public content without paid services.

Deploy from the repository root:

```sh
npx wrangler@4 deploy --config worker/wrangler.json
```

The only route is `unseenfaultlines.com/*`. After deploying, make sure the route fails open:

```sh
curl -X PUT "https://api.cloudflare.com/client/v4/zones/d8c55528ad8e9c0a2eef2a50994c3810/workers/routes/ROUTE_ID" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"pattern":"unseenfaultlines.com/*","script":"unseenfaultlines-agents","request_limit_fail_open":true}'
```

To roll back, delete that route:

```sh
curl "https://api.cloudflare.com/client/v4/zones/d8c55528ad8e9c0a2eef2a50994c3810/workers/routes" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"
curl -X DELETE "https://api.cloudflare.com/client/v4/zones/d8c55528ad8e9c0a2eef2a50994c3810/workers/routes/ROUTE_ID" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"
```
