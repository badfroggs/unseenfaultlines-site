import { getCollection } from 'astro:content';

export async function GET(context: { site: URL | undefined }) {
  const site = (context.site?.toString() ?? 'https://unseenfaultlines.com').replace(/\/$/, '');
  const episodes = (await getCollection('episodes'))
    .filter((e) => e.data.privacy === 'public')
    .sort((a, b) => {
      const da = a.data.published_at ? new Date(a.data.published_at).getTime() : 0;
      const db = b.data.published_at ? new Date(b.data.published_at).getTime() : 0;
      return db - da;
    });

  const staticPages = ['/', '/episodes/', '/resources/', '/resource-map/'];
  const urls = [
    ...staticPages.map((p) => `  <url>\n    <loc>${site}${p}</loc>\n  </url>`),
    ...episodes.map((ep) => {
      const lastmod = ep.data.published_at
        ? `\n    <lastmod>${ep.data.published_at.slice(0, 10)}</lastmod>`
        : '';
      return `  <url>\n    <loc>${site}/episodes/${ep.data.slug}/</loc>${lastmod}\n  </url>`;
    }),
  ];

  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;

  return new Response(body, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
}
