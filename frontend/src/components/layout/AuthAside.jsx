import { FileSearch, ListChecks, PencilLine, FlaskConical, UserCheck } from 'lucide-react'
import Logo from './Logo'

// the real order the Copilot works in, shown as a run trace
const TRACE = [
  { icon: FileSearch,   title: 'Reads your code',  detail: 'read_file  routes/authRoutes.js' },
  { icon: ListChecks,   title: 'Plans the change', detail: 'steps, risks, how to verify' },
  { icon: PencilLine,   title: 'Edits in small blocks', detail: 'edit_file  controllers/authController.js' },
  { icon: FlaskConical, title: 'Runs your checks', detail: 'npm test' },
  { icon: UserCheck,    title: 'Waits for you',    detail: 'apply or discard the diff' },
]

export default function AuthAside() {
  return (
    <div className="auth-left">
      <div className="auth-brand"><Logo size={32} /><span className="brand-name">MERNPilot</span></div>
      <div className="auth-headline">
        <h1>An agent that works inside your MERN project</h1>
        <p>It runs on your own PC with free AI models.</p>
      </div>
      <ol className="auth-trace">
        {TRACE.map((t, i) => (
          <li key={t.title} style={{ '--i': i }}>
            <span className="auth-node"><t.icon size={15} /></span>
            <div><b>{t.title}</b><code>{t.detail}</code></div>
          </li>
        ))}
      </ol>
    </div>
  )
}
