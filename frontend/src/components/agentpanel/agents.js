export const AGENTS = {
  nlp:    { label: 'Understand', short: 'NLP', desc: 'Reads the request, picks the agents' },
  dev:    { label: 'Develop',    short: 'DEV', desc: 'Writes or fixes the code' },
  review: { label: 'Review',     short: 'REV', desc: 'Quality and security check' },
  test:   { label: 'Test',       short: 'TST', desc: 'Tests, live URL probing' },
  devops: { label: 'DevOps',     short: 'OPS', desc: 'Git, deploy, environment' },
}
export const QUICK = [
  { label: 'Full analysis',   msg: 'Analyse the full project — find all bugs, security issues, and improvements' },
  { label: 'Security audit',  msg: 'Do a complete security audit of this project and propose fixes for all vulnerabilities' },
  { label: 'Optimise',        msg: 'Optimise all database queries and API performance' },
  { label: 'Write tests',     msg: 'Write comprehensive tests for all controllers and routes' },
  { label: 'Generate docs',   msg: 'Generate JSDoc documentation for all exported functions' },
  { label: 'Deploy ready',    msg: 'Make this project production-ready — check env, security, performance' },
]
export const PATHS = {
  play: 'M8 5l11 7-11 7z', stop: 'M7 7h10v10H7z', check: 'M5 12l5 5 9-10', x: 'M6 6l12 12M18 6L6 18', undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
  chevron: 'M6 9l6 6 6-6', globe: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', chart: 'M4 20V10M10 20V4M16 20v-8M22 20H2',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', send: 'M5 12l14-7-5 14-2-6z', star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
}
