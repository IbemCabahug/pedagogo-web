/**
 * Official Philippine Professional Standards for Teachers (PPST)
 * Authority: DepEd Order No. 42, s. 2017 — 7 Domains, 37 Strands.
 * Single source of truth for Demo Lesson Planner and future Stage 2/3 modules.
 */

export const PPST_DOMAINS = [
  { id: 1, title: 'Content Knowledge and Pedagogy' },
  { id: 2, title: 'Learning Environment' },
  { id: 3, title: 'Diversity of Learners' },
  { id: 4, title: 'Curriculum and Planning' },
  { id: 5, title: 'Assessment and Reporting' },
  { id: 6, title: 'Community Linkages and Professional Engagement' },
  { id: 7, title: 'Personal Growth and Professional Development' },
];

export const PPST_STRANDS = [
  // Domain 1: Content Knowledge and Pedagogy (7 strands)
  { value: '1.1', domain: 1, label: 'PPST 1.1 — Content knowledge and its application within and across curriculum areas' },
  { value: '1.2', domain: 1, label: 'PPST 1.2 — Research-based knowledge and principles of teaching and learning' },
  { value: '1.3', domain: 1, label: 'PPST 1.3 — Positive use of ICT' },
  { value: '1.4', domain: 1, label: 'PPST 1.4 — Strategies for promoting literacy and numeracy' },
  { value: '1.5', domain: 1, label: 'PPST 1.5 — Strategies for developing critical and creative thinking, as well as other higher-order thinking skills' },
  { value: '1.6', domain: 1, label: 'PPST 1.6 — Mother Tongue, Filipino and English in teaching and learning' },
  { value: '1.7', domain: 1, label: 'PPST 1.7 — Classroom communication strategies' },

  // Domain 2: Learning Environment (6 strands)
  { value: '2.1', domain: 2, label: 'PPST 2.1 — Learner safety and security' },
  { value: '2.2', domain: 2, label: 'PPST 2.2 — Fair learning environment' },
  { value: '2.3', domain: 2, label: 'PPST 2.3 — Management of classroom structure and activities' },
  { value: '2.4', domain: 2, label: 'PPST 2.4 — Support for learner participation' },
  { value: '2.5', domain: 2, label: 'PPST 2.5 — Promotion of purposive learning' },
  { value: '2.6', domain: 2, label: 'PPST 2.6 — Management of learner behavior' },

  // Domain 3: Diversity of Learners (5 strands)
  { value: '3.1', domain: 3, label: 'PPST 3.1 — Learners’ gender, needs, strengths, interests and experiences' },
  { value: '3.2', domain: 3, label: 'PPST 3.2 — Learners’ linguistic, cultural, socio-economic and religious backgrounds' },
  { value: '3.3', domain: 3, label: 'PPST 3.3 — Learners with disabilities, giftedness and talents' },
  { value: '3.4', domain: 3, label: 'PPST 3.4 — Learners in difficult circumstances' },
  { value: '3.5', domain: 3, label: 'PPST 3.5 — Learners from indigenous groups' },

  // Domain 4: Curriculum and Planning (5 strands)
  { value: '4.1', domain: 4, label: 'PPST 4.1 — Planning and management of teaching and learning process' },
  { value: '4.2', domain: 4, label: 'PPST 4.2 — Learning outcomes aligned with learning competencies' },
  { value: '4.3', domain: 4, label: 'PPST 4.3 — Relevance and responsiveness of learning programs' },
  { value: '4.4', domain: 4, label: 'PPST 4.4 — Professional collaboration to enrich teaching practice' },
  { value: '4.5', domain: 4, label: 'PPST 4.5 — Teaching and learning resources including ICT' },

  // Domain 5: Assessment and Reporting (5 strands)
  { value: '5.1', domain: 5, label: 'PPST 5.1 — Design, selection, organization and utilization of assessment strategies' },
  { value: '5.2', domain: 5, label: 'PPST 5.2 — Monitoring and evaluation of learner progress and achievement' },
  { value: '5.3', domain: 5, label: 'PPST 5.3 — Feedback to improve learning' },
  { value: '5.4', domain: 5, label: 'PPST 5.4 — Communication of learner needs, progress and achievement to key stakeholders' },
  { value: '5.5', domain: 5, label: 'PPST 5.5 — Use of assessment data to enhance teaching and learning practices and programs' },

  // Domain 6: Community Linkages and Professional Engagement (4 strands)
  { value: '6.1', domain: 6, label: 'PPST 6.1 — Establishment of learning environments that are responsive to community contexts' },
  { value: '6.2', domain: 6, label: 'PPST 6.2 — Engagement of parents and the wider school community in the educative process' },
  { value: '6.3', domain: 6, label: 'PPST 6.3 — Professional ethics' },
  { value: '6.4', domain: 6, label: 'PPST 6.4 — School policies and procedures' },

  // Domain 7: Personal Growth and Professional Development (5 strands)
  { value: '7.1', domain: 7, label: 'PPST 7.1 — Philosophy of teaching' },
  { value: '7.2', domain: 7, label: 'PPST 7.2 — Dignity of teaching as a profession' },
  { value: '7.3', domain: 7, label: 'PPST 7.3 — Professional links with colleagues' },
  { value: '7.4', domain: 7, label: 'PPST 7.4 — Professional reflection and learning to improve practice' },
  { value: '7.5', domain: 7, label: 'PPST 7.5 — Professional development goals' },
];

export const LESSON_PLAN_CORE_PPST = PPST_STRANDS.filter((s) =>
  ['1.1', '1.4', '1.5', '2.2', '2.3', '2.4', '2.6', '3.1', '3.2', '3.3', '3.4', '3.5', '4.1', '4.2', '4.5', '5.1', '5.2', '5.3', '5.4'].includes(s.value),
);

export function getPpstStrand(code) {
  return PPST_STRANDS.find((s) => s.value === String(code)) || null;
}
