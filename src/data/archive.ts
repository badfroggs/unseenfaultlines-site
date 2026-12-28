/**
 * Editorial archive groupings and related-investigation links for the preview.
 * System summaries describe only what the grouped episodes themselves cover.
 * Related-link anchors use the tracked phrases only where they name that episode.
 */

export interface ArchiveSystem {
  id: string;
  title: string;
  summary: string;
  slugs: string[];
}

export const archiveSystems: ArchiveSystem[] = [
  {
    id: 'power-grid',
    title: 'Power Grid',
    summary: 'Blackouts, near-misses, and the federal record on how the electric grid fails and how long it takes to restore.',
    slugs: [
      'the-federal-study-on-9-substations-that-could-darken-america',
      'ohio-2-14-p-m-the-alarm-that-failed-quietly',
      'eleven-months-in-the-dark',
      'texas-was-4-minutes-and-37-seconds-from-a-total-blackout-here-s-why',
    ],
  },
  {
    id: 'dams-levees-water',
    title: 'Dams, Levees & Water Systems',
    summary: 'Spillways and Delta levees, and the public record of the water systems California depends on.',
    slugs: [
      'oroville-3-44-p-m-188-000-told-to-leave',
      'the-levee-that-failed-on-a-sunny-day',
      'these-levees-sit-below-sea-level-most-of-california-depends-on-them',
    ],
  },
  {
    id: 'wildfires-utility-risk',
    title: 'Wildfires & Utility Risk',
    summary: 'A power-line failure above Paradise, and the insurance assessment that followed later California fires.',
    slugs: [
      'the-1921-hook-above-paradise',
      'california-s-fair-plan-nearly-ran-out-of-money',
    ],
  },
  {
    id: 'public-oversight',
    title: 'Public Oversight & Institutions',
    summary: 'Agency files, audits, and declassified reports on how public institutions were watched, and what the record shows.',
    slugs: [
      'denied-until-declassified',
      'who-s-auditing-your-social-security',
      'who-decided-what-you-were-allowed-to-see',
      'project-azorian-howard-hughes-and-the-cia-s-secret-submarine-lift',
    ],
  },
];

export interface RelatedLink {
  slug: string;
  anchor: string;
  context: string;
}

