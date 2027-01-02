import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The digest is computed at build time from the published skill file.
export async function GET() {
  const name = 'research-unseen-faultlines';
  const path = `.well-known/agent-skills/${name}/SKILL.md`;
  const content = readFileSync(join(process.cwd(), 'public', path));
  const index = {
    $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    skills: [
      {
        name,
        type: 'skill-md',
        description:
          'Find and cite Unseen Faultlines documentary episodes and their primary sources about US infrastructure, public institutions, and the public record.',
        url: `https://unseenfaultlines.com/${path}`,
        digest: `sha256:${createHash('sha256').update(content).digest('hex')}`,
      },
    ],
  };
  return new Response(JSON.stringify(index, null, 2) + '\n', {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
