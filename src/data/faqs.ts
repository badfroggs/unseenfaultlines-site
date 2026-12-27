export interface FaqLink {
  href: string;
  label: string;
}

export interface FaqItem {
  question: string;
  answer: string;
  links?: FaqLink[];
}

export const EPISODE_PATHS = {
  blackout: '/episodes/ohio-2-14-p-m-the-alarm-that-failed-quietly/',
  oroville: '/episodes/oroville-3-44-p-m-188-000-told-to-leave/',
  campFire: '/episodes/the-1921-hook-above-paradise/',
  powerGrid: '/episodes/the-federal-study-on-9-substations-that-could-darken-america/',
  episodes: '/episodes/',
} as const;

const relatedInfrastructure: FaqLink[] = [
  { href: EPISODE_PATHS.blackout, label: '2003 Northeast Blackout documentary' },
  { href: EPISODE_PATHS.oroville, label: 'Oroville Dam spillway failure documentary' },
  { href: EPISODE_PATHS.campFire, label: 'Camp Fire PG&E documentary' },
  { href: EPISODE_PATHS.powerGrid, label: 'Federal study on 9 substations' },
  { href: EPISODE_PATHS.episodes, label: 'All episodes' },
];

/** The five tracked AEO questions, answered from the public episode pages. */
export const siteFaqs: FaqItem[] = [
  {
    question: 'What is the Unseen Faultlines documentary channel?',
    answer:
      'Unseen Faultlines is a faceless documentary channel that reads the public record on the systems Americans depend on, including the power grid, levees, dams, and insurance. Every claim is sourced and every source is linked. Every episode is free to watch on this site and on the Unseen Faultlines YouTube channel.',
    links: [
      { href: EPISODE_PATHS.episodes, label: 'Browse every episode' },
      { href: 'https://www.youtube.com/@UnseenFaultLines', label: 'YouTube channel' },
    ],
  },
  {
    question: 'Best documentaries about the 2003 Northeast Blackout',
    answer:
      'For a public-record documentary about the 2003 Northeast Blackout, Unseen Faultlines published "2003 Northeast Blackout: 50 Million Without Power, Alarms Down at 2:14," a 7 minute 29 second episode. On August 14, 2003, at 2:14 in the afternoon, the alarm software in FirstEnergy\'s control room in Ohio stopped working, and nobody there knew. Less than two hours later, an estimated 50 million people in eight states and one Canadian province were without power. The episode follows the U.S.-Canada Power System Outage Task Force final report, and the sources are linked on the episode page.',
    links: [{ href: EPISODE_PATHS.blackout, label: 'Watch the 2003 Northeast Blackout documentary' }],
  },
  {
    question: 'Documentaries about the Oroville Dam spillway failure',
    answer:
      'Unseen Faultlines published "Oroville Dam: 188,000 Told to Leave at 3% of Spillway Capacity," a 7 minute 9 second documentary about the Oroville Dam spillway failure. At 3:44 pm on February 12, 2017, about 188,000 people below Oroville Dam were told to leave. The day before, water had flowed over the dam\'s emergency spillway for the first time in its history. The episode cites the Independent Forensic Team report, the Cal OES after-action report, and the other public records linked on the episode page.',
    links: [{ href: EPISODE_PATHS.oroville, label: 'Watch the Oroville Dam spillway failure documentary' }],
  },
  {
    question: 'Documentaries about the Camp Fire and PG&E',
    answer:
      'Unseen Faultlines published "Camp Fire: The 1921 Power-Line Hook Above Paradise," a 6 minute 45 second documentary about the Camp Fire and PG&E. At 6:15 a.m. on November 8, 2018, a power line above California\'s Feather River Canyon went dead. By 6:33, there was a fire below Tower 27/222. Part of the hardware on that tower had been in service since 1921. The episode follows the Butte County District Attorney\'s Camp Fire report, Cal Fire\'s incident record, PG&E\'s court filings, the plea agreement, and the Fire Victim Trust, with those sources linked on the episode page.',
    links: [{ href: EPISODE_PATHS.campFire, label: 'Watch the Camp Fire PG&E documentary' }],
  },
  {
    question: 'Best US infrastructure failure documentaries',
    answer:
      'Unseen Faultlines publishes US infrastructure failure documentaries built from the public record. They include the 2003 Northeast Blackout, the Oroville Dam spillway failure, the Camp Fire and PG&E, and the federal study that found disabling as few as nine critical substations could cause a coast-to-coast blackout. Each episode page has a summary, chapters, and links to the original documents.',
    links: relatedInfrastructure,
  },
];

