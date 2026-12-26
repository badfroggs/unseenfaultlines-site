/**
 * Primary-source timelines for the tracked episode pages.
 * Every date, time, and note is taken from the episode transcript or its verified
 * research brief. Every report URL is copied from that episode's sources list.
 */

export interface TimelineEntry {
  when: string;
  note: string;
}

export interface OfficialReport {
  label: string;
  url: string;
}

export interface EpisodeDossier {
  intro: string;
  timeline: TimelineEntry[];
  reports: OfficialReport[];
}

export const episodeDossiers: Record<string, EpisodeDossier> = {
  'ohio-2-14-p-m-the-alarm-that-failed-quietly': {
    intro: 'August 14, 2003, Eastern Daylight Time. Times follow the U.S.-Canada Power System Outage Task Force final report cited on this page.',
    timeline: [
      {
        when: '1:31 p.m.',
        note: 'At a FirstEnergy power plant, a generator called Eastlake 5 shut itself down.',
      },
      {
        when: 'Shortly after 2:14 p.m.',
        note: 'The alarm and logging system in FirstEnergy\'s control room failed and stayed down until after the blackout. Operators did not know they were working without alarms.',
      },
      {
        when: '3:05 p.m.',
        note: 'A major power line outside Akron, called Harding-Chamberlin, sagged into a tree and went dead, even though it was carrying only 44 percent of its rated load.',
      },
      {
        when: '3:32 p.m.',
        note: 'Heat made a second power line sag into a tree, and it went dead. With its alarms down, FirstEnergy did not know either line was gone.',
      },
      {
        when: 'About 3:46 p.m.',
        note: 'By then, only dropping at least 1,500 megawatts of load around Cleveland and Akron might have averted the blackout. The Task Force report says no such effort was made.',
      },
      {
        when: '4:05 p.m.',
        note: 'The Sammis-Star line went dead. The Task Force report calls it the event that set off the chain reaction.',
      },
      {
        when: 'By 4:13 p.m.',
        note: 'More than 508 generating units at 265 power plants had gone offline.',
      },
    ],
    reports: [
      {
        label: 'U.S.-Canada Power System Outage Task Force, Final Report on the August 14, 2003 Blackout (April 2004)',
        url: 'https://www.energy.gov/sites/default/files/oeprod/DocumentsandMedia/BlackoutFinal-Web.pdf',
      },
      {
        label: 'FERC, Order Certifying NERC as the Electric Reliability Organization (July 20, 2006)',
        url: 'https://www.ferc.gov/sites/default/files/2020-05/E-5_51.pdf',
      },
      {
        label: 'FERC Order No. 693, Mandatory Reliability Standards for the Bulk-Power System (March 16, 2007)',
        url: 'https://www.ferc.gov/sites/default/files/2020-04/E-13.pdf',
      },
    ],
  },
  'the-1921-hook-above-paradise': {
    intro: 'November 8, 2018, unless a later date is shown. Times follow the Butte County District Attorney\'s Camp Fire report, Cal Fire\'s incident record, and the CPUC Safety and Enforcement Division report cited on this page.',
    timeline: [
      {
        when: '6:15 a.m.',
        note: 'PG&E\'s Grid Control Center logged an interruption on the Caribou-Palermo line. The line relayed and de-energized.',
      },
      {
        when: 'About 6:28 a.m.',
        note: 'A PG&E hydro supervisor reported a fire beneath the lines.',
      },
      {
        when: '6:33 a.m.',
        note: 'Cal Fire\'s official start time for the Camp Fire.',
      },
      {
        when: 'Before 8:30 a.m.',
        note: 'Thirty spot fires were identified in Paradise, up to 2.1 miles into town.',
      },
      {
        when: 'November 25, 2018',
        note: 'Cal Fire recorded the fire as 100 percent contained.',
      },
      {
        when: 'June 16, 2020',
        note: 'The Butte County District Attorney released the Camp Fire Public Report.',
      },
    ],
    reports: [
      {
        label: 'Butte County District Attorney, The Camp Fire Public Report (June 16, 2020)',
        url: 'https://www.buttecounty.net/DocumentCenter/View/1881/Camp-Fire-Public-Report---Summary-of-the-Camp-Fire-Investigation-PDF',
      },
      {
        label: 'Cal Fire, Camp Fire incident page',
        url: 'https://www.fire.ca.gov/incidents/2018/11/8/camp-fire/',
      },
      {
        label: 'CPUC Safety and Enforcement Division, Camp Fire incident investigation report (November 8, 2019)',
        url: 'https://www.cpuc.ca.gov/-/media/cpuc-website/industries-and-topics/documents/wildfire/staff-investigations/i1906015-appendix-a-sed-camp-fire-investigation-report-redacted.pdf',
      },
    ],
  },
  'oroville-3-44-p-m-188-000-told-to-leave': {
    intro: 'February 2017. Times follow the Independent Forensic Team final report and the other official records cited on this page.',
    timeline: [
      {
        when: 'February 7, about 10:10 a.m.',
        note: 'Department of Water Resources staff saw a substantial disturbance in the chute flow. A large section of slab was later found missing, and an erosion hole was found.',
      },
      {
        when: 'February 9',
        note: 'The Hyatt Powerplant was shut down because debris raised the tailwater.',
      },
      {
        when: 'February 11, between about 7 and 8 a.m.',
        note: 'The lake passed Elevation 901, and water flowed over the emergency spillway for the first time in the facility\'s history.',
      },
      {
        when: 'February 12, 3:35 p.m.',
        note: 'The Department of Water Resources opened the main spillway gates further.',
      },
      {
        when: 'February 12, 3:44 p.m.',
        note: 'An evacuation order was issued for about 188,000 residents.',
      },
      {
        when: 'February 14, about 3:30 p.m.',
        note: 'The evacuation order was reduced to a warning.',
      },
      {
        when: 'January 5, 2018',
        note: 'The Independent Forensic Team released its final report on the spillway incident.',
      },
    ],
    reports: [
      {
        label: 'Independent Forensic Team, Oroville Dam Spillway Incident final report (January 5, 2018)',
        url: 'https://npdp.stanford.edu/sites/default/files/other_materials/independent_forensic_team_report_final_01-05-18_-_copy.pdf',
      },
      {
        label: 'Cal OES, 2017 Oroville Dam Incident After Action Report',
        url: 'https://www.caloes.ca.gov/wp-content/uploads/Preparedness/Documents/2017-Oroville-Dam-Incident-AAR-Approved.pdf',
      },
      {
        label: 'FERC After Action Panel report (2018)',
        url: 'https://www.ferc.gov/sites/default/files/2020-04/report.pdf',
      },
    ],
  },
  'the-federal-study-on-9-substations-that-could-darken-america': {
    intro: 'Dates follow this episode\'s narration and the federal and congressional records cited on this page. The underlying 2013 FERC analysis is non-public; the finding is attributed through the Congressional Research Service report.',
    timeline: [
      {
        when: 'April 16, 2013',
        note: 'An overnight assault on PG&E\'s Metcalf Transmission Substation, south of San Jose, damaged 17 transformers.',
      },
      {
        when: '2013',
        note: 'A Federal Energy Regulatory Commission power-flow analysis identified 30 critical high-voltage transformer substations and found that disabling as few as nine of them could cause a coast-to-coast blackout.',
      },
      {
        when: 'March 7, 2014',
        note: 'FERC ordered NERC to develop a physical-security standard.',
      },
      {
        when: 'November 20, 2014',
        note: 'FERC issued Order No. 802, which approved Reliability Standard CIP-014-1.',
      },
      {
        when: 'December 3, 2022',
        note: 'Gunfire attacks on two Duke Energy substations in Moore County, North Carolina, knocked out power to 45,000 customers.',
      },
      {
        when: 'December 15, 2022',
        note: 'FERC directed NERC to evaluate whether CIP-014\'s applicability criteria and risk assessments were adequate.',
      },
      {
        when: 'September 10, 2026',
        note: 'FERC approved an updated version, Reliability Standard CIP-014-4.',
      },
    ],
    reports: [
      {
        label: 'Congressional Research Service, Physical Security of the U.S. Power Grid, R43604 (June 17, 2014)',
        url: 'https://www.everycrsreport.com/files/20140617_R43604_c59de7e8e76e32c9896509efeacac8eaa67095b5.html',
      },
      {
        label: 'FERC, Order No. 802, Reliability Standard for Physical Security Measures (November 20, 2014)',
        url: 'https://www.ferc.gov/sites/default/files/2020-05/E-4_43.pdf',
      },
      {
        label: 'FERC, Order approving Reliability Standard CIP-014-4 (September 2026)',
        url: 'https://www.ferc.gov/sites/default/files/2026-09/RD26-9-000.pdf',
      },
    ],
  },
};
