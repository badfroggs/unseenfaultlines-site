# Unseen Faultlines agent Worker

Serves generated Markdown pages, keyword search, a read-only MCP server and agent discovery documents for the public site, without paid services.

Worker: `unseenfaultlines-agents`. Only route: `unseenfaultlines.com/*` (route id `30d73b293505465b8e79192827455f7d`), set to fail open.

Handled by the Worker on unseenfaultlines.com:

- `Accept: text/markdown` content negotiation and `Vary: Accept` on HTML
- `GET /.well-known/search?q=`
- `POST /mcp` (Streamable HTTP, read-only tools `search_episodes` and `get_episode`), `GET /mcp/server-card`
- `/.well-known/api-catalog`, `/.well-known/poppy.json`, `/openapi.json`, `/.well-known/ard.json`, `/health` (content types and CORS)
- `/.well-known/oauth-protected-resource` returns a plain-text 404 because the site has no sign-in

The local Wrangler token on the box could not deploy Workers (no access), so deploys were done by uploading `worker/index.js` as an ES module with the Cloudflare API. With a token that has Workers Scripts edit permission:

```sh
npx wrangler@4 deploy --config worker/wrangler.json
```

Keep the route fail open after any deploy:

```sh
curl -X PUT "https://api.cloudflare.com/client/v4/zones/d8c55528ad8e9c0a2eef2a50994c3810/workers/routes/30d73b293505465b8e79192827455f7d" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"pattern":"unseenfaultlines.com/*","script":"unseenfaultlines-agents","request_limit_fail_open":true}'
```

## Related Cloudflare settings

- Response header rule `ef54a89e6a2b45b9b9b621cf154634f7` (ruleset `3054730c356848c5b928c866234dd1bf`) adds the homepage Link header.
- Response header rule `bbfb45f27df74d54887ddd9917fe1b4d` sets the AI catalog content type and CORS.
- DNS-AID records (all new, none replaced existing records):
  - `60e8c3d6073ab46c583a2192ae90014a` SVCB `agent.unseenfaultlines.com` `1 unseenfaultlines.com. alpn="h2,h3" port=443`
  - `e379359e618dda8048cc2139eebaf27c` TXT `agent.unseenfaultlines.com` `"alpn=h2,h3" "proto=mcp" "path=/mcp"`
  - `1468f156491dd0336c6b45e5643c5f29` SVCB `_mcp._agents.unseenfaultlines.com` `0 agent.unseenfaultlines.com.`
  - `44d8b4ac31b2e637b5ae13159d0de9ce` SVCB `_index._agents.unseenfaultlines.com` `1 unseenfaultlines.com. alpn="h2,h3" port=443`
  - `8a2313d6d88cc9ccd634f311e7ddf421` TXT `_index._agents.unseenfaultlines.com` `"alpn=h2,h3" "well-known=ai-catalog.json"`

## Rollback

1. Full rollback of the Worker: delete the route. GitHub Pages then serves the site directly, and Markdown negotiation, search, MCP and the Worker-set headers stop.

   ```sh
   curl "https://api.cloudflare.com/client/v4/zones/d8c55528ad8e9c0a2eef2a50994c3810/workers/routes" \
     -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"
   curl -X DELETE "https://api.cloudflare.com/client/v4/zones/d8c55528ad8e9c0a2eef2a50994c3810/workers/routes/30d73b293505465b8e79192827455f7d" \
     -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"
   ```

   Optionally delete the Worker: `DELETE /accounts/052db0b1c0a91a1b4ae8542a5a45083c/workers/scripts/unseenfaultlines-agents`.

2. Roll back only the MCP and discovery additions: redeploy the Worker from commit `4a8091e` (`git show 4a8091e:worker/index.js`).

3. Site files: revert commit `ec2c989` (MCP discovery files, /agents/ page, WebMCP script, AI catalog entries) and, if needed, `4a8091e`, then push to main.

4. Homepage Link header: set rule `ef54a89e6a2b45b9b9b621cf154634f7` back to
   `</.well-known/ai-catalog.json>; rel="ai-catalog", </llms.txt>; rel="describedby"; type="text/plain", </sitemap.xml>; rel="sitemap"`.

5. DNS-AID: delete the five DNS records listed above by id (`DELETE /zones/d8c55528ad8e9c0a2eef2a50994c3810/dns_records/<id>`).