export const relatedInvestigations: Record<string, RelatedLink[]> = {
  'texas-was-4-minutes-and-37-seconds-from-a-total-blackout-here-s-why': [
    {
      slug: 'ohio-2-14-p-m-the-alarm-that-failed-quietly',
      anchor: '2003 Northeast Blackout documentary',
      context: 'August 14, 2003, when alarm software in a FirstEnergy control room stopped working and an estimated 50 million people lost power.',
    },
    {
      slug: 'the-federal-study-on-9-substations-that-could-darken-america',
      anchor: 'The federal study on 9 substations',
      context: 'A 2013 FERC analysis that found disabling as few as nine critical substations could cause a coast-to-coast blackout.',
    },
    {
      slug: 'eleven-months-in-the-dark',
      anchor: 'Puerto Rico after Hurricane Maria',
      context: 'The eleven-month blackout that followed Maria\'s landfall on September 20, 2017.',
    },
  ],
  'eleven-months-in-the-dark': [
    {
      slug: 'texas-was-4-minutes-and-37-seconds-from-a-total-blackout-here-s-why',
      anchor: 'Texas, February 2021',
      context: 'The Texas grid came within 4 minutes and 37 seconds of a possible total blackout.',
    },
    {
      slug: 'ohio-2-14-p-m-the-alarm-that-failed-quietly',
      anchor: '2003 Northeast Blackout documentary',
      context: 'The August 14, 2003 blackout across eight states and one Canadian province.',
    },
    {
      slug: 'the-federal-study-on-9-substations-that-could-darken-america',
      anchor: 'The federal study on 9 substations',
      context: 'How a 2013 federal analysis treated a small set of critical transformer substations.',
    },
  ],
  'ohio-2-14-p-m-the-alarm-that-failed-quietly': [
    {
      slug: 'the-federal-study-on-9-substations-that-could-darken-america',
      anchor: 'The federal study on 9 substations',
      context: 'The later episode follows the 2003 blackout alongside FERC\'s 2013 substation analysis.',
    },
    {
      slug: 'texas-was-4-minutes-and-37-seconds-from-a-total-blackout-here-s-why',
      anchor: 'Texas, February 2021',
      context: 'A separate grid emergency, when Texas came within 4 minutes and 37 seconds of a possible total blackout.',
    },
    {
      slug: 'eleven-months-in-the-dark',
      anchor: 'Puerto Rico after Hurricane Maria',
      context: 'GAO described the outage after September 20, 2017, as the longest blackout in U.S. history.',
    },
  ],
  'the-federal-study-on-9-substations-that-could-darken-america': [
    {
      slug: 'ohio-2-14-p-m-the-alarm-that-failed-quietly',
      anchor: '2003 Northeast Blackout documentary',
      context: 'One of the grid failures this episode follows through the public record.',
    },
    {
      slug: 'texas-was-4-minutes-and-37-seconds-from-a-total-blackout-here-s-why',
      anchor: 'Texas, February 2021',
      context: 'The February 2021 cold-weather emergency, also followed in this episode.',
    },
    {
      slug: 'eleven-months-in-the-dark',
      anchor: 'Puerto Rico after Hurricane Maria',
      context: 'The long restoration after the island\'s grid went dark in September 2017.',
    },
  ],
  'these-levees-sit-below-sea-level-most-of-california-depends-on-them': [
    {
      slug: 'the-levee-that-failed-on-a-sunny-day',
      anchor: 'Upper Jones Tract, June 3, 2004',
      context: 'A Delta levee that failed in clear, dry weather, with no storm.',
    },
    {
      slug: 'oroville-3-44-p-m-188-000-told-to-leave',
      anchor: 'Oroville Dam spillway failure documentary',
      context: 'February 2017, when about 188,000 people below Oroville Dam were told to leave.',
    },
  ],
  'the-levee-that-failed-on-a-sunny-day': [
    {
      slug: 'these-levees-sit-below-sea-level-most-of-california-depends-on-them',
      anchor: 'The Sacramento-San Joaquin Delta levees',
      context: 'Farmland held back by earthen levees, some of it as much as 25 feet below the water.',
    },
    {
      slug: 'oroville-3-44-p-m-188-000-told-to-leave',
      anchor: 'Oroville Dam spillway failure documentary',
      context: 'The February 2017 spillway failure upstream of the communities told to evacuate.',
    },
  ],
  'oroville-3-44-p-m-188-000-told-to-leave': [
    {
      slug: 'the-levee-that-failed-on-a-sunny-day',
      anchor: 'Upper Jones Tract, June 3, 2004',
      context: 'A Sacramento-San Joaquin Delta levee that failed on a clear, dry morning.',
    },
    {
      slug: 'these-levees-sit-below-sea-level-most-of-california-depends-on-them',
      anchor: 'The Sacramento-San Joaquin Delta levees',
      context: 'The levee system that protects Delta farmland and a share of California\'s water supply.',
    },
  ],
  'the-1921-hook-above-paradise': [
    {
      slug: 'california-s-fair-plan-nearly-ran-out-of-money',
      anchor: 'California\'s FAIR Plan after the 2025 fires',
      context: 'The insurer of last resort nearly ran out of money after the January 2025 Palisades and Eaton fires.',
    },
    {
      slug: 'the-federal-study-on-9-substations-that-could-darken-america',
      anchor: 'The federal study on 9 substations',
      context: 'A later grid investigation that also follows the Camp Fire through the public record.',
    },
  ],
  'california-s-fair-plan-nearly-ran-out-of-money': [
    {
      slug: 'the-1921-hook-above-paradise',
      anchor: 'Camp Fire PG&E documentary',
      context: 'November 8, 2018, when a fire began below Tower 27/222 above Paradise.',
    },
    {
      slug: 'oroville-3-44-p-m-188-000-told-to-leave',
      anchor: 'Oroville Dam spillway failure documentary',
      context: 'Another California investigation built from the public record, on the February 2017 spillway failure.',
    },
  ],
  'who-decided-what-you-were-allowed-to-see': [
    {
      slug: 'who-s-auditing-your-social-security',
      anchor: 'Social Security and the audited books',
      context: 'What the official records still show after an unmodified audit opinion on the agency\'s fiscal year 2026 statements.',
    },
    {
      slug: 'denied-until-declassified',
      anchor: 'FBI COINTELPRO and the declassified record',
      context: 'Covert domestic programs, read from the Church Committee\'s 1976 final report and a 1974 Justice Department report.',
    },
  ],
  'who-s-auditing-your-social-security': [
    {
      slug: 'who-decided-what-you-were-allowed-to-see',
      anchor: 'The USAID Files release',
      context: 'The episode this one follows, on agency papers from the public U.S. Aid Files release.',
    },
    {
      slug: 'denied-until-declassified',
      anchor: 'FBI COINTELPRO and the declassified record',
      context: 'An institutional record drawn from Senate and Justice Department reports.',
    },
  ],
  'denied-until-declassified': [
    {
      slug: 'who-decided-what-you-were-allowed-to-see',
      anchor: 'The USAID Files release',
      context: 'Agency papers released in November 2026, read alongside a later inspector general audit.',
    },
    {
      slug: 'who-s-auditing-your-social-security',
      anchor: 'Social Security and the audited books',
      context: 'An audit opinion, and the official projections that remain after it.',
    },
  ],
};