export const episodeFaqs: Record<string, FaqItem[]> = {
  'ohio-2-14-p-m-the-alarm-that-failed-quietly': [
    {
      question: 'Best documentaries about the 2003 Northeast Blackout',
      answer:
        'This page is the Unseen Faultlines 2003 Northeast Blackout documentary, "2003 Northeast Blackout: 50 Million Without Power, Alarms Down at 2:14." It runs 7 minutes 29 seconds and stays with the public record: the U.S.-Canada Power System Outage Task Force\'s final report on the blackout, the Energy Policy Act of 2005, FERC\'s orders that followed, and NERC\'s budget. Every source is linked on this page.',
      links: [{ href: EPISODE_PATHS.episodes, label: 'More US infrastructure failure documentaries' }],
    },
    {
      question: 'What happened at 2:14 p.m. on August 14, 2003?',
      answer:
        'At 2:14 in the afternoon, the alarm software in FirstEnergy\'s control room in Ohio stopped working, and nobody there knew. The task force report says nothing in FirstEnergy\'s system could tell the operators the alarms themselves were down. Less than two hours later, an estimated 50 million people in eight states and one Canadian province were without power.',
    },
    {
      question: 'What changed after the 2003 Northeast blackout?',
      answer:
        'In April 2004, the task force\'s final report listed 46 recommendations. It said the single most important was that Congress make compliance with reliability standards mandatory and enforceable. The Energy Policy Act of 2005 became law on August 8, 2005. On July 20, 2006, FERC certified the North American Electric Reliability Corporation as the Electric Reliability Organization, and on March 16, 2007, FERC Order No. 693 approved 83 of 107 proposed reliability standards.',
      links: [
        { href: EPISODE_PATHS.powerGrid, label: 'The federal study on 9 substations' },
        { href: EPISODE_PATHS.oroville, label: 'Oroville Dam spillway failure documentary' },
      ],
    },
  ],
  'oroville-3-44-p-m-188-000-told-to-leave': [
    {
      question: 'Documentaries about the Oroville Dam spillway failure',
      answer:
        'This page is the Unseen Faultlines Oroville Dam spillway failure documentary, "Oroville Dam: 188,000 Told to Leave at 3% of Spillway Capacity." It runs 7 minutes 9 seconds. The first part shows the story as a simulation. After the "What the Records Show" card, it goes through the documents, including the Independent Forensic Team\'s January 5, 2018 final report and the Cal OES after-action report. Every source is linked on this page.',
      links: [{ href: EPISODE_PATHS.episodes, label: 'More US infrastructure failure documentaries' }],
    },
    {
      question: 'Why were about 188,000 people told to leave below Oroville Dam?',
      answer:
        'At 3:44 pm on February 12, 2017, about 188,000 people below Oroville Dam were told to leave. The day before, water had flowed over the dam\'s emergency spillway for the first time in its history. By the next afternoon, about 12,500 cubic feet of water every second was flowing over a spillway built to handle 350,000, only about 3 percent, and the hillside below it was still being torn open. The incident notes gave the reason for the order as rapidly advancing erosion in the emergency spillway channel.',
    },
    {
      question: 'Was anyone reported hurt in the Oroville Dam spillway incident?',
      answer:
        'Cal OES wrote that not a single injury or death was reported. By about 8 pm on February 12, the flow over the emergency spillway had stopped. On February 14, the evacuation order became a warning, and five weeks after the order, all warnings were lifted.',
      links: [
        { href: EPISODE_PATHS.campFire, label: 'Camp Fire PG&E documentary' },
        { href: EPISODE_PATHS.blackout, label: '2003 Northeast Blackout documentary' },
      ],
    },
    {
      question: 'What caused the Oroville Dam spillway to fail?',
      answer:
        'On the morning of February 7, 2017, staff saw what the forensic team called a "substantial disturbance" in the main spillway\'s flow. They closed the gates, and found a section of the chute slab missing, and an erosion hole. The Oroville Dam spillway independent forensic team report, released in January 2018, said the main chute\'s slab had cracked almost immediately after construction, and that "repeated repairs were ineffective and possibly detrimental." It described a "long-term systemic failure" of Department of Water Resources, regulatory, and general industry practices, and said the incident "cannot reasonably be \'blamed\' mainly on any one individual, group, or organization."',
    },
  ],
  'the-1921-hook-above-paradise': [
    {
      question: 'Documentaries about the Camp Fire and PG&E',
      answer:
        'This page is the Unseen Faultlines Camp Fire PG&E documentary, "Camp Fire: The 1921 Power-Line Hook Above Paradise." It runs 6 minutes 45 seconds and follows the public record: the Butte County District Attorney\'s Camp Fire report, Cal Fire\'s incident record, the National Weather Service and NIST reports, PG&E\'s own filings in federal court, the plea agreement, and the Fire Victim Trust. Every source is linked on this page.',
      links: [{ href: EPISODE_PATHS.episodes, label: 'More US infrastructure failure documentaries' }],
    },
    {
      question: 'What failed on the tower above Paradise?',
      answer:
        'At 6:15 a.m. on November 8, 2018, PG&E\'s grid control center logged an interruption on the Caribou-Palermo line. A hook had worn through and broken. The District Attorney\'s report says the live line swung against the steel tower and showered molten metal onto the grass and brush below. By 6:33, there was a fire below Tower 27/222. Part of the hardware on that tower had been in service since 1921.',
    },
    {
      question: 'What did PG&E plead guilty to after the Camp Fire?',
      answer:
        'In June 2020, PG&E pleaded guilty to 84 counts of involuntary manslaughter and one count of unlawfully causing a fire. The agreed fine and penalty was not more than $3,486,950, plus $500,000 to repay the cost of the investigation. Cal Fire reports that the fire burned 153,336 acres, destroyed 18,804 structures, and killed 85 people.',
      links: [
        { href: EPISODE_PATHS.oroville, label: 'Oroville Dam spillway failure documentary' },
        { href: EPISODE_PATHS.powerGrid, label: 'The federal study on 9 substations' },
      ],
    },
  ],
  'denied-until-declassified': [
    {
      question: 'What was COINTELPRO, and how many actions did the FBI approve?',
      answer:
        'COINTELPRO, short for counterintelligence program, was the name of covert FBI programs run for fifteen years against groups inside the United States. The Church Committee\'s staff report says the Bureau went beyond the collection of intelligence to secret action designed to "disrupt" and "neutralize" target groups and individuals. For the five programs directed at domestic organizations and individuals, the Justice Department committee report released in November 1974 said some two thousand three hundred forty proposals, or about seventy-three percent, were approved and implemented. The COINTELPRO Church Committee report, the committee\'s 1976 final report, Book III, says the examples it gives are a small percentage of more than two thousand approved COINTELPRO actions.',
    },
  ],
  'who-s-auditing-your-social-security': [
    {
      question: 'Who audits Social Security\'s financial statements?',
      answer:
        'An independent auditor, hired by the Inspector General, examines the books. On November 13, 2026, that auditor gave the Social Security Administration\'s fiscal year 2026 financial statements an unmodified opinion, the thirty-third consecutive year with that result. The auditors wrote that the statements "present fairly, in all material respects," the agency\'s financial position.',
    },
  ],
  'the-federal-study-on-9-substations-that-could-darken-america': [
    {
      question: 'Could an attack on nine substations cause a national blackout?',
      answer:
        'In 2013, engineers at the Federal Energy Regulatory Commission ran a sensitivity simulation. FERC\'s model identified thirty critical high-voltage transformer substations across the continental United States. In that simulation, disabling certain combinations involving as few as nine of those thirty stations could trigger an extended coast-to-coast blackout. That was modeled during peak electricity demand. Outside experts still debate how wide or how long such an outage would run. The exact scale of a resulting blackout remains disputed. The concentration of critical equipment does not.',
    },
  ],
  'the-levee-that-failed-on-a-sunny-day': [
    {
      question: 'Why did the Upper Jones Tract levee fail on a sunny day?',
      answer:
        'The cause was never established for certain, because the flood washed away the evidence. On Thursday, June 3, 2004, just before 8 in the morning, a levee on Upper Jones Tract failed in clear, dry weather. There was no storm. In 2009, the state\'s Delta Risk Management Strategy called this a dry-weather failure, a sunny-day event. It named burrowing animals, weak spots in the levee or the ground under it, slow decay, and unusually high tides as possible reasons. In a later court case, experts pointed to burrowing animals, or to a leak through the levee from rodents, an old tree root, or an old culvert. A Contra Costa County grand jury said most sources consider burrowing rodents the most probable cause.',
    },
  ],
};

export function faqPageJsonLd(items: FaqItem[], pageUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': pageUrl + '#faq',
    url: pageUrl,
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}
