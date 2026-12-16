export async function GET() {
  // Dev review build (PUBLIC_DEV_SITE=1) asks every crawler to stay out.
  const dev = import.meta.env.PUBLIC_DEV_SITE === '1';
  const body = dev
    ? `User-agent: *\nDisallow: /\n`
    : `User-agent: *\nAllow: /\n\nSitemap: https://unseenfaultlines.com/sitemap.xml\n`;
  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
}
