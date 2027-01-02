export async function GET() {
  // Dev review build (PUBLIC_DEV_SITE=1) asks every crawler to stay out.
  const dev = import.meta.env.PUBLIC_DEV_SITE === '1';
  // AI search, answer-engine and training crawlers are explicitly welcome (AgentReady, Dec 24, 2026).
  const aiCrawlers = [
    'GPTBot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'ClaudeBot',
    'Claude-User',
    'Claude-SearchBot',
    'anthropic-ai',
    'PerplexityBot',
    'Perplexity-User',
    'Google-Extended',
    'Googlebot',
    'Bingbot',
    'Applebot',
    'Applebot-Extended',
    'meta-externalagent',
    'Amazonbot',
    'DuckAssistBot',
    'MistralAI-User',
    'Bytespider',
    'CCBot',
  ];
  const body = dev
    ? `User-agent: *\nDisallow: /\n`
    : `User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\n\n` +
      `# AI crawlers and answer engines are welcome\n` +
      aiCrawlers.map((b) => `User-agent: ${b}\nAllow: /\n`).join('\n') +
      `\nSitemap: https://unseenfaultlines.com/sitemap.xml\n`;
  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
}
