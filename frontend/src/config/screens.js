// Single source of truth for workspace screens: navigation, header and command palette all read this.
import { House, Code2, Sparkles, MessageSquare, ListChecks, GraduationCap, Bot, Stethoscope, ShieldCheck,
  Gauge, ScanSearch, GitBranch, FileText, Users, Database, Send, Workflow, Network } from 'lucide-react'

export const SCREEN_GROUPS = [
  { label: 'Build', items: [
    { id: 'home',    label: 'Home',      icon: House,         about: 'Tell the agent what to build' },
    { id: 'editor',  label: 'Editor',    icon: Code2,         about: 'Browse and edit project files' },
    { id: 'copilot', label: 'Copilot',   icon: Sparkles,      about: 'Agent that reads, plans, edits and checks' },
    { id: 'ai-chat', label: 'Chat',      icon: MessageSquare, about: 'Ask questions about this project' },
    { id: 'task',    label: 'Task mode', icon: ListChecks,    about: 'Run a task through six roles with approval gates' },
    { id: 'learn',   label: 'Learn',     icon: GraduationCap, about: 'Briefings, explanations and quizzes' },
  ]},
  { label: 'Check', items: [
    { id: 'agent',       label: 'Agents',      icon: Bot,         about: 'Specialist agents with change review' },
    { id: 'ai-doctor',   label: 'AI Doctor',   icon: Stethoscope, about: 'Paste an error, get a fix' },
    { id: 'security',    label: 'Security',    icon: ShieldCheck, about: 'Find risky code' },
    { id: 'performance', label: 'Performance', icon: Gauge,       about: 'Find slow code' },
    { id: 'scanner',     label: 'Scanner',     icon: ScanSearch,  about: 'Index routes, models and components' },
  ]},
  { label: 'Ship', items: [
    { id: 'git',  label: 'Git',           icon: GitBranch, about: 'Stage, commit, branch and push' },
    { id: 'docs', label: 'Docs',          icon: FileText,  about: 'Generate README, API reference, JSDoc' },
    { id: 'team', label: 'Team playbook', icon: Users,     about: 'Rules, memory and lead review' },
  ]},
  { label: 'Explore', items: [
    { id: 'mongo',        label: 'MongoDB',      icon: Database, about: 'Browse collections and documents' },
    { id: 'api-tester',   label: 'API tester',   icon: Send,     about: 'Send requests to your backend' },
    { id: 'dataflow',     label: 'Data flow',    icon: Workflow, about: 'Trace a request from UI to database' },
    { id: 'architecture', label: 'Architecture', icon: Network,  about: 'Map of how files connect' },
  ]},
]
export const SCREENS = SCREEN_GROUPS.flatMap(g => g.items)
export const getScreen = (id) => SCREENS.find(s => s.id === id) || SCREENS[0]
